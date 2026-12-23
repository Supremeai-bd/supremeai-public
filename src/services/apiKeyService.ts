import { apiClient } from './apiClient';
import { env } from '../config/env';
import type { ApiKeyItem, GatewayProviderLatency } from '../types';
import { INITIAL_API_KEYS } from '../data/customerWorkspaceData';

export interface GatewayLatencyResponse {
  gatewayStatus: string;
  fetchedAt: string;
  providers: Record<string, GatewayProviderLatency>;
  list: GatewayProviderLatency[];
}

export interface CreateApiKeyInput {
  name: string;
  rateLimitRpm: number;
  permissions: ApiKeyItem['permissions'];
}

export interface CreateApiKeyResult {
  key: ApiKeyItem;
  /** One-time Gateway-issued secret, returned only after key persistence succeeds. */
  secret: string;
}

const ALLOWED_PERMISSIONS = new Set<ApiKeyItem['permissions'][number]>([
  'chat:write',
  'models:read',
  'knowledge:read',
  'agents:invoke',
]);
const API_KEY_STATUSES = new Set<ApiKeyItem['status']>([
  'active',
  'revoked',
  'expired',
  'unsupported',
]);
const HEALTH_STATUSES = new Set<NonNullable<ApiKeyItem['healthStatus']>>([
  'healthy',
  'degraded',
  'unhealthy',
  'untested',
]);
const ALLOWED_KEY_TYPES = new Set<NonNullable<ApiKeyItem['keyType']>>([
  'unified',
  'vision',
  'task-coding',
  'task-chat',
  'task-audit-lowtoken',
  'train',
]);

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** Convert the server DTO through an allowlist; never retain an unexpected raw secret field. */
function parseApiKeyItem(value: unknown): ApiKeyItem {
  const row = asRecord(value);
  if (!row || typeof row.id !== 'string' || !row.id || typeof row.name !== 'string') {
    throw new Error('Unexpected API-key DTO from server');
  }
  const status = row.status;
  if (typeof status !== 'string' || !API_KEY_STATUSES.has(status as ApiKeyItem['status'])) {
    throw new Error('Unexpected API-key status from server');
  }
  const permissions = row.permissions ?? row.scopes ?? [];
  if (
    !Array.isArray(permissions) ||
    !permissions.every(
      (permission) =>
        typeof permission === 'string' &&
        ALLOWED_PERMISSIONS.has(permission as ApiKeyItem['permissions'][number])
    )
  ) {
    throw new Error('Unexpected API-key permissions from server');
  }
  const healthStatus = row.healthStatus;
  if (
    healthStatus !== undefined &&
    (typeof healthStatus !== 'string' ||
      !HEALTH_STATUSES.has(healthStatus as NonNullable<ApiKeyItem['healthStatus']>))
  ) {
    throw new Error('Unexpected API-key health status from server');
  }
  const rateLimitRpm = Number(row.rateLimitRpm ?? 120);
  if (!Number.isInteger(rateLimitRpm) || rateLimitRpm < 1 || rateLimitRpm > 60_000) {
    throw new Error('Unexpected API-key rate limit from server');
  }
  const expiresAt = row.expiresAt;
  if (
    expiresAt !== undefined &&
    expiresAt !== null &&
    (typeof expiresAt !== 'number' || !Number.isFinite(expiresAt))
  ) {
    throw new Error('Unexpected API-key expiry from server');
  }

  const rawKeyType = row.keyType ?? row.key_type;
  const keyType =
    typeof rawKeyType === 'string' &&
    ALLOWED_KEY_TYPES.has(rawKeyType as NonNullable<ApiKeyItem['keyType']>)
      ? (rawKeyType as NonNullable<ApiKeyItem['keyType']>)
      : undefined;

  return {
    id: row.id,
    name: row.name,
    provider: typeof row.provider === 'string' ? row.provider : 'supremeai',
    ...(keyType ? { keyType } : {}),
    keyPrefix: typeof row.keyPrefix === 'string' ? row.keyPrefix : '',
    secretMasked: typeof row.secretMasked === 'string' ? row.secretMasked : '••••••••',
    createdAt: typeof row.createdAt === 'string' ? row.createdAt : '',
    lastUsed: typeof row.lastUsed === 'string' ? row.lastUsed : 'Never',
    rateLimitRpm,
    status: status as ApiKeyItem['status'],
    healthStatus: (healthStatus as ApiKeyItem['healthStatus']) || 'untested',
    ...(typeof row.lastChecked === 'string' && row.lastChecked
      ? { lastChecked: row.lastChecked }
      : {}),
    expiresAt: typeof expiresAt === 'number' ? expiresAt : null,
    hasSecret: typeof row.hasSecret === 'boolean' ? row.hasSecret : false,
    permissions: permissions as ApiKeyItem['permissions'],
  };
}

export const apiKeyService = {
  async fetchApiKeys(): Promise<ApiKeyItem[]> {
    if (env.isMockEnabled) {
      return INITIAL_API_KEYS.map(parseApiKeyItem);
    }
    const res = await apiClient.get<unknown>('/api/api-keys');
    const body = asRecord(res);
    if (body && Array.isArray(body.keys)) {
      return body.keys.map(parseApiKeyItem);
    }
    throw new Error('Unexpected /api/api-keys response from server');
  },

  async createApiKey(newKey: CreateApiKeyInput): Promise<CreateApiKeyResult> {
    if (env.isMockEnabled) {
      throw new Error('API-key issuance is unavailable while mock mode is enabled.');
    }

    const provider = 'supremeai';
    const payload: Record<string, unknown> = {
      name: newKey.name,
      provider,
      rateLimitRpm: newKey.rateLimitRpm,
      scopes: newKey.permissions,
    };

    const response = asRecord(await apiClient.post<unknown>('/api/api-keys/create', payload));
    if (!response) throw new Error('Unexpected API-key creation response from server');
    const rawKey = asRecord(response.key);
    if (!rawKey || rawKey.provider !== provider) {
      throw new Error('The server created a key for an unexpected provider.');
    }
    const key = parseApiKeyItem(rawKey);

    if (typeof response.secret !== 'string' || !response.secret) {
      throw new Error('The server did not return the one-time Gateway key secret.');
    }
    return { key, secret: response.secret };
  },

  async updateApiKey(id: string, updates: Partial<ApiKeyItem>): Promise<ApiKeyItem | null> {
    if (env.isMockEnabled) {
      return null;
    }
    const payload: Record<string, unknown> = {};
    if (typeof updates.name === 'string') payload.name = updates.name;
    if (typeof updates.rateLimitRpm === 'number') payload.rateLimitRpm = updates.rateLimitRpm;
    if (updates.permissions) payload.scopes = updates.permissions;

    const response = asRecord(
      await apiClient.patch<unknown>(`/api/api-keys/${encodeURIComponent(id)}`, payload)
    );
    if (response?.success !== true) throw new Error('Server did not confirm the API-key update.');
    return parseApiKeyItem(response.key);
  },

  async revokeApiKey(id: string): Promise<boolean> {
    if (env.isMockEnabled) {
      throw new Error('API-key revocation is unavailable while mock mode is enabled.');
    }
    const response = asRecord(
      await apiClient.post<unknown>(`/api/api-keys/${encodeURIComponent(id)}/revoke`, {})
    );
    if (response?.success !== true || parseApiKeyItem(response.key).status !== 'revoked') {
      throw new Error('Server did not confirm API-key revocation.');
    }
    return true;
  },

  async deleteApiKey(id: string): Promise<boolean> {
    if (env.isMockEnabled) {
      throw new Error('API-key deletion is unavailable while mock mode is enabled.');
    }
    const response = asRecord(
      await apiClient.delete<unknown>(`/api/api-keys/${encodeURIComponent(id)}`)
    );
    if (response?.success !== true || response.deletedId !== id) {
      throw new Error('Server did not confirm API-key deletion.');
    }
    return true;
  },

  async fetchGatewayProviderLatencies(): Promise<GatewayLatencyResponse> {
    if (env.isMockEnabled) {
      return {
        gatewayStatus: 'offline',
        fetchedAt: new Date().toISOString(),
        providers: {},
        list: [],
      };
    }
    return apiClient.get<GatewayLatencyResponse>('/api/llm-gateway/latency');
  },
};
