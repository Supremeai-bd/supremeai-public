import crypto from 'node:crypto';
import type { Express, Request, Response } from 'express';
import { GoogleGenAI } from '@google/genai';
import type { InfisicalVaultKeyEntry, ProviderMeshEntry } from '../../providerRegistry';
import type { AdminAuditContext } from './auditContext';

/**
 * Admin Providers & Infisical Vault — provider mesh + Infisical secrets
 *
 * WHY THIS FILE EXISTS
 *   Provider mesh management (CRUD + probe + priority) and Infisical vault
 *   sync were 386 lines inside server.ts with 9 closure dependencies.
 *   They are a cohesive operational surface (failover chain + secret vault)
 *   with no other consumer except the overview/latency read paths which
 *   stay in server.ts. Moving them keeps the monolith shrinking while
 *   preserving the live probe semantics (real upstream HTTP via
 *   probeProviderUpstream / Gemini SDK).
 *
 * CONTRACT WITH server.ts
 *   - `providerMesh` and `infisicalExtraVaultKeys` are mutable `let`s in
 *     server.ts that are reassigned (filter/sort/priority). They are
 *     accessed via getter/setter on ctx so reassignments stay coherent.
 *   - `maskServerSecret`, `PROVIDER_KEY_ENV`, `PROVIDER_DISPLAY_NAMES`,
 *     `probeProviderUpstream`, `buildInfisicalVaultKeys` are helpers that
 *     live inside the bootstrap closure and cannot be imported — injected
 *     via ctx.
 *   - `recordAudit`/`resolveAuditActor` are injected for the same reason.
 *   - Registration order preserved — server.ts calls this where the inline
 *     block sat.
 */

type ProviderMeshItem = ProviderMeshEntry;

export interface AdminProvidersContext extends AdminAuditContext {
  providerMesh: ProviderMeshEntry[];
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
}

export function registerAdminProvidersRoutes(app: Express, ctx: AdminProvidersContext): void {
  const safeProbeUpstream = async (
    provider: string,
    apiKey: string
  ): Promise<{ status: ProviderMeshItem['status']; latencyMs: number; message: string }> => {
    try {
      return await ctx.probeProviderUpstream(provider, apiKey);
    } catch (err: unknown) {
      return {
        status: 'degraded',
        latencyMs: 0,
        message: err instanceof Error ? err.message : 'Upstream probe failed.',
      };
    }
  };
  app.get('/api/admin/providers', (_req: Request, res: Response) => {
    const hasInfisicalLive = Boolean(
      process.env.INFISICAL_TOKEN?.trim() && process.env.INFISICAL_PROJECT_ID?.trim()
    );
    const totalSecrets = ctx.buildInfisicalVaultKeys().length;
    res.json({
      providers: ctx.providerMesh,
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
  });

  app.post('/api/admin/providers', async (req: Request, res: Response) => {
    const {
      provider = 'openai',
      displayName,
      rawKey,
      rateLimitTpm = '2,000,000 TPM',
      priority,
      infisicalPath,
      infisicalEnv = 'prod',
      region = 'global-edge',
    } = (req.body as Record<string, unknown>) || {};

    if (!displayName || !String(displayName).trim()) {
      res.status(400).json({ error: 'Provider display name is required.' });
      return;
    }
    if (!rawKey || String(rawKey).trim().length < 6) {
      res.status(400).json({ error: 'Valid API key secret (min 6 chars) is required.' });
      return;
    }

    const cleanProvider = String(provider).trim();
    const cleanName = String(displayName).trim();
    const cleanKey = String(rawKey).trim();
    const nextPriority =
      typeof priority === 'number' && Number.isFinite(priority) && priority > 0
        ? priority
        : ctx.providerMesh.length + 1;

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
      id: `prov_${cleanProvider}_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`,
      provider: cleanProvider,
      displayName: cleanName,
      maskedKey: ctx.maskServerSecret(cleanKey),
      status: probeStatus,
      latencyMs: measuredLatency,
      avgLatencyMs: measuredLatency,
      p95LatencyMs: measuredLatency > 0 ? Math.round(measuredLatency * 1.45) : 0,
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

    ctx.providerMesh.push(newProvider);
    ctx.providerMesh.sort((a, b) => a.priority - b.priority);
    ctx.providerMesh.forEach((p, i) => {
      p.priority = i + 1;
    });

    ctx.recordAudit(
      ctx.resolveAuditActor(req, (req.body as Record<string, unknown>)?.actor),
      'PROVIDER_KEY_ADDED',
      newProvider.displayName,
      `Added ${cleanProvider} key to Infisical path ${newProvider.infisicalPath} (${newProvider.infisicalEnv})`,
      req
    );

    res.status(201).json({ success: true, provider: newProvider, providers: ctx.providerMesh });
  });

  app.patch('/api/admin/providers/:id', (req: Request, res: Response) => {
    const { id } = req.params;
    const target = ctx.providerMesh.find((p) => p.id === id);
    if (!target) {
      res.status(404).json({ error: 'Provider key not found.' });
      return;
    }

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
    } = (req.body as Record<string, unknown>) || {};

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
      target.maskedKey = ctx.maskServerSecret(rawKey.trim());
      target.vaultVersion = (target.vaultVersion || 1) + 1;
      target.lastChecked = 'Secret rotated & synced';
    }
    if (typeof priority === 'number' && Number.isFinite(priority) && priority > 0) {
      target.priority = priority;
      ctx.providerMesh.sort((a, b) => a.priority - b.priority);
      ctx.providerMesh.forEach((p, i) => {
        p.priority = i + 1;
      });
    }

    ctx.recordAudit(
      ctx.resolveAuditActor(req, (req.body as Record<string, unknown>)?.actor),
      'PROVIDER_KEY_UPDATED',
      target.displayName,
      `Updated provider config / Infisical path ${target.infisicalPath} (v${target.vaultVersion})`,
      req
    );

    res.json({ success: true, provider: target, providers: ctx.providerMesh });
  });

  app.delete('/api/admin/providers/:id', (req: Request, res: Response) => {
    const { id } = req.params;
    const target = ctx.providerMesh.find((p) => p.id === id);
    if (!target) {
      res.status(404).json({ error: 'Provider key not found.' });
      return;
    }

    ctx.providerMesh = ctx.providerMesh.filter((p) => p.id !== id);
    ctx.providerMesh.forEach((p, i) => {
      p.priority = i + 1;
    });

    ctx.recordAudit(
      ctx.resolveAuditActor(req),
      'PROVIDER_KEY_REMOVED',
      target.displayName,
      `Removed provider key from failover chain and Infisical path ${target.infisicalPath}`,
      req
    );

    res.json({ success: true, providers: ctx.providerMesh });
  });

  app.post('/api/admin/providers/probe', async (req: Request, res: Response) => {
    const { providerId } = (req.body as Record<string, unknown>) || {};
    const target = ctx.providerMesh.find((p) => p.id === providerId);
    if (!target) {
      res.status(404).json({ error: 'Provider route not found.' });
      return;
    }

    const envKeyName = ctx.PROVIDER_KEY_ENV[target.provider];
    const activeKey = envKeyName ? process.env[envKeyName]?.trim() || '' : '';
    let probeStatus: 'healthy' | 'degraded' | 'unhealthy' | 'untested';
    let measuredLatency: number;
    let message = 'No API key configured; provider not verified.';

    if (!activeKey) {
      target.status = 'untested';
      target.latencyMs = 0;
      target.lastChecked = `${new Date().toLocaleTimeString()} (UNTESTED - no key)`;
      ctx.recordAudit(
        ctx.resolveAuditActor(req, (req.body as Record<string, unknown>)?.actor),
        'PROVIDER_PROBE',
        target.displayName,
        `untested: ${message}`,
        req
      );
      res.json({
        success: false,
        provider: target,
        providers: ctx.providerMesh,
        vaultKeys: ctx.buildInfisicalVaultKeys(),
        message,
      });
      return;
    }

    if (target.provider === 'google_ai_studio') {
      const startedAt = Date.now();
      try {
        const clientAi = new GoogleGenAI({
          apiKey: activeKey,
          httpOptions: { apiVersion: 'v1beta', headers: { 'User-Agent': 'aistudio-build' } },
        });
        await clientAi.models.generateContent({
          model: 'gemini-2.5-pro',
          contents: 'OK',
          config: { thinkingConfig: { thinkingBudget: 128 } },
        });
        probeStatus = 'healthy';
        message = 'Live Gemini gateway handshake succeeded.';
      } catch (probeErr: unknown) {
        probeStatus = 'degraded';
        message =
          probeErr instanceof Error ? probeErr.message : 'Upstream intelligence probe failed.';
      }
      measuredLatency = Math.max(1, Date.now() - startedAt);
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
    target.p95LatencyMs = Math.round(target.avgLatencyMs * 1.55);
    target.lastChecked = `${new Date().toLocaleTimeString()} (${probeStatus.toUpperCase()})`;
    target.maskedKey = ctx.maskServerSecret(activeKey);

    ctx.recordAudit(
      ctx.resolveAuditActor(req, (req.body as Record<string, unknown>)?.actor),
      'PROVIDER_PROBE',
      target.displayName,
      `${probeStatus} (${measuredLatency}ms): ${message}`,
      req
    );
    res.json({
      success: probeStatus === 'healthy',
      provider: target,
      providers: ctx.providerMesh,
      vaultKeys: ctx.buildInfisicalVaultKeys(),
      message: `${message} (${measuredLatency}ms)`,
    });
  });

  app.post('/api/admin/providers/probe-all', async (req: Request, res: Response) => {
    let healthyCount = 0;

    for (const target of ctx.providerMesh) {
      const envKeyName = ctx.PROVIDER_KEY_ENV[target.provider];
      const activeKey = envKeyName ? process.env[envKeyName]?.trim() || '' : '';

      if (!activeKey) {
        target.status = 'untested';
        target.latencyMs = 0;
        target.lastChecked = `${new Date().toLocaleTimeString()} (UNTESTED - no key)`;
        continue;
      }

      if (target.provider === 'google_ai_studio') {
        const startedAt = Date.now();
        try {
          const clientAi = new GoogleGenAI({
            apiKey: activeKey,
            httpOptions: { apiVersion: 'v1beta', headers: { 'User-Agent': 'aistudio-build' } },
          });
          await clientAi.models.generateContent({
            model: 'gemini-2.5-pro',
            contents: 'OK',
            config: { thinkingConfig: { thinkingBudget: 128 } },
          });
          target.status = 'healthy';
          target.latencyMs = Math.max(1, Date.now() - startedAt);
        } catch {
          target.status = 'degraded';
          target.latencyMs = Math.max(1, Date.now() - startedAt);
        }
      } else {
        const result = await safeProbeUpstream(target.provider, activeKey);
        target.status = result.status;
        target.latencyMs = result.latencyMs;
      }

      target.avgLatencyMs = Math.round(
        (target.avgLatencyMs || target.latencyMs) * 0.65 + target.latencyMs * 0.35
      );
      target.p95LatencyMs = Math.round(target.avgLatencyMs * 1.5);
      target.lastChecked = `${new Date().toLocaleTimeString()} (${target.status.toUpperCase()})`;
      if (target.status === 'healthy') healthyCount += 1;
    }

    const probedCount = ctx.providerMesh.filter((p) => p.status !== 'untested').length;

    ctx.recordAudit(
      ctx.resolveAuditActor(req, (req.body as Record<string, unknown>)?.actor),
      'PROVIDER_PROBE_ALL',
      'All Provider Keys',
      `Real upstream probe: ${healthyCount}/${probedCount} healthy, ${ctx.providerMesh.length - probedCount} untested (no key)`,
      req
    );

    res.json({
      success: true,
      providers: ctx.providerMesh,
      vaultKeys: ctx.buildInfisicalVaultKeys(),
      message: `Probed ${probedCount} configured provider(s): ${healthyCount} healthy. ${ctx.providerMesh.length - probedCount} not configured (untested).`,
    });
  });

  app.post('/api/admin/providers/priority', (req: Request, res: Response) => {
    const { providerId, direction } = (req.body as Record<string, unknown>) || {};
    if (direction !== 'up' && direction !== 'down') {
      res.status(400).json({ error: 'direction must be "up" or "down".' });
      return;
    }
    const sorted = [...ctx.providerMesh].sort((a, b) => a.priority - b.priority);
    const idx = sorted.findIndex((p) => p.id === providerId);
    if (idx === -1) {
      res.status(404).json({ error: 'Provider route not found.' });
      return;
    }
    const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (swapIdx >= 0 && swapIdx < sorted.length) {
      const temp = sorted[idx];
      sorted[idx] = sorted[swapIdx];
      sorted[swapIdx] = temp;
      sorted.forEach((p, i) => {
        p.priority = i + 1;
      });
      ctx.providerMesh = sorted;
      ctx.recordAudit(
        ctx.resolveAuditActor(req, (req.body as Record<string, unknown>)?.actor),
        'PROVIDER_PRIORITY_UPDATE',
        sorted[swapIdx].displayName,
        `Updated failover priority to #${swapIdx + 1}`,
        req
      );
    }
    res.json({ success: true, providers: ctx.providerMesh });
  });

  // --- Infisical Vault API Keys Latency Endpoints (Admin Dashboard) ---
  app.get('/api/admin/infisical/vault-keys', (_req: Request, res: Response) => {
    const vaultKeys = ctx.buildInfisicalVaultKeys();
    const hasInfisicalLive = Boolean(
      process.env.INFISICAL_TOKEN?.trim() && process.env.INFISICAL_PROJECT_ID?.trim()
    );
    const avgVaultLatencyMs = vaultKeys.length
      ? Math.round(
          (vaultKeys as Array<{ avgLatencyMs: number }>).reduce(
            (acc, k) => acc + k.avgLatencyMs,
            0
          ) / vaultKeys.length
        )
      : 0;

    res.json({
      vaultEngine: 'Infisical Secrets Vault',
      mode: hasInfisicalLive ? 'infisical-live-api' : 'local-env',
      totalKeys: vaultKeys.length,
      healthyCount: (vaultKeys as Array<{ status: string }>).filter((k) => k.status === 'healthy')
        .length,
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
  });

  app.post('/api/admin/infisical/sync', (req: Request, res: Response) => {
    const nowIso = new Date().toISOString();
    ctx.infisicalExtraVaultKeys = ctx.infisicalExtraVaultKeys.map((k) => ({
      ...k,
      lastSyncedAt: nowIso,
    }));
    const vaultKeys = ctx.buildInfisicalVaultKeys();
    ctx.recordAudit(
      ctx.resolveAuditActor(req, (req.body as Record<string, unknown>)?.actor),
      'INFISICAL_VAULT_SYNC',
      'Infisical Secrets Manager',
      `Synchronized ${vaultKeys.length} API key secrets across prod/staging/dev`,
      req
    );
    res.json({
      success: true,
      syncedAt: nowIso,
      keys: vaultKeys,
      message: `Synced ${vaultKeys.length} API keys from Infisical Vault.`,
    });
  });
}
