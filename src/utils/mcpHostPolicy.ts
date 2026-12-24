/**
 * বাংলা মন্তব্য: ক্লায়েন্ট-সাইড MCP হোস্ট-ট্রাস্ট পলিসি (issue #953, Step-1.1)।
 *
 * WHY (acceptance ১ ও ৩):
 *   Studio-র `approvePendingTask()` আগে LLM-সাজেস্টেড যেকোনো `serverUrl`-এ
 *   `supremeai_access_token` Bearer হিসেবে ফরওয়ার্ড করত — source-level
 *   credential-disclosure ঝুঁকি। এখন fail-closed গেট: শুধুমাত্র বিশ্বস্ত
 *   হোস্টে টোকেন যায়, অন্যত্র `Authorization` হেডার withhold হয়।
 *
 * SSOT parity (সার্ভার #2194):
 *   সার্ভার-সাইড `infrastructure/edge-gateway/src/lib/mcpHostPolicy.ts` ও
 *   কনট্র্যাক্ট `packages/contracts/network-policy.json` একই সেমান্টিক্স
 *   ব্যবহার করে: ডিফল্ট সাফিক্স `.mcp.supremeai.ai`, allowlist env, ডট-সীমান্ত
 *   suffix ম্যাচ, https-only, প্রাইভেট/রিজার্ভড হোস্ট হার্ড-ব্লক, আর এখন
 *   (#2700 N3) contract `allowedPorts`। কনট্র্যাক্ট এখন এই রিপোতেও আছে —
 *   সরাসরি import, হার্ডকোড মিরর নয়।
 *
 * নিয়ম: fetch-নিরপেক্ষ pure logic — ব্রাউজার ও টেস্ট দুই জায়গায় চলে।
 */

// বাংলা (#2700 N3): SSOT — contract থেকে সরাসরি পোর্ট নীতি আসে।
import networkPolicy from '../../packages/contracts/network-policy.json';

/** বাংলা মন্তব্য: ডিফল্ট বিশ্বস্ত হোস্ট-সাফিক্স (leading-dot, ডট-সীমান্ত ম্যাচ)। */
export const DEFAULT_TRUSTED_MCP_SUFFIXES: readonly string[] = ['.mcp.supremeai.ai'];

/** বাংলা (#2700 N3): contract `trustedHost.allowedPorts` — Python/Edge সমতুল্য। */
export const MCP_ALLOWED_PORTS: readonly number[] = networkPolicy.trustedHost.allowedPorts;

/**
 * বাংলা (#2700 N3): explicit non-standard port নিষিদ্ধ (Python
 * `mcp_security.py` ও Edge `isAllowedMcpPort`-এর parity)। URL API default
 * port গুনে না (`https://host:443`.port === '') — তাই default-port URL
 * স্বয়ংক্রিভায় অনুমোদিত।
 */
export function isAllowedMcpPort(parsed: URL): boolean {
  if (parsed.port === '') return true;
  return MCP_ALLOWED_PORTS.includes(Number(parsed.port));
}

/**
 * বাংলা (#2700 N4): ফার্স্ট-পার্টি গেটওয়ে হোস্ট (কেবল default suffix)।
 * প্ল্যাটফর্ম অ্যাক্সেস টোকেন শুধু এখানেই যায় — env-allowlisted বাহ্যিক হোস্ট
 * কখনো প্ল্যাটফর্ম ক্রেডেনশিয়াল পাবে না (per-connection scoped credential =
 * #2162/#2374 follow-up)।
 */
export function isFirstPartyMcpHost(hostname: string): boolean {
  const host = String(hostname || '')
    .trim()
    .toLowerCase()
    .replace(/\.$/, '');
  if (!host) return false;
  for (const suffix of DEFAULT_TRUSTED_MCP_SUFFIXES) {
    const apex = suffix.slice(1);
    if (host === apex || host.endsWith(suffix)) return true;
  }
  return false;
}

/** বাংলা মন্তব্য: ব্রাউজার (VITE_ প্রিফিক্সড) ও সার্ভার-parity দুই env নামই সমর্থিত। */
export const MCP_HOST_ALLOWLIST_ENV_CLIENT = 'VITE_SUPREMEAI_TRUSTED_MCP_HOSTS';
export const MCP_HOST_ALLOWLIST_ENV_SERVER = 'SUPREMEAI_TRUSTED_MCP_HOSTS';

/** বাংলা মন্তব্য: প্রাইভেট/রিজার্ভড হোস্ট — কখনোই টোকেনযোগ্য টার্গেট নয় (SSRF রক্ষা)। */
const RESTRICTED_NAMES: readonly string[] = [
  'localhost',
  '0.0.0.0',
  'metadata',
  'metadata.google.internal',
];
const RESTRICTED_SUFFIXES: readonly string[] = ['.local', '.internal', '.localhost'];

/** বাংলা মন্তব্য: env-এ কমা-বিভাজিত allowlist নিরাপদে parse করা (dedupe + lowercase + trailing-dot strip)। */
export function parseTrustedMcpHosts(raw: string | undefined | null): string[] {
  if (!raw) return [];
  const cleaned = raw
    .split(',')
    .map((entry) => entry.trim().toLowerCase().replace(/\.$/, ''))
    .filter((entry) => entry.length > 0 && /^[a-z0-9._*-]+$/.test(entry));
  return Array.from(new Set(cleaned));
}

/** বাংলা মন্তব্য: env স্তর থেকে allowlist রেজলভ (browser VITE_ আগে, সার্ভার parity পরে)। */
export function resolveEnvAllowlist(env?: Record<string, string | undefined>): string[] {
  if (env) {
    return parseTrustedMcpHosts(
      env[MCP_HOST_ALLOWLIST_ENV_CLIENT] ?? env[MCP_HOST_ALLOWLIST_ENV_SERVER]
    );
  }
  let rawEnv: Record<string, string | undefined> = {};
  try {
    // বাংলা মন্তব্য: import.meta.env (Vite) — ব্রাউজার ও vitest দুই রানটাইমেই থাকে।
    const meta = import.meta as unknown as { env?: Record<string, string | undefined> };
    if (meta?.env) rawEnv = meta.env;
  } catch {
    // বাংলা মন্তব্য: import.meta অনুপস্থিত হলে চুপচাপ এগোয় — process.env fallback নিচে।
  }
  try {
    // বাংলা মন্তব্য: সার্ভার-parity env (node প্রসঙ্গে) — থাকলে মিলিয়ে নেয়।
    const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
    if (proc?.env) rawEnv = { ...proc.env, ...rawEnv };
  } catch {
    // বাংলা মন্তব্য: process অনুপস্থিত ব্রাউজারে স্বাভাবিক।
  }
  return parseTrustedMcpHosts(
    rawEnv[MCP_HOST_ALLOWLIST_ENV_CLIENT] ?? rawEnv[MCP_HOST_ALLOWLIST_ENV_SERVER]
  );
}

/** বাংলা মন্তব্য: প্রাইভেট/রিজার্ভড নেটওয়ার্ক টার্গেট হার্ড-ব্লক (নাম, সাফিক্স ও IP লিটারাল)। */
export function isPrivateOrReservedHost(hostname: string): boolean {
  const host = String(hostname || '')
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '');
  if (!host) return true;
  if (RESTRICTED_NAMES.includes(host)) return true;
  if (RESTRICTED_SUFFIXES.some((suffix) => host.endsWith(suffix))) return true;
  // বাংলা মন্তব্য: IPv4 লিটারাল — loopback, RFC1918, link-local ও unspecified ব্লক।
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    return false;
  }
  // বাংলা মন্তব্য: IPv6 — loopback, unique-local (fc00::/7) ও link-local (fe80::/10)।
  if (host === '::1' || host === '::') return true;
  if (/^f[cd]/.test(host) || /^fe[89ab]/.test(host)) return true;
  return false;
}

/**
 * বাংলা মন্তব্য: হোস্টনেম ট্রাস্টেড কি না।
 * - ডিফল্ট ট্রাস্ট: নিজের Personal MCP Gateway (`*.mcp.supremeai.ai`)।
 * - extraHosts: exact হোস্ট, leading-dot suffix (`.corp.example.com`) বা
 *   wildcard (`*.corp.example.com`) ফরম চলবে। suffix ম্যাচ সবসময়
 *   ডট-সীমান্তে — আংশিক-ম্যাচ (`evil-mcp.supremeai.ai`) বাইপাস ব্লক।
 */
export function isTrustedMcpHost(hostname: string, extraHosts: readonly string[] = []): boolean {
  const host = String(hostname || '')
    .trim()
    .toLowerCase()
    .replace(/\.$/, '');
  if (!host) return false;
  for (const suffix of DEFAULT_TRUSTED_MCP_SUFFIXES) {
    const apex = suffix.slice(1);
    if (host === apex || host.endsWith(suffix)) return true;
  }
  for (const allowed of extraHosts) {
    if (allowed === host) return true;
    if (
      allowed.startsWith('*.') &&
      (host.endsWith(allowed.slice(1)) || host === allowed.slice(2))
    ) {
      return true;
    }
    if (allowed.startsWith('.') && host.endsWith(allowed)) return true;
  }
  return false;
}

export interface McpTargetTrustResult {
  trusted: boolean;
  hostname: string;
  reason: string;
}

/**
 * বাংলা মন্তব্য: এক URL-এর সম্পূর্ণ ট্রাস্ট মূল্যায়ন — https-only,
 * প্রাইভেট/রিজার্ভড হার্ড-ব্লক ও allowlist একসাথে (সার্ভার parity)।
 */
export function evaluateMcpTargetTrust(
  serverUrl: string,
  options: { extraHosts?: readonly string[]; env?: Record<string, string | undefined> } = {}
): McpTargetTrustResult {
  const extraHosts = options.extraHosts ?? resolveEnvAllowlist(options.env);
  let parsed: URL;
  try {
    parsed = new URL(String(serverUrl || '').trim());
  } catch {
    return { trusted: false, hostname: '', reason: 'Invalid MCP serverUrl.' };
  }
  if (parsed.protocol !== 'https:') {
    return {
      trusted: false,
      hostname: parsed.hostname,
      reason: 'MCP serverUrl must use https://.',
    };
  }
  if (isPrivateOrReservedHost(parsed.hostname)) {
    return {
      trusted: false,
      hostname: parsed.hostname,
      reason: 'Access to private network or metadata addresses is restricted.',
    };
  }
  if (!isTrustedMcpHost(parsed.hostname, extraHosts)) {
    return {
      trusted: false,
      hostname: parsed.hostname,
      reason: `MCP host '${parsed.hostname}' is not registered/trusted. Allowed: ${DEFAULT_TRUSTED_MCP_SUFFIXES.join(
        ', '
      )} or ${MCP_HOST_ALLOWLIST_ENV_CLIENT}/${MCP_HOST_ALLOWLIST_ENV_SERVER}.`,
    };
  }
  // #2700 N3: contract port policy — trusted host হলেও অনুমোদিত পোর্ট ছাড়া বাতিল।
  if (!isAllowedMcpPort(parsed)) {
    return {
      trusted: false,
      hostname: parsed.hostname,
      reason: `MCP port ${parsed.port} is not allowed for '${parsed.hostname}'. Allowed ports: ${MCP_ALLOWED_PORTS.join(', ')}.`,
    };
  }
  return { trusted: true, hostname: parsed.hostname, reason: '' };
}

export interface McpHeaderGate {
  headers: Record<string, string>;
  trusted: boolean;
  hostname: string;
  reason: string;
}

export interface McpInvokeBodyVerdict {
  ok: boolean;
  reason: string;
}

/**
 * বাংলা (#2700 N2b): HTTP 200 ≠ tool success — invoke response body-র
 * চার-স্তর যাচাই (Edge N2-এর parity): JSON/SSE parse, JSON-RPC envelope
 * validity, JSON-RPC error, MCP `result.isError`। শুধু সব পাস হলে ok।
 */
export function evaluateMcpInvokeBody(raw: string): McpInvokeBodyVerdict {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return { ok: false, reason: 'empty response body' };
  let parsed: unknown = null;
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return { ok: false, reason: 'malformed JSON body' };
    }
  } else {
    // SSE frame: শেষ পার্সেযোগ্য `data:` ফ্রেম নেওয়া হয়।
    const dataLines = trimmed
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trim())
      .filter(Boolean);
    for (let i = dataLines.length - 1; i >= 0; i -= 1) {
      try {
        parsed = JSON.parse(dataLines[i] as string);
        break;
      } catch {
        // আগের ফ্রেম চেষ্টা করুন।
      }
    }
    if (parsed === null) return { ok: false, reason: 'unparseable MCP payload' };
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { ok: false, reason: 'body is not a JSON-RPC envelope' };
  }
  const envelope = parsed as Record<string, unknown>;
  if (!('result' in envelope) && !('error' in envelope)) {
    return { ok: false, reason: 'body is not a valid JSON-RPC envelope' };
  }
  if (envelope.error) {
    const err = envelope.error;
    const message =
      typeof err === 'object' && err !== null && 'message' in err
        ? String((err as { message?: unknown }).message ?? '')
        : String(err);
    return { ok: false, reason: `JSON-RPC error: ${message || JSON.stringify(err)}` };
  }
  const result = envelope.result;
  if (
    typeof result === 'object' &&
    result !== null &&
    (result as { isError?: unknown }).isError === true
  ) {
    return { ok: false, reason: 'MCP tool reported isError=true' };
  }
  return { ok: true, reason: '' };
}

/**
 * বাংলা মন্তব্য: fail-closed হেডার গেট (acceptance ১ ও ৩-এর কোর)।
 * বিশ্বস্ত হোস্টে টোকেন থাকলে `Authorization: Bearer` যোগ হয়; অবিশ্বস্ত বা
 * অবৈধ টার্গেটে টোকেন withhold হয় — বাকি হেডার অপরিবর্তিত থাকে।
 */
export function buildMcpHeaders(
  serverUrl: string,
  token: string,
  options: { extraHosts?: readonly string[]; env?: Record<string, string | undefined> } = {}
): McpHeaderGate {
  const verdict = evaluateMcpTargetTrust(serverUrl, options);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  // #2700 N4: প্ল্যাটফর্ম টোকেন কেবল ফার্স্ট-পার্টি গেটওয়ে (*.mcp.supremeai.ai)-এ;
  // env-allowlisted বাহ্যিক হোস্ট trusted হলেও টোকেন পাবে না (credential leak বন্ধ)।
  if (verdict.trusted && token && isFirstPartyMcpHost(verdict.hostname)) {
    headers.Authorization = `Bearer ${token}`;
  }
  return {
    headers,
    trusted: verdict.trusted,
    hostname: verdict.hostname,
    reason: verdict.reason,
  };
}
