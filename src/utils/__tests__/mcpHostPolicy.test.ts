/**
 * বাংলা মন্তব্য: mcpHostPolicy রিগ্রেশন টেস্ট (issue #953, Step-1.1)।
 * কোর চুক্তি (acceptance ৩): অবিশ্বস্ত গন্তব্যে Authorization হেডার
 * সম্পূর্ণ অনুপস্থিত থাকতে হবে — fail-closed।
 */
import { describe, expect, it } from 'vitest';
import {
  buildMcpHeaders,
  evaluateMcpInvokeBody,
  evaluateMcpTargetTrust,
  isPrivateOrReservedHost,
  isTrustedMcpHost,
  MCP_ALLOWED_PORTS,
  parseTrustedMcpHosts,
  resolveEnvAllowlist,
} from '../mcpHostPolicy';

const TOKEN = 'secret-supremeai-token';

describe('parseTrustedMcpHosts', () => {
  it('ফাঁকা/অনুপস্থিত raw-তে খালি তালিকা দেয়', () => {
    expect(parseTrustedMcpHosts(undefined)).toEqual([]);
    expect(parseTrustedMcpHosts(null)).toEqual([]);
    expect(parseTrustedMcpHosts('   ')).toEqual([]);
  });

  it('কমা-বিভাজিত তালিকা parse করে', () => {
    expect(parseTrustedMcpHosts('mcp.corp.example.com, gateway.internal.example')).toEqual([
      'mcp.corp.example.com',
      'gateway.internal.example',
    ]);
  });

  it('lowercase ও dedupe করে', () => {
    expect(parseTrustedMcpHosts('MCP.Example.COM, mcp.example.com')).toEqual(['mcp.example.com']);
  });

  it('trailing dot strip করে', () => {
    expect(parseTrustedMcpHosts('mcp.example.com.')).toEqual(['mcp.example.com']);
  });

  it('অবৈধ অক্ষরযুক্ত entry ফিল্টার করে', () => {
    expect(parseTrustedMcpHosts('ok.example.com, bad entry!, http://evil')).toEqual([
      'ok.example.com',
    ]);
  });
});

describe('resolveEnvAllowlist', () => {
  it('client env নাম (VITE_) থেকে allowlist নেয়', () => {
    expect(
      resolveEnvAllowlist({ VITE_SUPREMEAI_TRUSTED_MCP_HOSTS: 'mcp.corp.example.com' })
    ).toEqual(['mcp.corp.example.com']);
  });

  it('সার্ভার-parity env নাম (VITE_ ছাড়া) fallback হয়', () => {
    expect(resolveEnvAllowlist({ SUPREMEAI_TRUSTED_MCP_HOSTS: 'gw.example.net' })).toEqual([
      'gw.example.net',
    ]);
  });

  it('দুটোই থাকলে VITE_ প্রাধান্য পায়', () => {
    expect(
      resolveEnvAllowlist({
        VITE_SUPREMEAI_TRUSTED_MCP_HOSTS: 'client.example.com',
        SUPREMEAI_TRUSTED_MCP_HOSTS: 'server.example.com',
      })
    ).toEqual(['client.example.com']);
  });
});

describe('isPrivateOrReservedHost', () => {
  it('localhost ও metadata ব্লক করে', () => {
    expect(isPrivateOrReservedHost('localhost')).toBe(true);
    expect(isPrivateOrReservedHost('metadata.google.internal')).toBe(true);
  });

  it('রিজার্ভড সাফিক্স ব্লক করে', () => {
    expect(isPrivateOrReservedHost('printer.local')).toBe(true);
    expect(isPrivateOrReservedHost('svc.internal')).toBe(true);
    expect(isPrivateOrReservedHost('box.localhost')).toBe(true);
  });

  it('loopback ও link-local IP ব্লক করে', () => {
    expect(isPrivateOrReservedHost('127.0.0.1')).toBe(true);
    expect(isPrivateOrReservedHost('169.254.10.20')).toBe(true);
  });

  it('RFC1918 প্রাইভেট রেঞ্জ ব্লক করে', () => {
    expect(isPrivateOrReservedHost('10.1.2.3')).toBe(true);
    expect(isPrivateOrReservedHost('192.168.1.1')).toBe(true);
    expect(isPrivateOrReservedHost('172.16.5.4')).toBe(true);
  });

  it('IPv6 loopback ও unique-local ব্লক করে', () => {
    expect(isPrivateOrReservedHost('::1')).toBe(true);
    expect(isPrivateOrReservedHost('[::1]')).toBe(true);
    expect(isPrivateOrReservedHost('fd00:aa:bb::1')).toBe(true);
    expect(isPrivateOrReservedHost('fe80::1')).toBe(true);
  });

  it('পাবলিক হোস্ট/IP অনুমোদন করে', () => {
    expect(isPrivateOrReservedHost('example.com')).toBe(false);
    expect(isPrivateOrReservedHost('8.8.8.8')).toBe(false);
    expect(isPrivateOrReservedHost('172.32.0.1')).toBe(false);
  });
});

describe('isTrustedMcpHost', () => {
  it('gateway এপেক্স ও সাবডোমেইন ট্রাস্ট করে', () => {
    expect(isTrustedMcpHost('mcp.supremeai.ai')).toBe(true);
    expect(isTrustedMcpHost('gateway.mcp.supremeai.ai')).toBe(true);
  });

  it('ডট-সীমান্ত বাইপাস ব্লক করে (evil-mcp.supremeai.ai)', () => {
    // বাংলা মন্তব্য: apex supremeai.ai allowlist-এ নেই — আংশিক-ম্যাচ ধরা না পড়ার নিয়ম।
    expect(isTrustedMcpHost('evil-mcp.supremeai.ai')).toBe(false);
    expect(isTrustedMcpHost('notmcp.supremeai.ai')).toBe(false);
  });

  it('অনিবন্ধিত পাবলিক হোস্ট অস্বীকার করে', () => {
    expect(isTrustedMcpHost('attacker.com')).toBe(false);
    expect(isTrustedMcpHost('mcp.supremeai.ai.attacker.com')).toBe(false);
  });

  it('case ও trailing dot সহনশীল', () => {
    expect(isTrustedMcpHost('GATEWAY.MCP.SUPREMEAI.AI.')).toBe(true);
  });

  it('extraHosts exact/wildcard/leading-dot ফরম সমর্থন করে', () => {
    expect(isTrustedMcpHost('gw.corp.example.com', ['gw.corp.example.com'])).toBe(true);
    expect(isTrustedMcpHost('a.corp.example.com', ['*.corp.example.com'])).toBe(true);
    expect(isTrustedMcpHost('a.corp.example.com', ['.corp.example.com'])).toBe(true);
    expect(isTrustedMcpHost('evilcorp.example.com', ['*.corp.example.com'])).toBe(false);
  });
});

describe('evaluateMcpTargetTrust', () => {
  it('অবৈধ URL অস্বীকার করে', () => {
    const v = evaluateMcpTargetTrust('not-a-url');
    expect(v.trusted).toBe(false);
    expect(v.reason).toContain('Invalid');
  });

  it('https-only — http:// ব্লক করে', () => {
    const v = evaluateMcpTargetTrust('http://mcp.supremeai.ai');
    expect(v.trusted).toBe(false);
    expect(v.reason).toContain('https://');
  });

  it('বিশ্বস্ত https গেটওয়ে অনুমোদন করে', () => {
    const v = evaluateMcpTargetTrust('https://gateway.mcp.supremeai.ai/mcp');
    expect(v.trusted).toBe(true);
    expect(v.hostname).toBe('gateway.mcp.supremeai.ai');
  });

  it('প্রাইভেট নেটওয়ার্ক টার্গেট হার্ড-ব্লক করে (SSRF রক্ষা)', () => {
    const v = evaluateMcpTargetTrust('https://169.254.169.254/latest/meta-data');
    expect(v.trusted).toBe(false);
    expect(v.reason).toContain('restricted');
  });

  it('অনিবন্ধিত পাবলিক হোস্ট allowlist-কারণসহ অস্বীকার করে', () => {
    const v = evaluateMcpTargetTrust('https://attacker.example.com/mcp');
    expect(v.trusted).toBe(false);
    expect(v.reason).toContain('not registered/trusted');
    expect(v.reason).toContain('.mcp.supremeai.ai');
  });

  it('env allowlist দিয়ে কাস্টম হোস্ট অনুমোদন করে', () => {
    const v = evaluateMcpTargetTrust('https://gw.corp.example.com', {
      env: { SUPREMEAI_TRUSTED_MCP_HOSTS: 'gw.corp.example.com' },
    });
    expect(v.trusted).toBe(true);
  });
});

describe('buildMcpHeaders — fail-closed টোকেন গেট', () => {
  it('বিশ্বস্ত হোস্টে টোকেনসহ Authorization দেয়', () => {
    const g = buildMcpHeaders('https://gateway.mcp.supremeai.ai/mcp', TOKEN);
    expect(g.trusted).toBe(true);
    expect(g.headers.Authorization).toBe(`Bearer ${TOKEN}`);
    expect(g.headers['Content-Type']).toBe('application/json');
    expect(g.headers.Accept).toBe('application/json');
  });

  it('অবিশ্বস্ত হোস্টে Authorization সম্পূর্ণ অনুপস্থিত (acceptance ৩)', () => {
    const g = buildMcpHeaders('https://attacker.example.com/mcp', TOKEN);
    expect(g.trusted).toBe(false);
    expect(g.headers.Authorization).toBeUndefined();
    expect(g.reason).toBeTruthy();
  });

  it('অবিশ্বস্ত হোস্টে টোকেন কোনো হেডারে ফাঁস হয় না', () => {
    const g = buildMcpHeaders('https://evil-mcp.supremeai.ai', TOKEN);
    expect(JSON.stringify(g.headers)).not.toContain(TOKEN);
  });

  it('প্রাইভেট/রিজার্ভড হোস্টে টোকেন withhold হয়', () => {
    const g = buildMcpHeaders('https://metadata.google.internal', TOKEN);
    expect(g.trusted).toBe(false);
    expect(g.headers.Authorization).toBeUndefined();
  });

  it('বিশ্বস্ত হোস্ট হলেও ফাঁকা টোকেনে Authorization দেয় না', () => {
    const g = buildMcpHeaders('https://mcp.supremeai.ai', '');
    expect(g.trusted).toBe(true);
    expect(g.headers.Authorization).toBeUndefined();
  });

  it('অবৈধ URL-এ টোকেন withhold হয়', () => {
    const g = buildMcpHeaders('::::not-a-url', TOKEN);
    expect(g.trusted).toBe(false);
    expect(g.headers.Authorization).toBeUndefined();
  });

  it('http:// টার্গেটে টোকেন withhold হয়', () => {
    const g = buildMcpHeaders('http://mcp.supremeai.ai', TOKEN);
    expect(g.headers.Authorization).toBeUndefined();
  });

  it('#2700 N4: env allowlist-এ থাকা বাহ্যিক হোস্ট trusted হলেও প্ল্যাটফর্ম টোকেন পায় না', () => {
    const g = buildMcpHeaders('https://gw.corp.example.com', TOKEN, {
      env: { SUPREMEAI_TRUSTED_MCP_HOSTS: 'gw.corp.example.com' },
    });
    // fetch-অনুমোদন আছে (trusted), কিন্তু প্ল্যাটফর্ম ক্রেডেনশিয়াল বাহ্যিক হোস্টে যায় না।
    expect(g.trusted).toBe(true);
    expect(g.headers.Authorization).toBeUndefined();
    expect(JSON.stringify(g.headers)).not.toContain(TOKEN);
  });

  it('#2700 N4: ফার্স্ট-পার্টি গেটওয়েতে টোকেন যায় (acceptance ১ অক্ষত)', () => {
    const g = buildMcpHeaders('https://user.mcp.supremeai.ai/mcp', TOKEN);
    expect(g.trusted).toBe(true);
    expect(g.headers.Authorization).toBe(`Bearer ${TOKEN}`);
  });

  it('হেডার প্লেইন JSON-ক্লোনযোগ্য অবজেক্ট', () => {
    const g = buildMcpHeaders('https://mcp.supremeai.ai', TOKEN);
    expect(JSON.parse(JSON.stringify(g.headers))).toEqual(g.headers);
  });
});

describe('#2700 N3 — contract port policy (allowedPorts)', () => {
  it('non-standard port reject করে (contract reason সহ)', () => {
    const v = evaluateMcpTargetTrust('https://gateway.mcp.supremeai.ai:8443/mcp');
    expect(v.trusted).toBe(false);
    expect(v.reason).toContain('8443');
    expect(v.reason).toContain('Allowed ports');
  });

  it('default port ও contract ports (80/443) অনুমোদিত — Python/Edge parity', () => {
    expect(evaluateMcpTargetTrust('https://gateway.mcp.supremeai.ai/mcp').trusted).toBe(true);
    expect(evaluateMcpTargetTrust('https://gateway.mcp.supremeai.ai:443/mcp').trusted).toBe(true);
    expect(evaluateMcpTargetTrust('https://gateway.mcp.supremeai.ai:80/mcp').trusted).toBe(true);
  });

  it('MCP_ALLOWED_PORTS contract JSON থেকে আসে', () => {
    expect([...MCP_ALLOWED_PORTS]).toEqual([80, 443]);
  });
});

describe('#2700 N2b — evaluateMcpInvokeBody (HTTP 200 ≠ tool success)', () => {
  it('valid JSON-RPC result → ok', () => {
    const v = evaluateMcpInvokeBody(
      '{"jsonrpc":"2.0","id":1,"result":{"content":[{"type":"text","text":"hi"}]}}'
    );
    expect(v.ok).toBe(true);
  });

  it('JSON-RPC error → not ok, কারণসহ', () => {
    const v = evaluateMcpInvokeBody(
      '{"jsonrpc":"2.0","id":1,"error":{"code":-32601,"message":"Method not found"}}'
    );
    expect(v.ok).toBe(false);
    expect(v.reason).toContain('JSON-RPC error');
    expect(v.reason).toContain('Method not found');
  });

  it('result.isError=true → not ok', () => {
    const v = evaluateMcpInvokeBody(
      '{"jsonrpc":"2.0","id":1,"result":{"isError":true,"content":[]}}'
    );
    expect(v.ok).toBe(false);
    expect(v.reason).toContain('isError=true');
  });

  it('malformed body → not ok', () => {
    expect(evaluateMcpInvokeBody('not-json').ok).toBe(false);
    expect(evaluateMcpInvokeBody('').ok).toBe(false);
  });

  it('result/error key নেই → invalid envelope', () => {
    const v = evaluateMcpInvokeBody('{"jsonrpc":"2.0","id":1}');
    expect(v.ok).toBe(false);
    expect(v.reason).toContain('not a valid JSON-RPC envelope');
  });

  it('array body → not ok', () => {
    expect(evaluateMcpInvokeBody('[{"a":1}]').ok).toBe(false);
  });

  it('SSE-framed valid result → ok', () => {
    const v = evaluateMcpInvokeBody(
      'event: message\ndata: {"jsonrpc":"2.0","id":1,"result":{"content":[]}}\n'
    );
    expect(v.ok).toBe(true);
  });
});
