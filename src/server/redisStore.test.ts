import net from 'node:net';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { encodeRespCommand, parseRedisUrl, PersistentSessionMap } from './redisStore';

function bulk(value: string): string {
  return `$${Buffer.byteLength(value)}\r\n${value}\r\n`;
}

async function withFakeRedis(
  handler: (requestText: string) => string,
  run: (port: number) => Promise<void>
): Promise<void> {
  const server = net.createServer((socket) => {
    const chunks: Buffer[] = [];
    socket.on('data', (chunk) => chunks.push(chunk));
    socket.on('end', () => {
      socket.end(handler(Buffer.concat(chunks).toString('utf8')));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    await run((server.address() as AddressInfo).port);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('redisStore', () => {
  it('parses redis and rediss URLs cleanly', () => {
    const plain = parseRedisUrl('redis://default:secret@redis.internal:6380/2');
    expect(plain).toEqual({
      host: 'redis.internal',
      port: 6380,
      username: 'default',
      password: 'secret',
      db: 2,
      useTls: false,
    });

    const secure = parseRedisUrl('rediss://:upstash_tok@us1-example.upstash.io:6379');
    expect(secure?.useTls).toBe(true);
    expect(secure?.password).toBe('upstash_tok');
    expect(parseRedisUrl('http://not-redis')).toBeNull();
  });

  it('encodes RESP2 array frames accurately', () => {
    expect(encodeRespCommand(['SET', 'mykey', 'hello'])).toBe(
      '*3\r\n$3\r\nSET\r\n$5\r\nmykey\r\n$5\r\nhello\r\n'
    );
  });

  // বাংলা মন্তব্য: regression — আগের flat RESP parser nested SCAN reply ও
  // MGET-এর null bulk ভুল parse করত, ফলে hydration বাস্তব Redis-এ খালি ফিরত।
  it('hydrates via nested SCAN reply + MGET with a null (expired) entry', async () => {
    const payload = JSON.stringify({ k: 'tok_abc', v: 'usr_1' });
    const scanReply = `*2\r\n${bulk('0')}*2\r\n${bulk('test:tok_abc')}${bulk('test:tok_gone')}\r\n`;
    const mgetReply = `*2\r\n${bulk(payload)}$-1\r\n`;

    await withFakeRedis(
      (requestText) => {
        if (requestText.includes('SCAN')) return scanReply;
        if (requestText.includes('MGET')) return mgetReply;
        return '+OK\r\n';
      },
      async (port) => {
        const prev = process.env.REDIS_URL;
        process.env.REDIS_URL = `redis://127.0.0.1:${port}`;
        try {
          const store = new PersistentSessionMap<string>('test:', 60, false);
          const restored = await store.hydrateFromRedis();
          expect(restored).toBe(1);
          expect(store.get('tok_abc')).toBe('usr_1');
          expect(store.get('tok_gone')).toBeUndefined();
        } finally {
          if (prev === undefined) delete process.env.REDIS_URL;
          else process.env.REDIS_URL = prev;
        }
      }
    );
  });

  it('functions identically to Map when REDIS_URL is unset', () => {
    const prev = process.env.REDIS_URL;
    delete process.env.REDIS_URL;
    try {
      const store = new PersistentSessionMap<string>('test:', 60, true);
      store.set('tok_abc', 'usr_1');
      expect(store.get('tok_abc')).toBe('usr_1');
      expect(store.delete('tok_abc')).toBe(true);
      expect(store.get('tok_abc')).toBeUndefined();
    } finally {
      if (prev !== undefined) process.env.REDIS_URL = prev;
    }
  });
});
