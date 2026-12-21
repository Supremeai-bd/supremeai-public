/**
 * Node wiring for the W8 admin providers + Infisical vault Hono route
 * (#582)।
 *
 * L358-এর Express area-guard Hono path দেখে না → in-route
 * `authenticate` (৬০০/মিনিট area) এখান থেকেই। `providerMesh`/
 * `infisicalExtraVaultKeys` reassignment-এর জন্য `Object.defineProperty`
 * getter/setter passthrough; GoogleGenAI SDK probe ও env-reader এখানে
 * (route runtime-neutral)। shim-গুলো এক সোর্স —
 * `adminPlatformNodeDeps.buildAdminShims`। install startServer-এ।
 */
import { GoogleGenAI } from '@google/genai';
import type { AdminProvidersDeps } from '../api/routes/adminProviders';
import { AuditCtx, buildAdminShims } from './adminPlatformNodeDeps';
import { adaptExpressGuard } from './workspaceNodeDeps';

/** startServer install করার আগে খালি — প্রতি request-ে পড়া হয় বলে দেরীতেও কাজ করে। */
export const nodeAdminProvidersDeps = {} as AdminProvidersDeps;

export function installAdminProvidersNodeDeps(
  ctx: {
    guard: Parameters<typeof adaptExpressGuard>[0];
    providerMesh: AdminProvidersDeps['providerMesh'];
    infisicalExtraVaultKeys: AdminProvidersDeps['infisicalExtraVaultKeys'];
    PROVIDER_KEY_ENV: AdminProvidersDeps['PROVIDER_KEY_ENV'];
    PROVIDER_DISPLAY_NAMES: AdminProvidersDeps['PROVIDER_DISPLAY_NAMES'];
    maskServerSecret: AdminProvidersDeps['maskServerSecret'];
    probeProviderUpstream: AdminProvidersDeps['probeProviderUpstream'];
    testLlmCompletion: AdminProvidersDeps['testLlmCompletion'];
    buildInfisicalVaultKeys: AdminProvidersDeps['buildInfisicalVaultKeys'];
  } & AuditCtx
): void {
  const guard = adaptExpressGuard(ctx.guard);
  // reassignment semantics — server.ts-এর `let` bindings setter-এ লেখা যায়।
  Object.defineProperty(nodeAdminProvidersDeps, 'providerMesh', {
    get: () => ctx.providerMesh,
    set: (value: AdminProvidersDeps['providerMesh']) => {
      ctx.providerMesh = value;
    },
    enumerable: true,
    configurable: true,
  });
  Object.defineProperty(nodeAdminProvidersDeps, 'infisicalExtraVaultKeys', {
    get: () => ctx.infisicalExtraVaultKeys,
    set: (value: AdminProvidersDeps['infisicalExtraVaultKeys']) => {
      ctx.infisicalExtraVaultKeys = value;
    },
    enumerable: true,
    configurable: true,
  });
  Object.assign(nodeAdminProvidersDeps, buildAdminShims(guard, ctx), {
    PROVIDER_KEY_ENV: ctx.PROVIDER_KEY_ENV,
    PROVIDER_DISPLAY_NAMES: ctx.PROVIDER_DISPLAY_NAMES,
    maskServerSecret: ctx.maskServerSecret,
    probeProviderUpstream: ctx.probeProviderUpstream,
    testLlmCompletion: ctx.testLlmCompletion,
    buildInfisicalVaultKeys: ctx.buildInfisicalVaultKeys,
    googleAiProbe: async (
      apiKey: string
    ): Promise<{ status: 'healthy' | 'degraded'; latencyMs: number; message: string }> => {
      const startedAt = Date.now();
      try {
        const clientAi = new GoogleGenAI({
          apiKey,
          httpOptions: { apiVersion: 'v1beta', headers: { 'User-Agent': 'aistudio-build' } },
        });
        await clientAi.models.generateContent({
          model: 'gemini-2.5-pro',
          contents: 'OK',
          config: { thinkingConfig: { thinkingBudget: 128 } },
        });
        return {
          status: 'healthy',
          latencyMs: Math.max(1, Date.now() - startedAt),
          message: 'Live Gemini gateway handshake succeeded.',
        };
      } catch (err: unknown) {
        return {
          status: 'degraded',
          latencyMs: Math.max(1, Date.now() - startedAt),
          message: err instanceof Error ? err.message : 'Upstream intelligence probe failed.',
        };
      }
    },
  });
}
