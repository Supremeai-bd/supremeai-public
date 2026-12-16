import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  applyRuntimeCspNonceToHtml,
  formatCspNonceAttr,
  getDocumentCspNonce,
  injectCspNonceIntoHtmlTags,
  sanitizeCspNonce,
  transpileForPreview,
  validateJavaScriptSyntax,
} from '../cspPreviewCompiler';
import { logger } from '../logger';
import {
  ENDPOINTS,
  resolveCanonicalMcpTowerUrl,
  resolveMeshServiceOrigin,
  resolveServerBackendOrigin,
  validateEndpointConfig,
} from '../../config/endpoints';
import {
  generateHeuristicChatTitle,
  isDefaultSessionTitle,
  requestAutoChatTitle,
  sanitizeChatTitle,
} from '../chatTitleGenerator';
import { buildSandboxSrcDoc } from '../../components/workspace/WorkspacePreviewTab';
import { registerAuthTotpRoutes } from '../../server/routes/authTotp';
import { generateTotpToken } from '../../server/totp';
import { onRequest as onEdgeTerminal } from '../../../functions/api/workspace/terminal';
import { onRequest as onEdgeIntent } from '../../../functions/api/intent/analyze';
import { onRequest as onEdgeTts } from '../../../functions/api/tts/edge';

const ROOT = path.resolve(__dirname, '../../..');
const TOTP_VAULT_FILE = path.join(process.cwd(), '.supremeai-totp-vault.json');

afterEach(() => {
  vi.restoreAllMocks();
  try {
    if (fs.existsSync(TOTP_VAULT_FILE)) {
      fs.unlinkSync(TOTP_VAULT_FILE);
    }
  } catch {
    // Ignore test cleanup races
  }
});

describe('Batch 2 Audit Guardrails (#296 CSP Nonce & Sucrase, #299 Code Hygiene, #295 Coverage)', () => {
  it('#296: enforces strict nonce-based CSP in public/_headers without unsafe-inline or unsafe-eval', () => {
    const headersRaw = fs.readFileSync(path.join(ROOT, 'public/_headers'), 'utf8');
    const cspLine = headersRaw
      .split(/\r?\n/)
      .find((line) => line.trim().startsWith('Content-Security-Policy:'));

    expect(cspLine).toBeDefined();
    expect(cspLine).toContain("'nonce-__CSP_NONCE__'");
    // WebAssembly compilation is allowed, but JavaScript eval and inline scripts are not.
    expect(cspLine).toContain("'wasm-unsafe-eval'");
    expect(cspLine).not.toContain("'unsafe-eval'");
    expect(cspLine).not.toContain("'unsafe-inline'");

    const indexHtml = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    expect(indexHtml).not.toContain('onload=');
  });

  it('#296: transpiles TSX/TS locally via Sucrase and injects CSP nonces without eval or Babel CDN', () => {
    expect(sanitizeCspNonce('gRKQgmaDapge4T2evJvF5g==')).toBe('gRKQgmaDapge4T2evJvF5g==');
    expect(sanitizeCspNonce('bad"nonce<>')).toBe('');
    expect(formatCspNonceAttr('ValidNonce123456')).toBe(' nonce="ValidNonce123456"');
    expect(formatCspNonceAttr('')).toBe('');

    const html =
      '<html><head><style>body{margin:0}</style></head><body><script type="module">1</script><script nonce="existing">2</script></body></html>';
    const stamped = injectCspNonceIntoHtmlTags(html, 'NonceAbc12345678');
    expect(stamped).toContain('<style nonce="NonceAbc12345678">');
    expect(stamped).toContain('<script nonce="NonceAbc12345678" type="module">');
    expect(stamped).toContain('<script nonce="existing">');

    const doc = document.implementation.createHTMLDocument('csp');
    const meta = doc.createElement('meta');
    meta.setAttribute('name', 'csp-nonce');
    meta.setAttribute('content', 'RuntimeNonce987654');
    doc.head.appendChild(meta);
    expect(getDocumentCspNonce(doc)).toBe('RuntimeNonce987654');
    expect(applyRuntimeCspNonceToHtml('<script>ok()</script>', doc)).toContain(
      'nonce="RuntimeNonce987654"'
    );

    const tsxCompiled = transpileForPreview(
      'const View: React.FC<{ label: string }> = ({ label }) => <div>{label}</div>;',
      'tsx'
    );
    expect(tsxCompiled.ok).toBe(true);
    if (tsxCompiled.ok) {
      expect(tsxCompiled.code).toContain('React.createElement');
      expect(tsxCompiled.code).not.toContain(': string');
    }

    const badSyntax = validateJavaScriptSyntax('function broken( {');
    expect(badSyntax).toBeTruthy();
    expect(validateJavaScriptSyntax('const x = 1 + 2;')).toBeNull();

    const reactUmdDoc = buildSandboxSrcDoc(
      'export default function Counter() { return <button>Tap</button>; }',
      'tsx',
      true
    );
    expect(reactUmdDoc).not.toContain('babel.min.js');
    expect(reactUmdDoc).not.toContain('(0, eval)');
    expect(reactUmdDoc).toContain('React.createElement');

    const reactEsmDoc = buildSandboxSrcDoc(
      "import { Sparkles } from 'lucide-react';\nexport default function Demo() { return <Sparkles />; }",
      'tsx',
      false
    );
    expect(reactEsmDoc).toContain('importmap');
    expect(reactEsmDoc).not.toContain('babel.min.js');
    expect(reactEsmDoc).not.toContain('(0, eval)');
  });

  it('#299: centralizes endpoints, configures manifest share_target enctype, and keeps logger safe', () => {
    logger.log('dev-log-smoke');
    logger.debug('dev-debug-smoke');
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    logger.warn('warn-check');
    logger.error('err-check');
    expect(warnSpy).toHaveBeenCalledWith('warn-check');
    expect(errSpy).toHaveBeenCalledWith('err-check');

    expect(
      resolveServerBackendOrigin({ SUPREMEAI_BACKEND_URL: 'https://edge.example.com///' })
    ).toBe('https://edge.example.com');
    expect(resolveCanonicalMcpTowerUrl()).toMatch(/\/mcp$/);
    expect(resolveMeshServiceOrigin('supremeai-worker-node')).toContain('supremeai-worker-node');
    expect(typeof ENDPOINTS.webStudio).toBe('string');
    const check = validateEndpointConfig(['webStudio']);
    expect(check.valid).toBe(true);

    const manifestJson = JSON.parse(
      fs.readFileSync(path.join(ROOT, 'public/manifest.json'), 'utf8')
    ) as { share_target?: { enctype?: string } };
    expect(manifestJson.share_target?.enctype).toBe('application/x-www-form-urlencoded');

    // Handwritten src/ files must never contain hardcoded onrender.com URLs
    const walkTsFiles = (dir: string): string[] => {
      const out: string[] = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (entry.name === 'generated' || entry.name === '__tests__') continue;
          out.push(...walkTsFiles(full));
        } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.(test|spec)\.(ts|tsx)$/.test(entry.name)) {
          out.push(full);
        }
      }
      return out;
    };

    const legacyHostToken = ['onrender', 'com'].join('.');
    for (const filePath of walkTsFiles(path.join(ROOT, 'src'))) {
      const content = fs.readFileSync(filePath, 'utf8');
      const rel = path.relative(ROOT, filePath);
      expect(content.indexOf(legacyHostToken), `Unexpected hardcoded host in ${rel}`).toBe(-1);
    }
  });

  it('#295: generates and sanitizes heuristic + remote chat titles cleanly', async () => {
    expect(isDefaultSessionTitle('')).toBe(true);
    expect(isDefaultSessionTitle('New Chat')).toBe(true);
    expect(isDefaultSessionTitle('Kubernetes Pod Debugging')).toBe(false);

    expect(sanitizeChatTitle('Title: **Build React API with JWT!**\nExtra line')).toBe(
      'Build React API with JWT'
    );
    expect(
      generateHeuristicChatTitle(
        'Hey SupremeAI, can you please help me optimize PostgreSQL indexes for JSON?'
      )
    ).toContain('PostgreSQL');
    expect(generateHeuristicChatTitle('```ts\nconst x = 1;\n```')).toBe('TS Code Snippet');
    expect(
      generateHeuristicChatTitle('', { name: 'architecture_diagram_v2.png', mimeType: 'image/png' })
    ).toContain('Image:');
    expect(
      generateHeuristicChatTitle(
        'Check https://www.github.com/Supremeai-bd/supremeai-public issues'
      )
    ).toContain('Github.com');

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ title: 'Title: Secure Edge CSP Nonce' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    await expect(requestAutoChatTitle({ message: 'Add CSP nonce support' })).resolves.toBe(
      'Secure Edge CSP Nonce'
    );
  });

  it('#295: exercises Cloudflare Edge workspace terminal, intent analyzer, and TTS handlers', async () => {
    // 1. Edge Workspace Terminal
    const optRes = await onEdgeTerminal({
      request: new Request('https://supremeai-studio.pages.dev/api/workspace/terminal', {
        method: 'OPTIONS',
      }),
    });
    expect(optRes.status).toBe(204);

    const getRes = await onEdgeTerminal({
      request: new Request('https://supremeai-studio.pages.dev/api/workspace/terminal', {
        method: 'GET',
      }),
    });
    expect(getRes.status).toBe(405);

    const unauthRes = await onEdgeTerminal({
      request: new Request('https://supremeai-studio.pages.dev/api/workspace/terminal', {
        method: 'POST',
        body: JSON.stringify({ command: 'pwd' }),
      }),
    });
    expect(unauthRes.status).toBe(401);

    const forgedSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    const forgedRes = await onEdgeTerminal({
      request: new Request('https://supremeai-studio.pages.dev/api/workspace/terminal', {
        method: 'POST',
        headers: { Authorization: 'Bearer tok_forged_edge', 'Content-Type': 'application/json' },
        body: JSON.stringify({ command: 'pwd' }),
      }),
    });
    expect(forgedRes.status).toBe(401);
    forgedSpy.mockRestore();

    const sessionSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ id: 'usr_edge_1', email: 'edge@supremeai.bd', role: 'user' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );
    for (const cmd of [
      'help',
      'pwd',
      'whoami',
      'date',
      'echo hello edge',
      'ping ftp://bad',
      'htop',
    ]) {
      const cmdRes = await onEdgeTerminal({
        request: new Request('https://supremeai-studio.pages.dev/api/workspace/terminal', {
          method: 'POST',
          headers: { Authorization: 'Bearer tok_valid_edge', 'Content-Type': 'application/json' },
          body: JSON.stringify({ command: cmd }),
        }),
      });
      expect(cmdRes.status).toBe(200);
    }
    sessionSpy.mockRestore();

    // 2. Edge Intent Analyzer
    const badIntent = await onEdgeIntent({
      request: new Request('https://supremeai-studio.pages.dev/api/intent/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: '   ' }),
      }),
    });
    expect(badIntent.status).toBe(400);

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: '```json\n{"primaryGoal":"build_app","recommendedModelId":"supreme-core"}\n```',
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    const geminiIntent = await onEdgeIntent({
      request: new Request('https://supremeai-studio.pages.dev/api/intent/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: 'Build a billing dashboard',
          recentTurns: [{ role: 'user', content: 'Hi' }],
          memorySummary: 'Prefers TypeScript',
        }),
      }),
      env: { GEMINI_API_KEY: 'test-gemini-key' },
    });
    expect(geminiIntent.status).toBe(200);
    await expect(geminiIntent.json()).resolves.toMatchObject({
      source: 'gemini',
      intent: { primaryGoal: 'build_app' },
    });

    // 3. Edge TTS Handler (OPTIONS, 405, 400, MP3 fallback)
    const ttsOpt = await onEdgeTts({
      request: new Request('https://supremeai-studio.pages.dev/api/tts/edge', {
        method: 'OPTIONS',
      }),
    });
    expect(ttsOpt.status).toBe(204);

    const tts405 = await onEdgeTts({
      request: new Request('https://supremeai-studio.pages.dev/api/tts/edge', { method: 'GET' }),
    });
    expect(tts405.status).toBe(405);

    const tts400 = await onEdgeTts({
      request: new Request('https://supremeai-studio.pages.dev/api/tts/edge', {
        method: 'POST',
        body: JSON.stringify({ text: '' }),
      }),
    });
    expect(tts400.status).toBe(400);

    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      return new Response(new Uint8Array([73, 68, 51, 4, 0]), {
        status: 200,
        headers: { 'Content-Type': 'audio/mpeg' },
      });
    });

    const ttsOk = await onEdgeTts({
      request: new Request('https://supremeai-studio.pages.dev/api/tts/edge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: 'কেমন আছেন সবাই। Welcome to SupremeAI Studio live speech test.',
          voiceName: 'Puck',
          language: 'bn',
          pitch: 1.15,
          accent: 'bn-bd',
        }),
      }),
    });
    expect(ttsOk.status).toBe(200);
    const ttsJson = (await ttsOk.json()) as { mimeType: string; audioBase64: string };
    expect(ttsJson.mimeType).toBe('audio/mpeg');
    expect(ttsJson.audioBase64.length).toBeGreaterThan(0);
  });

  it('#295: verifies RFC 6238 admin TOTP enrollment, replay defense, and 2FA verification routes', async () => {
    const app = express();
    app.use(express.json());

    const activeAuthSessions = new Map<string, string>([['tok_admin_1', 'u_admin']]);
    const activeAdminSessions = new Map<string, number>();
    const audits: string[] = [];

    registerAuthTotpRoutes(app, {
      activeAuthSessions,
      activeAdminSessions,
      get customerDirectory() {
        return [{ email: 'admin@supremeai.test', tier: 'enterprise', id: 'c1' }];
      },
      get usersDb() {
        return [
          {
            id: 'u_admin',
            email: 'admin@supremeai.test',
            isAdminEligible: true,
            rbacRole: 'super_admin',
          },
        ];
      },
      verifyLocalSessionToken: () => null,
      resolveRbacUserProfile: (_email, matchedUser) => ({
        isAdminEligible: Boolean(matchedUser?.isAdminEligible),
      }),
      recordAudit: (_actor, action) => {
        audits.push(action);
      },
    });

    const server = app.listen(0);
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    const base = `http://127.0.0.1:${port}`;

    try {
      // Unauthenticated -> 403
      const forbidden = await fetch(`${base}/api/auth/totp/status`);
      expect(forbidden.status).toBe(403);

      // Authenticated status before setup -> enrolled: false
      const statusBefore = await fetch(`${base}/api/auth/totp/status`, {
        headers: { Authorization: 'Bearer tok_admin_1' },
      });
      expect(statusBefore.status).toBe(200);
      await expect(statusBefore.json()).resolves.toMatchObject({ enrolled: false });

      // Verify-2fa before enrollment -> 428
      const preVerify = await fetch(`${base}/api/auth/verify-2fa`, {
        method: 'POST',
        headers: { Authorization: 'Bearer tok_admin_1', 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: '123456', method: 'totp' }),
      });
      expect(preVerify.status).toBe(428);

      const step0Ms = 1_800_000_000_000;
      vi.spyOn(Date, 'now').mockReturnValue(step0Ms);
      // Setup -> generates secret & QR
      const setupRes = await fetch(`${base}/api/auth/totp/setup`, {
        method: 'POST',
        headers: { Authorization: 'Bearer tok_admin_1', 'Content-Type': 'application/json' },
        body: JSON.stringify({ userEmail: 'admin@supremeai.test' }),
      });
      expect(setupRes.status).toBe(200);
      const setupJson = (await setupRes.json()) as { secret: string; qrDataUrl: string };
      expect(setupJson.secret.length).toBeGreaterThan(10);
      expect(setupJson.qrDataUrl.startsWith('data:image/png;base64,')).toBe(true);

      // Confirm with live TOTP code
      const code0 = generateTotpToken(setupJson.secret, step0Ms);
      const confirmRes = await fetch(`${base}/api/auth/totp/confirm`, {
        method: 'POST',
        headers: { Authorization: 'Bearer tok_admin_1', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userEmail: 'admin@supremeai.test',
          token: code0,
          trustFor7Days: true,
        }),
      });
      expect(confirmRes.status).toBe(200);

      // Replay of same 30s step -> 401
      const replayRes = await fetch(`${base}/api/auth/verify-2fa`, {
        method: 'POST',
        headers: { Authorization: 'Bearer tok_admin_1', 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: code0, method: 'totp' }),
      });
      expect(replayRes.status).toBe(401);

      // Next 30s step -> 200 verified
      const step1Ms = step0Ms + 31_000;
      vi.spyOn(Date, 'now').mockReturnValue(step1Ms);
      const code1 = generateTotpToken(setupJson.secret, step1Ms);
      const verifyOk = await fetch(`${base}/api/auth/verify-2fa`, {
        method: 'POST',
        headers: { Authorization: 'Bearer tok_admin_1', 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: code1, method: 'totp', trustFor7Days: true }),
      });
      expect(verifyOk.status).toBe(200);
      expect(audits).toContain('ADMIN_TOTP_ENROLLED');
      expect(audits).toContain('ADMIN_2FA_VERIFIED');
    } finally {
      server.close();
    }
  });
});
