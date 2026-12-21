import { Hono } from 'hono';
import type {
  InfisicalVaultKeyEntry,
  LlmKeyTestResult,
  ProviderMeshEntry,
} from '../../server/providerRegistry';
import type { AdminToolAccessDeps } from './adminToolAccess';
import { createAdminDispatchHandler } from './honoRouteKit';

/**
 * Admin Providers & Infisical Vault — provider mesh + Infisical secrets
 * (Hono port, W8 #582)।
 *
 * পুরনো Express `routes/admin/providers.ts`-এর হুবহু twin (৯টি রুট:
 * mesh CRUD, live probe/probe-all, priority swap, vault-keys, infisical
 * sync)। Node/Edge contract: Node-only (Edge `/api/admin/*` relay-first)।
 * `providerMesh`/`infisicalExtraVaultKeys` reassignment (setter) ও
 * `maskServerSecret`/`probeProviderUpstream`/`buildInfisicalVaultKeys`
 * সব injected — holder `server/adminProvidersNodeDeps.ts`। GoogleGenAI
 * SDK ও env lookup নিজের file-এ নেই (SDK holder-এ, env
 * `globalThis.process` — adminIncidents-এর প্যাটার্ন)।
 */
export interface AdminProvidersDeps extends AdminToolAccessDeps {
  /** reassignment হয় (DELETE/priority) — setter passthrough লাগবে। */
  providerMesh: ProviderMeshEntry[];
  /** reassignment হয় (infisical sync) — setter passthrough লাগবে। */
  infisicalExtraVaultKeys: InfisicalVaultKeyEntry[];
  PROVIDER_KEY_ENV: Record<string, string>;
  PROVIDER_DISPLAY_NAMES: Record<string, string>;
  maskServerSecret: (val: string) => string;
  probeProviderUpstream: (
    provider: string,
    apiKey: string
  ) => Promise<{
    status: 'healthy' | 'degraded' | 'unhealthy' | 'untested';
    latencyMs: number;
    message: string;
  }>;
  buildInfisicalVaultKeys: () => unknown[];
  /** সত্যিকার chat completion দিয়ে key tester (Key Tester sub-tab)। */
  testLlmCompletion: (
    provider: string,
    apiKey: string,
    options?: { model?: string; message?: string }
  ) => Promise<LlmKeyTestResult>;
  /** Node-only GoogleGenAI handshake — holder inject (SDK Edge bundle-এ যাবে না)। */
  googleAiProbe: (apiKey: string) => Promise<{
    status: 'healthy' | 'degraded';
    latencyMs: number;
    message: string;
  }>;
}

type ProviderMeshItem = ProviderMeshEntry;

const AREA_RATE = { windowMs: 60_000, max: 600 } as const;

const env = (): Record<string, string | undefined> =>
  (globalThis as unknown as { process?: { env?: Record<string, string | undefined> } }).process
    ?.env ?? {};

/** `node:crypto` randomBytes-এর WebCrypto সমতুল্য (runtime-neutral)। */
const randomHex4 = (): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) =>
    b.toString(16).padStart(2, '0')
  ).join('');

const isInfisicalLive = (): boolean =>
  Boolean(env().INFISICAL_TOKEN?.trim() && env().INFISICAL_PROJECT_ID?.trim());

export function createAdminProvidersRoutes(
  deps: AdminProvidersDeps | (() => AdminProvidersDeps)
): Hono {
  const app = new Hono();

  const handle = createAdminDispatchHandler<AdminProvidersDeps>({
    deps,
    defaultRateLimit: AREA_RATE,
    run: async (c, d, { resolveActor, audit, path, method }) => {
      const safeProbeUpstream = async (
        provider: string,
        apiKey: string
      ): Promise<{ status: ProviderMeshItem['status']; latencyMs: number; message: string }> => {
        try {
          return await d.probeProviderUpstream(provider, apiKey);
        } catch (err: unknown) {
          return {
            status: 'degraded',
            latencyMs: 0,
            message: err instanceof Error ? err.message : 'Upstream probe failed.',
          };
        }
      };

      // GET /api/admin/providers — mesh + vault summary।
      if (path === '/api/admin/providers' && method === 'GET') {
        const hasInfisicalLive = isInfisicalLive();
        const totalSecrets = d.buildInfisicalVaultKeys().length;
        return c.json({
          providers: d.providerMesh,
          vaultSummary: {
            connected: hasInfisicalLive,
            engine: 'Infisical Secrets Vault',
            mode: hasInfisicalLive ? 'live-api' : 'local-env',
            totalSecrets,
            detail: hasInfisicalLive
              ? `Connected to Infisical project (${totalSecrets} tracked secrets)`
              : 'INFISICAL_TOKEN / INFISICAL_PROJECT_ID not configured — reading server environment keys only.',
            lastSyncedAt: new Date().toISOString(),
          },
        });
      }

      // POST /api/admin/providers — add key + live upstream probe (201)।
      if (path === '/api/admin/providers' && method === 'POST') {
        const raw = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
        const body: Record<string, unknown> = raw || {};
        const {
          provider = 'openai',
          displayName,
          rawKey,
          rateLimitTpm = '2,000,000 TPM',
          priority,
          infisicalPath,
          infisicalEnv = 'prod',
          region = 'global-edge',
        } = body;

        if (!displayName || !String(displayName).trim()) {
          return c.json({ error: 'Provider display name is required.' }, 400);
        }
        if (!rawKey || String(rawKey).trim().length < 6) {
          return c.json({ error: 'Valid API key secret (min 6 chars) is required.' }, 400);
        }

        const cleanProvider = String(provider).trim();
        const cleanName = String(displayName).trim();
        const cleanKey = String(rawKey).trim();
        const nextPriority =
          typeof priority === 'number' && Number.isFinite(priority) && priority > 0
            ? priority
            : d.providerMesh.length + 1;

        // বাংলা মন্তব্য: হার্ডকোডেড ভুয়া ল্যাটেন্সির বদলে নতুন কী যোগ করার সাথে সাথে লাইভ আপস্ট্রিম প্রোব চালানো হয়
        let probeStatus: ProviderMeshItem['status'] = 'untested';
        let measuredLatency = 0;
        let lastCheckedLabel = 'Added (pending live probe)';
        if (cleanProvider !== 'google_ai_studio' && cleanProvider !== 'vertex_ai') {
          const probe = await safeProbeUpstream(cleanProvider, cleanKey);
          probeStatus = probe.status;
          measuredLatency = probe.latencyMs;
          lastCheckedLabel = `${new Date().toLocaleTimeString()} (${probe.status.toUpperCase()}: ${probe.message})`;
        }

        const defaultPath = `/ai-providers/${cleanProvider.toUpperCase()}_API_KEY`;
        const newProvider: ProviderMeshItem = {
          id: `prov_${cleanProvider}_${Date.now().toString(36)}_${randomHex4()}`,
          provider: cleanProvider,
          displayName: cleanName,
          maskedKey: d.maskServerSecret(cleanKey),
          status: probeStatus,
          latencyMs: measuredLatency,
          avgLatencyMs: measuredLatency,
          /**
           * বাংলা মন্তব্য: **p95 বানানো হয় না।** p95 একটা *পরিমাপ করা percentile* — একবার
           * probe করে সেটা জানা যায় না। আগে `avg × 1.45` লেখা হতো, অর্থাৎ dashboard-এ
           * একটা সংখ্যা দেখাত যা কোনো ডেটা থেকে আসেনি। এখন একটাই নমুনা থাকলে p95 = সেই
           * নমুনা (একই মান, ভুয়া নয়) — আর বেশি নমুনা জমলে percentile হিসাব হবে।
           */
          p95LatencyMs: measuredLatency > 0 ? measuredLatency : 0,
          priority: nextPriority,
          lastChecked: lastCheckedLabel,
          rateLimitTpm: String(rateLimitTpm || '2,000,000 TPM').trim(),
          infisicalPath: String(infisicalPath || defaultPath).trim(),
          infisicalEnv: (infisicalEnv === 'staging' || infisicalEnv === 'dev'
            ? infisicalEnv
            : 'prod') as 'prod' | 'staging' | 'dev',
          vaultVersion: 1,
          region: String(region || 'global-edge').trim(),
        };

        d.providerMesh.push(newProvider);
        d.providerMesh.sort((a, b) => a.priority - b.priority);
        d.providerMesh.forEach((p, i) => {
          p.priority = i + 1;
        });

        audit(
          resolveActor(c.req.raw, body.actor),
          'PROVIDER_KEY_ADDED',
          newProvider.displayName,
          `Added ${cleanProvider} key to Infisical path ${newProvider.infisicalPath} (${newProvider.infisicalEnv})`,
          c.req.raw
        );

        return c.json({ success: true, provider: newProvider, providers: d.providerMesh }, 201);
      }

      // POST /api/admin/providers/probe — single live probe।
      if (path === '/api/admin/providers/probe' && method === 'POST') {
        const raw = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
        const body: Record<string, unknown> = raw || {};
        const { providerId } = body;
        const target = d.providerMesh.find((p) => p.id === providerId);
        if (!target) {
          return c.json({ error: 'Provider route not found.' }, 404);
        }

        const envKeyName = d.PROVIDER_KEY_ENV[target.provider];
        const activeKey = envKeyName ? env()[envKeyName]?.trim() || '' : '';
        let probeStatus: 'healthy' | 'degraded' | 'unhealthy' | 'untested';
        let measuredLatency: number;
        let message = 'No API key configured; provider not verified.';

        if (!activeKey) {
          target.status = 'untested';
          target.latencyMs = 0;
          target.lastChecked = `${new Date().toLocaleTimeString()} (UNTESTED - no key)`;
          audit(
            resolveActor(c.req.raw, body.actor),
            'PROVIDER_PROBE',
            target.displayName,
            `untested: ${message}`,
            c.req.raw
          );
          return c.json({
            success: false,
            provider: target,
            providers: d.providerMesh,
            vaultKeys: d.buildInfisicalVaultKeys(),
            message,
          });
        }

        if (target.provider === 'google_ai_studio') {
          const google = await d.googleAiProbe(activeKey);
          probeStatus = google.status;
          measuredLatency = google.latencyMs;
          message = google.message;
        } else {
          const result = await safeProbeUpstream(target.provider, activeKey);
          probeStatus = result.status;
          measuredLatency = result.latencyMs;
          message = result.message;
        }

        target.status = probeStatus;
        target.latencyMs = measuredLatency;
        target.avgLatencyMs = Math.round(
          (target.avgLatencyMs || measuredLatency) * 0.7 + measuredLatency * 0.3
        );
        // বাংলা মন্তব্য: আগে `avg × 1.55` — কোনো ডেটা ছাড়া বানানো percentile। এখন এই
        // probe-এর সত্যিকারের মানটাই রাখা হয়; একাধিক নমুনা থাকলে সেখান থেকেই হিসাব।
        target.p95LatencyMs = measuredLatency > 0 ? measuredLatency : 0;
        target.lastChecked = `${new Date().toLocaleTimeString()} (${probeStatus.toUpperCase()})`;
        target.maskedKey = d.maskServerSecret(activeKey);

        audit(
          resolveActor(c.req.raw, body.actor),
          'PROVIDER_PROBE',
          target.displayName,
          `${probeStatus} (${measuredLatency}ms): ${message}`,
          c.req.raw
        );
        return c.json({
          success: probeStatus === 'healthy',
          provider: target,
          providers: d.providerMesh,
          vaultKeys: d.buildInfisicalVaultKeys(),
          message: `${message} (${measuredLatency}ms)`,
        });
      }

      // POST /api/admin/providers/probe-all — sequential probes, failure isolated।
      if (path === '/api/admin/providers/probe-all' && method === 'POST') {
        const raw = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
        const body: Record<string, unknown> = raw || {};
        let healthyCount = 0;

        for (const target of d.providerMesh) {
          const envKeyName = d.PROVIDER_KEY_ENV[target.provider];
          const activeKey = envKeyName ? env()[envKeyName]?.trim() || '' : '';

          if (!activeKey) {
            target.status = 'untested';
            target.latencyMs = 0;
            target.lastChecked = `${new Date().toLocaleTimeString()} (UNTESTED - no key)`;
            continue;
          }

          if (target.provider === 'google_ai_studio') {
            const google = await d.googleAiProbe(activeKey);
            target.status = google.status;
            target.latencyMs = google.latencyMs;
          } else {
            const result = await safeProbeUpstream(target.provider, activeKey);
            target.status = result.status;
            target.latencyMs = result.latencyMs;
          }

          target.avgLatencyMs = Math.round(
            (target.avgLatencyMs || target.latencyMs) * 0.65 + target.latencyMs * 0.35
          );
          // বাংলা মন্তব্য: বানানো p95 সরানো হলো — যা মাপা হয়েছে সেটাই রিপোর্ট হয়।
          target.p95LatencyMs = target.latencyMs > 0 ? target.latencyMs : 0;
          target.lastChecked = `${new Date().toLocaleTimeString()} (${target.status.toUpperCase()})`;
          if (target.status === 'healthy') healthyCount += 1;
        }

        const probedCount = d.providerMesh.filter((p) => p.status !== 'untested').length;

        audit(
          resolveActor(c.req.raw, body.actor),
          'PROVIDER_PROBE_ALL',
          'All Provider Keys',
          `Real upstream probe: ${healthyCount}/${probedCount} healthy, ${d.providerMesh.length - probedCount} untested (no key)`,
          c.req.raw
        );

        return c.json({
          success: true,
          providers: d.providerMesh,
          vaultKeys: d.buildInfisicalVaultKeys(),
          message: `Probed ${probedCount} configured provider(s): ${healthyCount} healthy. ${d.providerMesh.length - probedCount} not configured (untested).`,
        });
      }

      // POST /api/admin/providers/priority — failover order swap।
      if (path === '/api/admin/providers/priority' && method === 'POST') {
        const raw = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
        const body: Record<string, unknown> = raw || {};
        const { providerId, direction } = body;
        if (direction !== 'up' && direction !== 'down') {
          return c.json({ error: 'direction must be "up" or "down".' }, 400);
        }
        const sorted = [...d.providerMesh].sort((a, b) => a.priority - b.priority);
        const idx = sorted.findIndex((p) => p.id === providerId);
        if (idx === -1) {
          return c.json({ error: 'Provider route not found.' }, 404);
        }
        const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
        if (swapIdx >= 0 && swapIdx < sorted.length) {
          const temp = sorted[idx]!;
          sorted[idx] = sorted[swapIdx]!;
          sorted[swapIdx] = temp;
          sorted.forEach((p, i) => {
            p.priority = i + 1;
          });
          d.providerMesh = sorted;
          audit(
            resolveActor(c.req.raw, body.actor),
            'PROVIDER_PRIORITY_UPDATE',
            sorted[swapIdx]!.displayName,
            `Updated failover priority to #${swapIdx + 1}`,
            c.req.raw
          );
        }
        return c.json({ success: true, providers: d.providerMesh });
      }

      // PATCH /api/admin/providers/:id — field updates + optional rotation।
      if (path.startsWith('/api/admin/providers/') && method === 'PATCH') {
        const id = String(c.req.param('id') ?? '');
        const target = d.providerMesh.find((p) => p.id === id);
        if (!target) {
          return c.json({ error: 'Provider key not found.' }, 404);
        }

        const raw = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
        const body: Record<string, unknown> = raw || {};
        const {
          provider,
          displayName,
          rawKey,
          rateLimitTpm,
          priority,
          infisicalPath,
          infisicalEnv,
          status,
          region,
        } = body;

        if (typeof provider === 'string' && provider.trim()) target.provider = provider.trim();
        if (typeof displayName === 'string' && displayName.trim())
          target.displayName = displayName.trim();
        if (typeof rateLimitTpm === 'string' && rateLimitTpm.trim())
          target.rateLimitTpm = rateLimitTpm.trim();
        if (typeof infisicalPath === 'string' && infisicalPath.trim())
          target.infisicalPath = infisicalPath.trim();
        if (infisicalEnv === 'prod' || infisicalEnv === 'staging' || infisicalEnv === 'dev') {
          target.infisicalEnv = infisicalEnv;
        }
        if (
          status === 'healthy' ||
          status === 'degraded' ||
          status === 'unhealthy' ||
          status === 'untested'
        ) {
          target.status = status as ProviderMeshItem['status'];
        }
        if (typeof region === 'string' && region.trim()) target.region = region.trim();
        if (typeof rawKey === 'string' && rawKey.trim().length >= 6) {
          target.maskedKey = d.maskServerSecret(rawKey.trim());
          target.vaultVersion = (target.vaultVersion || 1) + 1;
          target.lastChecked = 'Secret rotated & synced';
        }
        if (typeof priority === 'number' && Number.isFinite(priority) && priority > 0) {
          target.priority = priority;
          d.providerMesh.sort((a, b) => a.priority - b.priority);
          d.providerMesh.forEach((p, i) => {
            p.priority = i + 1;
          });
        }

        audit(
          resolveActor(c.req.raw, body.actor),
          'PROVIDER_KEY_UPDATED',
          target.displayName,
          `Updated provider config / Infisical path ${target.infisicalPath} (v${target.vaultVersion})`,
          c.req.raw
        );

        return c.json({ success: true, provider: target, providers: d.providerMesh });
      }

      // DELETE /api/admin/providers/:id — chain থেকে সরান (reassignment)।
      if (path.startsWith('/api/admin/providers/') && method === 'DELETE') {
        const id = String(c.req.param('id') ?? '');
        const target = d.providerMesh.find((p) => p.id === id);
        if (!target) {
          return c.json({ error: 'Provider key not found.' }, 404);
        }

        d.providerMesh = d.providerMesh.filter((p) => p.id !== id);
        d.providerMesh.forEach((p, i) => {
          p.priority = i + 1;
        });

        audit(
          resolveActor(c.req.raw),
          'PROVIDER_KEY_REMOVED',
          target.displayName,
          `Removed provider key from failover chain and Infisical path ${target.infisicalPath}`,
          c.req.raw
        );

        return c.json({ success: true, providers: d.providerMesh });
      }

      // GET /api/admin/infisical/vault-keys — latency summary।
      if (path === '/api/admin/infisical/vault-keys' && method === 'GET') {
        const vaultKeys = d.buildInfisicalVaultKeys();
        const hasInfisicalLive = isInfisicalLive();
        const avgVaultLatencyMs = vaultKeys.length
          ? Math.round(
              (vaultKeys as Array<{ avgLatencyMs: number }>).reduce(
                (acc, k) => acc + k.avgLatencyMs,
                0
              ) / vaultKeys.length
            )
          : 0;

        return c.json({
          vaultEngine: 'Infisical Secrets Vault',
          mode: hasInfisicalLive ? 'infisical-live-api' : 'local-env',
          totalKeys: vaultKeys.length,
          healthyCount: (vaultKeys as Array<{ status: string }>).filter(
            (k) => k.status === 'healthy'
          ).length,
          avgVaultLatencyMs,
          lastSyncedAt: new Date().toISOString(),
          keys: vaultKeys,
          vaultSummary: {
            connected: hasInfisicalLive,
            detail: hasInfisicalLive
              ? `Connected to Infisical project (${vaultKeys.length} tracked secrets)`
              : 'INFISICAL_TOKEN / INFISICAL_PROJECT_ID not configured — reading server environment keys only.',
          },
        });
      }

      // POST /api/admin/infisical/sync — timestamps + audit (reassignment)।
      if (path === '/api/admin/infisical/sync' && method === 'POST') {
        const raw = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
        const body: Record<string, unknown> = raw || {};
        const nowIso = new Date().toISOString();
        d.infisicalExtraVaultKeys = d.infisicalExtraVaultKeys.map((k) => ({
          ...k,
          lastSyncedAt: nowIso,
        }));
        const vaultKeys = d.buildInfisicalVaultKeys();
        audit(
          resolveActor(c.req.raw, body.actor),
          'INFISICAL_VAULT_SYNC',
          'Infisical Secrets Manager',
          `Synchronized ${vaultKeys.length} API key secrets across prod/staging/dev`,
          c.req.raw
        );
        return c.json({
          success: true,
          syncedAt: nowIso,
          keys: vaultKeys,
          message: `Synced ${vaultKeys.length} API keys from Infisical Vault.`,
        });
      }

      // POST /api/admin/llm-keys/test — Key Tester sub-tab: নির্বাচিত provider-এর
      // সার্ভার-side key দিয়ে সত্যিকার chat message পাঠিয়ে যাচাই। Key কখনো
      // response-এ যায় না; "not configured" অবস্থায় সৎ no_key উত্তর।
      if (path === '/api/admin/llm-keys/test' && method === 'POST') {
        const raw = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
        const body: Record<string, unknown> = raw || {};
        const wantId = String(body.providerId ?? '').trim();
        const wantProvider = String(body.provider ?? '').trim();
        const target =
          (wantId
            ? d.providerMesh.find((p) => p.id === wantId)
            : wantProvider
              ? d.providerMesh.find((p) => p.provider === wantProvider)
              : d.providerMesh[0]) ?? null;
        if (!target) {
          return c.json({ success: false, error: 'Provider not found.' }, 404);
        }

        const envKeyName = d.PROVIDER_KEY_ENV[target.provider];
        const activeKey = envKeyName ? env()[envKeyName]?.trim() || '' : '';
        const model = String(body.model ?? '').trim() || undefined;
        const message = String(body.message ?? '').trim() || undefined;

        if (!activeKey) {
          const noKeyMsg = envKeyName
            ? `${envKeyName} not configured on the server — set it (or sync Infisical) before testing.`
            : `No server env mapping for provider "${target.provider}".`;
          audit(
            resolveActor(c.req.raw, body.actor),
            'LLM_KEY_TEST',
            target.displayName,
            `no_key: ${noKeyMsg}`,
            c.req.raw
          );
          return c.json({
            success: false,
            status: 'no_key',
            provider: target.provider,
            displayName: target.displayName,
            envVar: envKeyName || null,
            message: noKeyMsg,
          });
        }

        const result = await d.testLlmCompletion(target.provider, activeKey, { model, message });
        audit(
          resolveActor(c.req.raw, body.actor),
          'LLM_KEY_TEST',
          target.displayName,
          result.ok
            ? `ok: ${result.model} replied in ${result.latencyMs}ms`
            : `failed (${result.code}): ${result.error ?? 'unknown error'}`,
          c.req.raw
        );
        return c.json({
          success: result.ok,
          status: result.code,
          provider: target.provider,
          displayName: target.displayName,
          model: result.model,
          latencyMs: result.latencyMs,
          text: result.text ?? null,
          error: result.error ?? null,
        });
      }

      return c.json({ success: false, error: 'Not found.' }, 404);
    },
  });

  app.on('GET', '/api/admin/providers', handle);
  app.on('POST', '/api/admin/providers', handle);
  app.on('PATCH', '/api/admin/providers/:id', handle);
  app.on('DELETE', '/api/admin/providers/:id', handle);
  app.on('POST', '/api/admin/providers/probe', handle);
  app.on('POST', '/api/admin/providers/probe-all', handle);
  app.on('POST', '/api/admin/providers/priority', handle);
  app.on('GET', '/api/admin/infisical/vault-keys', handle);
  app.on('POST', '/api/admin/infisical/sync', handle);
  app.on('POST', '/api/admin/llm-keys/test', handle);
  return app;
}
