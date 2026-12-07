/**
 * Admin System — live Supabase schema parity + live LLM gateway routes
 * (Hono port, W9 #582)।
 *
 * পুরনো Express `routes/admin/system.ts`-এর হুবহু twin (৫ endpoint):
 * GET/POST `schema-parity` (দুই path — `/api/admin/*` ৬০০/মিনিট, পুরনো
 * Express-registered `/api/schema-parity` ৬০/মিনিট অক্ষত), GET
 * `llm-gateway` (live traffic + `mcp_model_registry`), failover toggle,
 * price update (null/''/boolean/negative → 400)। dbGovernance registration
 * এখান থেকে সরানো হয়েছে — সেটা W10 পর্যন্ত server.ts-এ Express-এ
 * (`registerAdminDbGovernanceRoutes`)। Node/Edge contract: Node-only (Edge
 * `/api/admin/*` relay-first)। Supabase creds, traffic collector ও audit
 * সব injected — holder `server/adminSystemNodeDeps.ts`।
 */
import { Hono } from 'hono';
import type { ApiContext } from '../app';
import { createAdminDispatchHandler } from './honoRouteKit';

const AREA_RATE = { windowMs: 60_000, max: 600 } as const;

interface SchemaParityEntry {
  id: string;
  tableName: string;
  localColumns: number;
  stagingColumns: number;
  prodColumns: number;
  driftDetected: boolean;
  driftSummary?: string;
  rlsEnabled: boolean;
  lastMigrated: string;
}

interface LlmGatewayRoute {
  id: string;
  modelId: string;
  displayName: string;
  primaryProvider: string;
  fallbackProvider: string;
  currentLatencyMs: number;
  errorRatePercent: number;
  requestsPerMin: number;
  costPer1MIn: number;
  costPer1MOut: number;
  customerPricePer1M: number;
  autoFailoverActive: boolean;
}

export interface AdminSystemDeps {
  rateLimit?: { windowMs: number; max: number; scope?: string };
  authenticate?: (c: ApiContext) => Promise<globalThis.Response | null>;
  resolveAuditActor?: (request?: Request, explicitActor?: unknown) => string;
  recordAudit?: (
    actor: string,
    action: string,
    resource: string,
    details: string,
    request?: Request
  ) => unknown;
  /** injected — পুরনো route সরাসরি supabaseRest/mcpHealthCollector import করত। */
  isSupabaseAdminConfigured: () => boolean;
  resolveSupabaseAdminCredentials: () => { url: string; key: string } | null;
  supabaseRestRequest: (pathAndQuery: string, method: string) => Promise<unknown>;
  getRealGatewayTrafficSummary: () => {
    rpm: number;
    avgLatencyMs: number;
    errorRatePercent: number;
    totalRequests: number;
    history: unknown[];
  };
}

/** পুরনো L366 Express guard: `/api/schema-parity` = ৬০/মিনিট (admin পাথ ৬০০)। */
const PARITY_RATE = { windowMs: 60_000, max: 60, scope: 'area' };

// Verified canonical `public` table column counts in `supremeai-sg-prod` (`xtvkltzmberxekoamala`)
const CANONICAL_SUPABASE_TABLES: ReadonlyArray<{
  id: string;
  tableName: string;
  expectedColumns: number;
}> = [
  { id: 'tbl_users', tableName: 'users', expectedColumns: 18 },
  { id: 'tbl_customers', tableName: 'customers', expectedColumns: 16 },
  { id: 'tbl_conversations', tableName: 'conversations', expectedColumns: 7 },
  { id: 'tbl_messages', tableName: 'messages', expectedColumns: 6 },
  { id: 'tbl_api_keys', tableName: 'api_keys', expectedColumns: 14 },
  { id: 'tbl_audit_logs', tableName: 'audit_logs', expectedColumns: 21 },
  { id: 'tbl_admin_incidents', tableName: 'admin_incidents', expectedColumns: 18 },
  { id: 'tbl_credit_packages', tableName: 'credit_packages', expectedColumns: 13 },
  { id: 'tbl_feature_flags', tableName: 'feature_flags', expectedColumns: 5 },
  { id: 'tbl_mcp_model_registry', tableName: 'mcp_model_registry', expectedColumns: 13 },
  { id: 'tbl_mcp_tenants', tableName: 'mcp_tenants', expectedColumns: 13 },
  { id: 'tbl_outbox_events', tableName: 'outbox_events', expectedColumns: 6 },
];

const LLM_GATEWAY_ROUTES: LlmGatewayRoute[] = [
  {
    id: 'route_core_primary',
    modelId: 'supreme-core',
    displayName: 'SupremeAI Core (Primary Engine)',
    primaryProvider: 'SupremeAI Mesh (Primary)',
    fallbackProvider: 'SupremeAI Edge Cluster (Global)',
    currentLatencyMs: 0,
    errorRatePercent: 0,
    requestsPerMin: 0,
    costPer1MIn: 0.1,
    costPer1MOut: 0.4,
    customerPricePer1M: 0.75,
    autoFailoverActive: true,
  },
  {
    id: 'route_spark_fast',
    modelId: 'supreme-spark',
    displayName: 'SupremeAI Spark (High-Speed Fallback)',
    primaryProvider: 'SupremeAI Edge Cluster (Global)',
    fallbackProvider: 'SupremeAI Mesh (Backup)',
    currentLatencyMs: 0,
    errorRatePercent: 0,
    requestsPerMin: 0,
    costPer1MIn: 0.05,
    costPer1MOut: 0.15,
    customerPricePer1M: 0.35,
    autoFailoverActive: true,
  },
  {
    id: 'route_reason_deep',
    modelId: 'supreme-reason',
    displayName: 'SupremeAI Reason (Deep Reasoning Compute)',
    primaryProvider: 'SupremeAI Reasoning Cluster (Primary)',
    fallbackProvider: 'SupremeAI Mesh (Tier 1)',
    currentLatencyMs: 0,
    errorRatePercent: 0,
    requestsPerMin: 0,
    costPer1MIn: 1.25,
    costPer1MOut: 5.0,
    customerPricePer1M: 8.5,
    autoFailoverActive: true,
  },
  {
    id: 'route_deep_agent',
    modelId: 'supreme-deep',
    displayName: 'SupremeAI Deep (Complex Code Synthesis)',
    primaryProvider: 'SupremeAI Swarm Engine (Primary)',
    fallbackProvider: 'SupremeAI Mesh (Backup Pool)',
    currentLatencyMs: 0,
    errorRatePercent: 0,
    requestsPerMin: 0,
    costPer1MIn: 2.0,
    costPer1MOut: 8.0,
    customerPricePer1M: 12.0,
    autoFailoverActive: false,
  },
];

export function createAdminSystemRoutes(getDeps: AdminSystemDeps | (() => AdminSystemDeps)): Hono {
  // পুরনো Express register-closure-এর state — এখানে per-app (ফ্যাক্টরি-স্কোপ)।
  let schemaParityTables: SchemaParityEntry[] = CANONICAL_SUPABASE_TABLES.map((t) => ({
    id: t.id,
    tableName: t.tableName,
    localColumns: t.expectedColumns,
    stagingColumns: t.expectedColumns,
    prodColumns: 0,
    driftDetected: false,
    rlsEnabled: true,
    lastMigrated: 'Unverified (pending live Supabase check)',
  }));
  const llmGatewayRoutes: LlmGatewayRoute[] = LLM_GATEWAY_ROUTES.map((r) => ({ ...r }));

  const fetchSupabaseLiveSchema = async (
    d: AdminSystemDeps
  ): Promise<Record<string, number> | null> => {
    const creds = d.resolveSupabaseAdminCredentials();
    if (!creds) return null;
    const { url, key } = creds;
    try {
      const res = await fetch(`${url}/rest/v1/`, {
        headers: {
          apikey: key,
          Authorization: `Bearer ${key}`,
          Accept: 'application/openapi+json, application/json',
        },
        signal: AbortSignal.timeout(6500),
      });
      if (!res.ok) return null;
      const spec: unknown = await res.json();
      const tables: Record<string, number> = {};
      const defs =
        (spec as { definitions?: Record<string, unknown> })?.definitions ||
        (spec as { components?: { schemas?: Record<string, unknown> } })?.components?.schemas ||
        {};
      for (const [name, schema] of Object.entries(defs)) {
        const props = (schema as { properties?: Record<string, unknown> })?.properties;
        if (props && typeof props === 'object') {
          tables[name] = Object.keys(props).length;
        }
      }
      return tables;
    } catch {
      return null;
    }
  };

  const evaluateLiveParity = (liveSchema: Record<string, number>): SchemaParityEntry[] =>
    schemaParityTables.map((t) => {
      const exists = t.tableName in liveSchema || t.tableName.toLowerCase() in liveSchema;
      const prodCount = liveSchema[t.tableName] ?? liveSchema[t.tableName.toLowerCase()] ?? 0;
      const drift = !exists || prodCount !== t.localColumns;
      const summary = !exists
        ? `Table "${t.tableName}" not found in Supabase schema.`
        : prodCount !== t.localColumns
          ? `Column count mismatch: Supabase has ${prodCount}, expected ${t.localColumns}.`
          : undefined;
      return {
        ...t,
        prodColumns: prodCount,
        stagingColumns: t.localColumns,
        driftDetected: drift,
        driftSummary: summary,
        lastMigrated: exists ? 'Verified live (Supabase PostgREST)' : 'Missing in production',
      };
    });

  const handler = createAdminDispatchHandler<AdminSystemDeps>({
    deps: getDeps,
    defaultRateLimit: AREA_RATE,
    // `/api/schema-parity*` পুরনো L366 guard ৬০/মিনিট পেত (L164 Hono mount তাকে
    // আর ছুঁয় না) — বাকি সব admin পাথ ৬০০ (L358 সমতুল্য)।
    rateLimitFor: (c) => (c.req.path.startsWith('/api/schema-parity') ? PARITY_RATE : AREA_RATE),
    run: async (c, d, { resolveActor, audit, path, method }) => {
      // --- GET schema-parity (দুই path) ---
      if (
        method === 'GET' &&
        (path === '/api/admin/schema-parity' || path === '/api/schema-parity')
      ) {
        if (!d.isSupabaseAdminConfigured()) {
          const tables = schemaParityTables.map((t) => ({
            ...t,
            prodColumns: 0,
            stagingColumns: t.localColumns,
            driftDetected: false,
            driftSummary: undefined,
            lastMigrated: 'Not verified (Supabase not configured)',
          }));
          return globalThis.Response.json({
            tables,
            configured: false,
            provenance: 'unconfigured',
            message: 'Supabase is not configured on this server; schema parity is unverified.',
          });
        }

        const liveSchema = await fetchSupabaseLiveSchema(d);
        if (liveSchema) {
          const tables = evaluateLiveParity(liveSchema);
          schemaParityTables = tables;
          return globalThis.Response.json({
            tables,
            totalLiveTables: Object.keys(liveSchema).length,
            configured: true,
            provenance: 'live-supabase',
          });
        }

        return globalThis.Response.json(
          {
            tables: [],
            configured: true,
            provenance: 'error',
            error: 'Supabase PostgREST schema introspection failed.',
          },
          { status: 502 }
        );
      }

      // --- POST schema-parity/sync (দুই path) ---
      if (
        method === 'POST' &&
        (path === '/api/admin/schema-parity/sync' || path === '/api/schema-parity/sync')
      ) {
        const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
        if (!d.isSupabaseAdminConfigured()) {
          audit(
            resolveActor(c.req.raw, body?.actor),
            'SCHEMA_PARITY_SYNC',
            'Supabase Schema Parity',
            'Blocked: Supabase not configured, no DDL executed'
          );
          return globalThis.Response.json(
            {
              success: false,
              syncedCount: 0,
              tables: schemaParityTables,
              message: 'Supabase is not configured; no schema sync was executed.',
            },
            { status: 400 }
          );
        }

        const liveSchema = await fetchSupabaseLiveSchema(d);
        if (!liveSchema) {
          audit(
            resolveActor(c.req.raw, body?.actor),
            'SCHEMA_PARITY_SYNC',
            'Supabase Schema Parity',
            'Introspection failed; no changes made'
          );
          return globalThis.Response.json(
            {
              success: false,
              syncedCount: 0,
              tables: [],
              configured: true,
              message: 'Supabase schema introspection failed; no changes were made.',
            },
            { status: 502 }
          );
        }

        const tables = evaluateLiveParity(liveSchema);
        const driftedCount = tables.filter((t) => t.driftDetected).length;
        schemaParityTables = tables;

        audit(
          resolveActor(c.req.raw, body?.actor),
          'SCHEMA_PARITY_SYNC',
          'Supabase Schema Parity',
          `Re-verified live schema: ${driftedCount} table(s) drifted (no auto-DDL)`
        );

        return globalThis.Response.json({
          success: true,
          syncedCount: tables.length - driftedCount,
          driftedCount,
          tables,
          configured: true,
          message:
            driftedCount === 0
              ? 'Live schema verified: all canonical tables match production.'
              : `Live schema verified: ${driftedCount} table(s) drifted. Apply SQL migrations via Supabase CLI.`,
        });
      }

      // --- GET llm-gateway (live traffic + live `mcp_model_registry`) ---
      if (method === 'GET' && path === '/api/admin/llm-gateway') {
        const traffic = d.getRealGatewayTrafficSummary();
        let registryRows: Array<Record<string, unknown>> = [];
        if (d.isSupabaseAdminConfigured()) {
          const rows = await d
            .supabaseRestRequest(
              'mcp_model_registry?select=id,model_key,display_name,provider,role,enabled,endpoint_url&order=created_at.asc&limit=50',
              'GET'
            )
            .catch(() => null);
          if (Array.isArray(rows)) {
            registryRows = rows as Array<Record<string, unknown>>;
          }
        }

        const dynamicRegistryRoutes = registryRows
          .filter((m) => !llmGatewayRoutes.some((r) => r.modelId === String(m.model_key || '')))
          .map((m) => ({
            id: `reg_${String(m.id || m.model_key)}`,
            modelId: String(m.model_key || m.id),
            displayName: String(m.display_name || m.model_key || 'Registered Model'),
            primaryProvider: String(m.provider || 'MCP Model Registry'),
            fallbackProvider: String(m.role || 'SupremeAI Mesh'),
            currentLatencyMs: traffic.totalRequests > 0 ? traffic.avgLatencyMs : 0,
            errorRatePercent: traffic.totalRequests > 0 ? traffic.errorRatePercent : 0,
            requestsPerMin: 0,
            costPer1MIn: 0,
            costPer1MOut: 0,
            customerPricePer1M: 0,
            autoFailoverActive: Boolean(m.enabled !== false),
          }));

        const allRoutes = [...llmGatewayRoutes, ...dynamicRegistryRoutes];
        const perRouteRpm =
          traffic.rpm > 0 && allRoutes.length > 0 ? Math.round(traffic.rpm / allRoutes.length) : 0;

        const routes = allRoutes.map((r) => ({
          ...r,
          currentLatencyMs: traffic.totalRequests > 0 ? traffic.avgLatencyMs : r.currentLatencyMs,
          requestsPerMin: Math.max(0, perRouteRpm),
          errorRatePercent:
            traffic.totalRequests > 0 ? traffic.errorRatePercent : r.errorRatePercent,
        }));

        return globalThis.Response.json({
          routes,
          gatewayStatus: traffic.errorRatePercent >= 25 ? 'degraded' : 'healthy',
          traffic,
          provenance:
            registryRows.length > 0
              ? 'live-supabase'
              : traffic.totalRequests > 0
                ? 'live-measured'
                : 'unmeasured',
        });
      }

      // --- POST llm-gateway/:id/failover ---
      const failoverMatch = path.match(/^\/api\/admin\/llm-gateway\/([^/]+)\/failover$/);
      if (method === 'POST' && failoverMatch) {
        const route = llmGatewayRoutes.find((r) => r.id === failoverMatch[1]);
        if (!route) {
          return globalThis.Response.json({ error: 'Gateway route not found' }, { status: 404 });
        }
        route.autoFailoverActive = !route.autoFailoverActive;
        const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
        audit(
          resolveActor(c.req.raw, body?.actor),
          'GATEWAY_FAILOVER_TOGGLE',
          route.modelId,
          `autoFailoverActive=${route.autoFailoverActive}`
        );
        return globalThis.Response.json({
          success: true,
          route,
          routes: llmGatewayRoutes,
        });
      }

      // --- PATCH llm-gateway/:id/price ---
      const priceMatch = path.match(/^\/api\/admin\/llm-gateway\/([^/]+)\/price$/);
      if (method === 'PATCH' && priceMatch) {
        const route = llmGatewayRoutes.find((r) => r.id === priceMatch[1]);
        if (!route) {
          return globalThis.Response.json({ error: 'Gateway route not found' }, { status: 404 });
        }
        const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
        const rawPrice = body?.customerPricePer1M;
        const isMissingOrBool =
          rawPrice === null ||
          rawPrice === undefined ||
          typeof rawPrice === 'boolean' ||
          (typeof rawPrice === 'string' && !rawPrice.trim());
        const newPrice = isMissingOrBool ? Number.NaN : Number(rawPrice);
        if (!Number.isFinite(newPrice) || newPrice < 0) {
          return globalThis.Response.json(
            { error: 'Valid non-negative customerPricePer1M required' },
            { status: 400 }
          );
        }
        route.customerPricePer1M = newPrice;
        audit(
          resolveActor(c.req.raw, body?.actor),
          'GATEWAY_PRICE_UPDATE',
          route.modelId,
          `Updated customer price to $${newPrice}/1M`
        );
        return globalThis.Response.json({ success: true, route, routes: llmGatewayRoutes });
      }

      return globalThis.Response.json({ success: false, error: 'Not found.' }, { status: 404 });
    },
  });

  const app = new Hono();
  app.on('GET', ['/api/admin/schema-parity', '/api/schema-parity'], handler);
  app.on('POST', ['/api/admin/schema-parity/sync', '/api/schema-parity/sync'], handler);
  app.on('GET', '/api/admin/llm-gateway', handler);
  app.on('POST', '/api/admin/llm-gateway/:id/failover', handler);
  app.on('PATCH', '/api/admin/llm-gateway/:id/price', handler);
  return app;
}
