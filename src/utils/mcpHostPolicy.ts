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
 *   কনট্র্যাক্ট `packages/contracts/network-policy.json` (private মনোরিপো)
 *   একই সেমান্টিক্স ব্যবহার করে: ডিফল্ট সাফিক্স `.mcp.supremeai.ai`,
 *   allowlist env, ডট-সীমান্ত suffix ম্যাচ, https-only, প্রাইভেট/রিজার্ভড
 *   হোস্ট হার্ড-ব্লক। পাবলিক রিপোতে network-policy.json নেই, তাই ভ্যালুগুলো
 *   এখানে mirror করা — পরিবর্তনে দুই পাশ একসাথে আপডেট করতে হবে।
 *
 * নিয়ম: fetch-নিরপেক্ষ pure logic — ব্রাউজার ও টেস্ট দুই জায়গায় চলে।
 */

/** বাংলা মন্তব্য: ডিফল্ট বিশ্বস্ত হোস্ট-সাফিক্স (leading-dot, ডট-সীমান্ত ম্যাচ)। */
export const DEFAULT_TRUSTED_MCP_SUFFIXES: readonly string[] = ['.mcp.supremeai.ai'];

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
    return parseTrustedMcpHosts(env[MCP_HOST_ALLOWLIST_ENV_CLIENT] ?? env[MCP_HOST_ALLOWLIST_ENV_SERVER]);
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
  return parseTrustedMcpHosts(rawEnv[MCP_HOST_ALLOWLIST_ENV_CLIENT] ?? rawEnv[MCP_HOST_ALLOWLIST_ENV_SERVER]);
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
    if (allowed.startsWith('*.') && (host.endsWith(allowed.slice(1)) || host === allowed.slice(2))) {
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
      reason: `MCP host '${parsed.hostname}' is not registered/trusted. Allowed: ${
        DEFAULT_TRUSTED_MCP_SUFFIXES.join(', ')
      } or ${MCP_HOST_ALLOWLIST_ENV_CLIENT}/${MCP_HOST_ALLOWLIST_ENV_SERVER}.`,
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
  if (verdict.trusted && token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return {
    headers,
    trusted: verdict.trusted,
    hostname: verdict.hostname,
    reason: verdict.reason,
  };
}
