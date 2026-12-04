/**
 * বাংলা মন্তব্য: Universal Account Registry-র wire DTO (শুধু টাইপ)। উৎস ও নিয়ম প্রাইভেট
 * `supremeai` edge-gateway-এর `integrationRegistry.ts` / `integrationAdapters.ts`-এ — এখানে কোনো
 * permission লজিক নেই; UI শুধু সার্ভারের সিদ্ধান্ত (`capabilities[].allowed`) দেখায়।
 */

export type IntegrationPermissionTier = 'read' | 'write' | 'destructive';
export type IntegrationAccountStatus =
  'active' | 'expiring' | 'expired' | 'revoked' | 'error' | 'untested';

export interface IntegrationAdapterManifest {
  platform: string;
  name: string;
  description: string;
  tokenHint: string;
  capabilities: Array<{ id: string; label: string; tier: IntegrationPermissionTier }>;
}

export interface IntegrationCapabilityDecision {
  id: string;
  label: string;
  tier: IntegrationPermissionTier;
  allowed: boolean;
  requiresStepUp: boolean;
  reason: string;
}

export interface IntegrationAccount {
  id: string;
  platform: string;
  label: string;
  source: 'env' | 'vault';
  permissionTier: IntegrationPermissionTier;
  enabled: boolean;
  status: IntegrationAccountStatus;
  identity: string | null;
  scopes: string[];
  expiresAt: string | null;
  lastVerifiedAt: string | null;
  detail: string;
  secretHint: string | null;
  capabilities: IntegrationCapabilityDecision[];
}

export interface IntegrationRegistryState {
  adapters: IntegrationAdapterManifest[];
  accounts: IntegrationAccount[];
  storage: 'supabase-vault' | 'unavailable' | 'error';
  storageError: string | null;
  checkedAt: string | null;
}

export interface IntegrationSearchHit {
  platform: string;
  accountId: string;
  accountLabel: string;
  kind: string;
  title: string;
  url: string | null;
  detail: string;
}

export interface IntegrationSearchResult {
  query: string;
  results: IntegrationSearchHit[];
  errors: Array<{ accountId: string; error: string }>;
  searchedAccounts: string[];
}
