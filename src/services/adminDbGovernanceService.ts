import { apiClient } from './apiClient';
import type {
  AgentLeaseItem,
  AiDecisionCandidateItem,
  AiVerifiedMemoryItem,
  ClientSlotItem,
  CommunityContributedKeyItem,
  CrawlPolicyItem,
  DbFeatureFlagItem,
  DbGuardrailItem,
  ImprovementProposalItem,
  McpTenantItem,
  PgCronJobItem,
  StorageAndCronOverview,
  SystemAutoIncidentItem,
  TenantLimitItem,
  UserBonusQuotaItem,
  UserPasskeyAdminItem,
} from '../types/adminDbGovernance';

export type GovernanceStorageSource = 'supabase' | 'memory';

// বাংলা মন্তব্য: অ্যাডমিন ড্যাশবোর্ড থেকে লাইভ Supabase গভর্ন্যান্স টেবিল ও RPC নিয়ন্ত্রণের ক্লায়েন্ট সার্ভিস।
export const adminDbGovernanceService = {
  // 1. AI Decisions & Verified Memories (Rule 13 & 14)
  async fetchDecisions(status?: string) {
    const q = status ? `?status=${encodeURIComponent(status)}` : '';
    return apiClient.get<{
      success: boolean;
      storage: GovernanceStorageSource;
      candidates: AiDecisionCandidateItem[];
      verifiedMemories: AiVerifiedMemoryItem[];
    }>(`/api/admin/governance/decisions${q}`);
  },

  async promoteDecisionCandidate(id: number, taskFamily?: string) {
    return apiClient.post<{
      success: boolean;
      storage: GovernanceStorageSource;
      result: { candidate_id: number; memory_id: number; status: string };
    }>(`/api/admin/governance/decisions/${id}/promote`, { taskFamily });
  },

  async rejectDecisionCandidate(id: number, reason?: string) {
    return apiClient.post<{
      success: boolean;
      storage: GovernanceStorageSource;
    }>(`/api/admin/governance/decisions/${id}/reject`, { reason });
  },

  async revokeVerifiedMemory(id: number) {
    return apiClient.delete<{
      success: boolean;
      storage: GovernanceStorageSource;
    }>(`/api/admin/governance/verified-memories/${id}`);
  },

  // 2. Self-Evolution Proposals, Storage Bloat & pg_cron Retention
  async fetchEvolutionAndStorage(status?: string) {
    const q = status ? `?status=${encodeURIComponent(status)}` : '';
    return apiClient.get<{
      success: boolean;
      storage: GovernanceStorageSource;
      overview: StorageAndCronOverview;
      proposals: ImprovementProposalItem[];
    }>(`/api/admin/governance/evolution${q}`);
  },

  async updateProposalStatus(
    id: number,
    status: 'APPROVED' | 'REJECTED' | 'ARCHIVED' | 'ROLLED_BACK'
  ) {
    return apiClient.patch<{
      success: boolean;
      storage: GovernanceStorageSource;
      proposal: ImprovementProposalItem;
    }>(`/api/admin/governance/proposals/${id}`, { status });
  },

  async bulkUpdateProposals(status: 'ARCHIVED' | 'REJECTED') {
    return apiClient.post<{
      success: boolean;
      storage: GovernanceStorageSource;
      updatedCount: number;
    }>('/api/admin/governance/proposals/bulk-status', { status });
  },

  async pruneStorage(
    target: 'evolution_logs' | 'learning_data' | 'ai_memory',
    retentionDays: number
  ) {
    return apiClient.post<{
      success: boolean;
      storage: GovernanceStorageSource;
      target: string;
      retentionDays: number;
      deletedCount: number;
    }>('/api/admin/governance/storage/prune', { target, retentionDays });
  },

  async updateCronJob(jobId: number, patch: { active?: boolean; schedule?: string }) {
    return apiClient.patch<{
      success: boolean;
      storage: GovernanceStorageSource;
      job: PgCronJobItem;
    }>(`/api/admin/governance/cron/${jobId}`, patch);
  },

  // 3. Live Agent Leases & Client Slots
  async fetchSlots() {
    return apiClient.get<{
      success: boolean;
      storage: GovernanceStorageSource;
      agentLeases: AgentLeaseItem[];
      clientSlots: ClientSlotItem[];
    }>('/api/admin/governance/slots');
  },

  async forceReleaseAgentLease(slotId: string) {
    return apiClient.post<{
      success: boolean;
      storage: GovernanceStorageSource;
      releasedCount: number;
    }>(`/api/admin/governance/agent-leases/${encodeURIComponent(slotId)}/release`, {});
  },

  async updateClientSlot(
    slotId: string,
    action: 'suspend' | 'activate' | 'rotate',
    reason?: string
  ) {
    return apiClient.patch<{
      success: boolean;
      storage: GovernanceStorageSource;
      slot: ClientSlotItem;
    }>(`/api/admin/governance/client-slots/${encodeURIComponent(slotId)}`, { action, reason });
  },

  // 4. MCP Tenants & Quotas
  async fetchTenants() {
    return apiClient.get<{
      success: boolean;
      storage: GovernanceStorageSource;
      tenants: McpTenantItem[];
      limits: TenantLimitItem[];
    }>('/api/admin/governance/tenants');
  },

  async updateTenant(
    tenantId: string,
    patch: {
      status?: 'active' | 'suspended';
      plan?: string;
      max_clients?: number;
      max_tools_per_min?: number;
      allowed_categories?: string[];
      requests_per_minute?: number;
      max_tokens_per_day?: number;
      max_concurrent_sessions?: number;
    }
  ) {
    return apiClient.patch<{
      success: boolean;
      storage: GovernanceStorageSource;
      tenant: McpTenantItem;
    }>(`/api/admin/governance/tenants/${encodeURIComponent(tenantId)}`, patch);
  },

  // 5. Persistent Feature Flags (Rollout % & Targeting)
  async fetchFeatureFlags() {
    return apiClient.get<{
      success: boolean;
      storage: GovernanceStorageSource;
      flags: DbFeatureFlagItem[];
    }>('/api/admin/governance/feature-flags');
  },

  async upsertFeatureFlag(flag: DbFeatureFlagItem) {
    return apiClient.put<{
      success: boolean;
      storage: GovernanceStorageSource;
      flag: DbFeatureFlagItem;
    }>(`/api/admin/governance/feature-flags/${encodeURIComponent(flag.feature_name)}`, flag);
  },

  // 6. Runtime Guardrails
  async fetchGuardrails() {
    return apiClient.get<{
      success: boolean;
      storage: GovernanceStorageSource;
      guardrails: DbGuardrailItem[];
    }>('/api/admin/governance/guardrails');
  },

  async createGuardrail(input: {
    layer_name: string;
    priority: number;
    is_active: boolean;
    rule_definition: Record<string, unknown>;
  }) {
    return apiClient.post<{
      success: boolean;
      storage: GovernanceStorageSource;
      guardrail: DbGuardrailItem;
    }>('/api/admin/governance/guardrails', input);
  },

  async updateGuardrail(
    id: string,
    patch: {
      is_active?: boolean;
      priority?: number;
      rule_definition?: Record<string, unknown>;
    }
  ) {
    return apiClient.patch<{
      success: boolean;
      storage: GovernanceStorageSource;
      guardrail: DbGuardrailItem;
    }>(`/api/admin/governance/guardrails/${encodeURIComponent(id)}`, patch);
  },

  // 7. Community BYOK Keys & Bonus Quotas
  async fetchCommunityKeys() {
    return apiClient.get<{
      success: boolean;
      storage: GovernanceStorageSource;
      keys: CommunityContributedKeyItem[];
      quotas: UserBonusQuotaItem[];
    }>('/api/admin/governance/community-keys');
  },

  async moderateCommunityKey(
    id: string,
    patch: { status?: 'active' | 'revoked' | 'invalid' | 'rate_limited'; bonus_weight?: number }
  ) {
    return apiClient.patch<{
      success: boolean;
      storage: GovernanceStorageSource;
      key: CommunityContributedKeyItem;
    }>(`/api/admin/governance/community-keys/${encodeURIComponent(id)}`, patch);
  },

  // 8. Crawler & Source Domain Policies
  async fetchCrawlPolicies() {
    return apiClient.get<{
      success: boolean;
      storage: GovernanceStorageSource;
      policies: CrawlPolicyItem[];
    }>('/api/admin/governance/crawl-policies');
  },

  async upsertCrawlPolicy(policy: CrawlPolicyItem) {
    return apiClient.put<{
      success: boolean;
      storage: GovernanceStorageSource;
      policy: CrawlPolicyItem;
    }>(`/api/admin/governance/crawl-policies/${encodeURIComponent(policy.id)}`, policy);
  },

  // 9. WebAuthn Passkeys & System Auto-Incidents
  async fetchPasskeys() {
    return apiClient.get<{
      success: boolean;
      storage: GovernanceStorageSource;
      passkeys: UserPasskeyAdminItem[];
    }>('/api/admin/governance/passkeys');
  },

  async setPasskeyRevoked(credentialId: string, revoked: boolean) {
    return apiClient.patch<{
      success: boolean;
      storage: GovernanceStorageSource;
      passkey: UserPasskeyAdminItem;
    }>(`/api/admin/governance/passkeys/${encodeURIComponent(credentialId)}`, { revoked });
  },

  async fetchSystemIncidents() {
    return apiClient.get<{
      success: boolean;
      storage: GovernanceStorageSource;
      systemIncidents: SystemAutoIncidentItem[];
    }>('/api/admin/governance/system-incidents');
  },
};
