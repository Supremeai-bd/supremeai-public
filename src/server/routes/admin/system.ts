import type { Express, Request, Response } from 'express';
import { getRealGatewayTrafficSummary } from '../../mcpHealthCollector';
import {
  isSupabaseAdminConfigured,
  resolveSupabaseAdminCredentials,
  supabaseRestRequest,
} from '../../supabaseRest';
import { registerAdminIncidentRoutes } from './incidents';
import { registerAdminDbGovernanceRoutes } from './dbGovernance';
import type { AdminAuditContext } from './customers';

/**
 * Admin System — live Supabase schema parity + live LLM gateway routes + incidents + DB governance
 *
 * বাংলা মন্তব্য: আগের ভুয়া টেবিল (`chat_sessions`, `vector_embeddings`) ও ভুয়া ড্রিফ্ট (`permissions_jsonb`)
 * এবং হার্ডকোডেড LLM ল্যাটেন্সি (`24ms`, `14ms`, `140ms`, `110ms`) সম্পূর্ণ বাদ দিয়ে
 * লাইভ Supabase PostgREST OpenAPI, `mcp_model_registry` এবং প্রকৃত গেটওয়ে ট্রাফিক সংযুক্ত করা হয়েছে।
 */

export type AdminSystemContext = AdminAuditContext;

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

export function registerAdminSystemRoutes(app: Express, ctx: AdminSystemContext): void {
  registerAdminIncidentRoutes(app, ctx);
  registerAdminDbGovernanceRoutes(app, ctx);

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

  const llmGatewayRoutes = [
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

  const fetchSupabaseLiveSchema = async (): Promise<Record<string, number> | null> => {
    const creds = resolveSupabaseAdminCredentials();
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

  app.get(
    ['/api/admin/schema-parity', '/api/schema-parity'],
    async (_req: Request, res: Response) => {
      if (!isSupabaseAdminConfigured()) {
        const tables = schemaParityTables.map((t) => ({
          ...t,
          prodColumns: 0,
          stagingColumns: t.localColumns,
          driftDetected: false,
          driftSummary: undefined,
          lastMigrated: 'Not verified (Supabase not configured)',
        }));
        res.json({
          tables,
          configured: false,
          provenance: 'unconfigured',
          message: 'Supabase is not configured on this server; schema parity is unverified.',
        });
        return;
      }

      const liveSchema = await fetchSupabaseLiveSchema();
      if (liveSchema) {
        const tables = evaluateLiveParity(liveSchema);
        schemaParityTables = tables;
        res.json({
          tables,
          totalLiveTables: Object.keys(liveSchema).length,
          configured: true,
          provenance: 'live-supabase',
        });
        return;
      }

      res.status(502).json({
        tables: [],
        configured: true,
        provenance: 'error',
        error: 'Supabase PostgREST schema introspection failed.',
      });
    }
  );

  app.post(
    ['/api/admin/schema-parity/sync', '/api/schema-parity/sync'],
    async (req: Request, res: Response) => {
      if (!isSupabaseAdminConfigured()) {
        ctx.recordAudit(
          ctx.resolveAuditActor(req, (req.body as Record<string, unknown>)?.actor),
          'SCHEMA_PARITY_SYNC',
          'Supabase Schema Parity',
          'Blocked: Supabase not configured, no DDL executed',
          req
        );
        res.status(400).json({
          success: false,
          syncedCount: 0,
          tables: schemaParityTables,
          message: 'Supabase is not configured; no schema sync was executed.',
        });
        return;
      }

      const liveSchema = await fetchSupabaseLiveSchema();
      if (!liveSchema) {
        ctx.recordAudit(
          ctx.resolveAuditActor(req, (req.body as Record<string, unknown>)?.actor),
          'SCHEMA_PARITY_SYNC',
          'Supabase Schema Parity',
          'Introspection failed; no changes made',
          req
        );
        res.status(502).json({
          success: false,
          syncedCount: 0,
          tables: [],
          configured: true,
          message: 'Supabase schema introspection failed; no changes were made.',
        });
        return;
      }

      const tables = evaluateLiveParity(liveSchema);
      const driftedCount = tables.filter((t) => t.driftDetected).length;
      schemaParityTables = tables;

      ctx.recordAudit(
        ctx.resolveAuditActor(req, (req.body as Record<string, unknown>)?.actor),
        'SCHEMA_PARITY_SYNC',
        'Supabase Schema Parity',
        `Re-verified live schema: ${driftedCount} table(s) drifted (no auto-DDL)`,
        req
      );

      res.json({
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
  );

  // Admin LLM Gateway Routes Endpoints (live traffic + live `mcp_model_registry`)
  app.get('/api/admin/llm-gateway', async (_req: Request, res: Response) => {
    const traffic = getRealGatewayTrafficSummary();
    let registryRows: Array<Record<string, unknown>> = [];
    if (isSupabaseAdminConfigured()) {
      const rows = await supabaseRestRequest(
        'mcp_model_registry?select=id,model_key,display_name,provider,role,enabled,endpoint_url&order=created_at.asc&limit=50',
        'GET'
      ).catch(() => null);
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
      errorRatePercent: traffic.totalRequests > 0 ? traffic.errorRatePercent : r.errorRatePercent,
    }));

    res.json({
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
  });

  app.post('/api/admin/llm-gateway/:id/failover', (req: Request, res: Response) => {
    const route = llmGatewayRoutes.find((r) => r.id === req.params.id);
    if (!route) {
      res.status(404).json({ error: 'Gateway route not found' });
      return;
    }
    route.autoFailoverActive = !route.autoFailoverActive;
    ctx.recordAudit(
      ctx.resolveAuditActor(req, (req.body as Record<string, unknown>)?.actor),
      'GATEWAY_FAILOVER_TOGGLE',
      route.modelId,
      `autoFailoverActive=${route.autoFailoverActive}`,
      req
    );
    res.json({ success: true, route, routes: llmGatewayRoutes });
  });

  app.patch('/api/admin/llm-gateway/:id/price', (req: Request, res: Response) => {
    const route = llmGatewayRoutes.find((r) => r.id === req.params.id);
    if (!route) {
      res.status(404).json({ error: 'Gateway route not found' });
      return;
    }
    const rawPrice = (req.body as Record<string, unknown>)?.customerPricePer1M;
    const isMissingOrBool =
      rawPrice === null ||
      rawPrice === undefined ||
      typeof rawPrice === 'boolean' ||
      (typeof rawPrice === 'string' && !rawPrice.trim());
    const newPrice = isMissingOrBool ? Number.NaN : Number(rawPrice);
    if (!Number.isFinite(newPrice) || newPrice < 0) {
      res.status(400).json({ error: 'Valid non-negative customerPricePer1M required' });
      return;
    }
    route.customerPricePer1M = newPrice;
    ctx.recordAudit(
      ctx.resolveAuditActor(req, (req.body as Record<string, unknown>)?.actor),
      'GATEWAY_PRICE_UPDATE',
      route.modelId,
      `Updated customer price to $${newPrice}/1M`,
      req
    );
    res.json({ success: true, route, routes: llmGatewayRoutes });
  });
}
