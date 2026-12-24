import crypto from 'node:crypto';
import net from 'node:net';
import tls from 'node:tls';

export type RespValue = string | null | RespValue[];

export interface RedisCommandResult {
  ok: boolean;
  value?: RespValue;
  error?: string;
}

interface ParsedRedisUrl {
  host: string;
  port: number;
  password?: string;
  username?: string;
  db: number;
  useTls: boolean;
}

export function parseRedisUrl(rawUrl?: string): ParsedRedisUrl | null {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'redis:' && parsed.protocol !== 'rediss:') return null;
    const dbPart = parsed.pathname.replace(/^\/+/, '');
    const db = dbPart ? Math.max(0, Number.parseInt(dbPart, 10) || 0) : 0;
    return {
      host: parsed.hostname || '127.0.0.1',
      port: Number(parsed.port) || 6379,
      username: parsed.username ? decodeURIComponent(parsed.username) : undefined,
      password: parsed.password ? decodeURIComponent(parsed.password) : undefined,
      db,
      useTls: parsed.protocol === 'rediss:',
    };
  } catch {
    return null;
  }
}

export function encodeRespCommand(args: Array<string | number>): string {
  let out = `*${args.length}\r\n`;
  for (const arg of args) {
    const str = String(arg);
    const bytes = Buffer.byteLength(str, 'utf8');
    out += `$${bytes}\r\n${str}\r\n`;
  }
  return out;
}

// বাংলা মন্তব্য: recursive RESP2 parser — আগের flat parser nested array (SCAN reply:
// [cursor, [keys...]]) ও null bulk ($-1, MGET-এর missing key) ভুল parse করত, ফলে
// hydrateFromRedis বাস্তব Redis-এ কার্যত কোনো session-ই restore করতে পারত না।
function parseRespValue(
  buf: Buffer,
  offset: number
): { value: RespValue; next: number; error?: string } {
  if (offset >= buf.length) return { value: null, next: offset };
  const prefix = String.fromCharCode(buf[offset]);
  const nl = buf.indexOf('\r\n', offset);
  if (nl === -1) return { value: null, next: buf.length };
  const header = buf.subarray(offset + 1, nl).toString('utf8');
  const dataStart = nl + 2;

  if (prefix === '+') return { value: header, next: dataStart };
  if (prefix === '-') return { value: null, next: dataStart, error: header };
  if (prefix === ':') return { value: header, next: dataStart };
  if (prefix === '$') {
    const len = Number.parseInt(header, 10);
    if (Number.isNaN(len) || len < 0) return { value: null, next: dataStart };
    return {
      value: buf.subarray(dataStart, dataStart + len).toString('utf8'),
      next: dataStart + len + 2,
    };
  }
  if (prefix === '*') {
    const count = Number.parseInt(header, 10);
    if (Number.isNaN(count) || count < 0) return { value: null, next: dataStart };
    const items: RespValue[] = [];
    let cursor = dataStart;
    for (let i = 0; i < count; i++) {
      const item = parseRespValue(buf, cursor);
      if (item.error) return { value: null, next: item.next, error: item.error };
      items.push(item.value);
      if (item.next <= cursor) break;
      cursor = item.next;
    }
    return { value: items, next: cursor };
  }
  return { value: null, next: dataStart };
}

export async function runRedisCommand(
  args: Array<string | number>,
  redisUrl = process.env.REDIS_URL,
  timeoutMs = 2500
): Promise<RedisCommandResult> {
  const cfg = parseRedisUrl(redisUrl);
  if (!cfg) {
    return { ok: false, error: 'REDIS_URL not configured' };
  }

  return new Promise((resolve) => {
    let settled = false;
    const chunks: Buffer[] = [];

    const socket = cfg.useTls
      ? tls.connect({ host: cfg.host, port: cfg.port, rejectUnauthorized: true })
      : net.createConnection({ host: cfg.host, port: cfg.port });

    const finish = (res: RedisCommandResult) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(res);
    };

    const timer = setTimeout(() => {
      finish({ ok: false, error: 'Redis command timed out' });
    }, timeoutMs);

    socket.once('error', (err) => {
      clearTimeout(timer);
      finish({ ok: false, error: err.message });
    });

    socket.once('connect', () => {
      let pipeline = '';
      if (cfg.password) {
        pipeline += encodeRespCommand(
          cfg.username ? ['AUTH', cfg.username, cfg.password] : ['AUTH', cfg.password]
        );
      }
      if (cfg.db > 0) {
        pipeline += encodeRespCommand(['SELECT', cfg.db]);
      }
      pipeline += encodeRespCommand(args);
      socket.write(pipeline);
      socket.end();
    });

    socket.on('data', (chunk: Buffer) => {
      chunks.push(chunk);
    });

    socket.once('end', () => {
      clearTimeout(timer);
      const raw = Buffer.concat(chunks);
      // Skip AUTH/SELECT replies before the target command reply (recursive
      // parse — an AUTH error reply must surface instead of being skipped).
      let offset = 0;
      let skipCount = (cfg.password ? 1 : 0) + (cfg.db > 0 ? 1 : 0);
      while (skipCount > 0) {
        const skipped = parseRespValue(raw, offset);
        if (skipped.error) {
          finish({ ok: false, error: skipped.error });
          return;
        }
        if (skipped.next <= offset) break;
        offset = skipped.next;
        skipCount--;
      }
      const parsed = parseRespValue(raw, offset);
      if (parsed.error) {
        finish({ ok: false, error: parsed.error });
      } else {
        finish({ ok: true, value: parsed.value });
      }
    });
  });
}

export class PersistentSessionMap<V> extends Map<string, V> {
  private readonly prefix: string;
  private readonly defaultTtlSec: number;
  private readonly hashKey: boolean;

  constructor(prefix: string, defaultTtlSec: number = 86_400 * 7, hashKey: boolean = false) {
    super();
    this.prefix = prefix;
    this.defaultTtlSec = defaultTtlSec;
    this.hashKey = hashKey;
  }

  private storageKey(key: string): string {
    const safeKey = typeof key === 'string' ? key.slice(0, 512) : '';
    if (!this.hashKey) return `${this.prefix}${safeKey}`;
    // Stable SHA-256 digest avoids storing raw bearer tokens as Redis keys and runs in bounded native C++ time
    const digest = crypto.createHash('sha256').update(safeKey).digest('hex').slice(0, 24);
    return `${this.prefix}${digest}_${safeKey.length}`;
  }

  override set(key: string, value: V): this {
    super.set(key, value);
    if (process.env.REDIS_URL?.trim()) {
      const payload = JSON.stringify({ k: key, v: value });
      void runRedisCommand(['SET', this.storageKey(key), payload, 'EX', this.defaultTtlSec]).catch(
        () => {}
      );
    }
    return this;
  }

  override delete(key: string): boolean {
    const removed = super.delete(key);
    if (process.env.REDIS_URL?.trim()) {
      void runRedisCommand(['DEL', this.storageKey(key)]).catch(() => {});
    }
    return removed;
  }

  async hydrateFromRedis(maxEntries: number = 500): Promise<number> {
    if (!process.env.REDIS_URL?.trim()) return 0;
    const matchedKeys: string[] = [];
    let cursor = '0';
    // Use bounded SCAN iterations instead of blocking KEYS on large Redis keyspaces.
    for (let step = 0; step < 50 && matchedKeys.length < maxEntries; step++) {
      const scanRes = await runRedisCommand([
        'SCAN',
        cursor,
        'MATCH',
        `${this.prefix}*`,
        'COUNT',
        100,
      ]);
      if (!scanRes.ok || !Array.isArray(scanRes.value) || scanRes.value.length < 2) break;
      cursor = String(scanRes.value[0] ?? '0');
      const batch = Array.isArray(scanRes.value[1]) ? scanRes.value[1] : [];
      for (const k of batch) {
        if (typeof k === 'string') {
          matchedKeys.push(k);
          if (matchedKeys.length >= maxEntries) break;
        }
      }
      if (cursor === '0') break;
    }
    // বাংলা মন্তব্য: প্রতি key-এ আলাদা connection-এর বদলে 100-key batch-এ MGET —
    // আগে সর্বোচ্চ ৫০০টি sequential GET (প্রতিটা নতুন TCP/TLS) বুটকে সেকেন্ডখানেক
    // আটকে রাখত। Null reply (মাঝে expire হওয়া key) JSON parse-এ এমনিতেই বাদ যায়।
    let restored = 0;
    const keysToLoad = matchedKeys.slice(0, maxEntries);
    for (let i = 0; i < keysToLoad.length; i += 100) {
      const batch = keysToLoad.slice(i, i + 100);
      const valRes = await runRedisCommand(['MGET', ...batch]);
      if (!valRes.ok || !Array.isArray(valRes.value)) continue;
      for (const entry of valRes.value) {
        if (typeof entry !== 'string') continue;
        try {
          const parsed = JSON.parse(entry) as { k?: string; v?: V };
          if (typeof parsed?.k === 'string' && parsed.v !== undefined) {
            super.set(parsed.k, parsed.v);
            restored++;
          }
        } catch {
          // Ignore malformed entry
        }
      }
    }
    return restored;
  }
}

export async function loadRedisJson<T>(key: string): Promise<T | null> {
  if (!process.env.REDIS_URL?.trim()) return null;
  const res = await runRedisCommand(['GET', key]);
  if (!res.ok || typeof res.value !== 'string') return null;
  try {
    return JSON.parse(res.value) as T;
  } catch {
    return null;
  }
}

export async function saveRedisJson(
  key: string,
  value: unknown,
  ttlSec: number = 86_400
): Promise<boolean> {
  if (!process.env.REDIS_URL?.trim()) return false;
  const res = await runRedisCommand(['SET', key, JSON.stringify(value), 'EX', ttlSec]);
  return res.ok;
}
