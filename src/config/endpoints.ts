import {
  DEFAULT_BACKEND_ORIGIN,
  DEFAULT_MCP_TOWER_ORIGIN,
  DEFAULT_PUBLIC_API_PROXY_URL,
  DEFAULT_WEB_STUDIO_URL,
} from './platformEndpoints';

function readEnvValue(key: string): string {
  try {
    const metaEnv = (import.meta as unknown as { env?: Record<string, unknown> }).env;
    const val = metaEnv?.[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
  } catch {
    // Ignore outside Vite runtime
  }
  if (typeof process !== 'undefined' && typeof process.env?.[key] === 'string') {
    const procVal = process.env[key]!.trim();
    if (procVal.length > 0) return procVal;
  }
  return '';
}

function stripTrailingSlashes(url: string): string {
  return url.replace(/\/+$/, '');
}

/**
 * Single centralized source of truth for client/server endpoint configuration.
 * Client-side overrides remain empty by default so browser requests stay same-origin
 * unless explicitly configured via `VITE_*` environment variables.
 */
export const ENDPOINTS = {
  gateway: stripTrailingSlashes(
    readEnvValue('VITE_SUPREMEAI_GATEWAY_URL') || readEnvValue('VITE_SUPREMEAI_API_URL')
  ),
  api: stripTrailingSlashes(readEnvValue('VITE_API_BASE_URL')),
  supabase: stripTrailingSlashes(readEnvValue('VITE_SUPABASE_URL')),
  mcpTower: stripTrailingSlashes(readEnvValue('VITE_MCP_TOWER_URL')),
  webStudio: stripTrailingSlashes(readEnvValue('VITE_WEB_STUDIO_URL') || DEFAULT_WEB_STUDIO_URL),
  publicApiProxy: stripTrailingSlashes(
    readEnvValue('VITE_PUBLIC_API_PROXY_URL') || DEFAULT_PUBLIC_API_PROXY_URL
  ),
} as const;

export function resolveServerBackendOrigin(
  envRecord: Record<string, string | undefined> | undefined = typeof process !== 'undefined'
    ? process.env
    : undefined
): string {
  const configured = envRecord?.SUPREMEAI_BACKEND_URL?.trim();
  return stripTrailingSlashes(configured || DEFAULT_BACKEND_ORIGIN);
}

export function resolveCanonicalMcpTowerUrl(): string {
  if (ENDPOINTS.mcpTower) return ENDPOINTS.mcpTower;
  return `${stripTrailingSlashes(DEFAULT_MCP_TOWER_ORIGIN)}/mcp`;
}

/**
 * Derives sibling fleet service origins from the canonical backend origin or
 * explicit `VITE_MESH_*` overrides so UI topology views never hardcode cloud hostnames.
 */
export function resolveMeshServiceOrigin(
  serviceSubdomainPrefix: string,
  envKey?: string
): string {
  if (envKey) {
    const override = readEnvValue(envKey);
    if (override) return stripTrailingSlashes(override);
  }
  try {
    const parsed = new URL(DEFAULT_BACKEND_ORIGIN);
    const dotIndex = parsed.hostname.indexOf('.');
    if (dotIndex > 0) {
      const domainSuffix = parsed.hostname.slice(dotIndex);
      return `${parsed.protocol}//${serviceSubdomainPrefix}${domainSuffix}`;
    }
  } catch {
    // Fall back to canonical backend origin
  }
  return stripTrailingSlashes(DEFAULT_BACKEND_ORIGIN);
}

export function validateEndpointConfig(
  requiredKeys: ReadonlyArray<keyof typeof ENDPOINTS> = []
): { valid: boolean; missing: Array<keyof typeof ENDPOINTS> } {
  const missing = requiredKeys.filter((key) => !ENDPOINTS[key]);
  return { valid: missing.length === 0, missing };
}
