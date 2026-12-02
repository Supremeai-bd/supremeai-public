// বাংলা মন্তব্য: লাইভ Supabase গভর্ন্যান্স টেবিলগুলোর (AI Decisions, Evolution, Leases, Tenants,
// Feature Flags, Guardrails, Community Pool, Crawl Policy ও Passkeys) টাইপ ডেফিনিশন।

export interface AiDecisionCandidateItem {
  id: number;
  repo: string;
  source_kind: string;
  source_number: number | null;
  commit_sha: string | null;
  agent: string;
  task_type: string;
  task_ref: string | null;
  decision: string;
  reason: string;
  record_json: Record<string, unknown> | null;
  status: 'pending_verification' | 'approved' | 'promoted' | 'rejected' | string;
  created_at: string;
  record_sha256: string;
  ai_verdict: string | null;
  ai_reviewed_by: string | null;
}

export interface AiVerifiedMemoryItem {
  id: number;
  candidate_id: number | null;
  task_family: string;
  decision: string;
  reasoning_pattern: Record<string, unknown> | null;
  promoted_by: string | null;
  created_at: string;
  record_sha256: string;
}

export interface ImprovementProposalItem {
  id: number;
  created_at: string;
  updated_at: string;
  proposal_type: string;
  target: string;
  reason: string;
  expected_benefit: string | null;
  risk: string | null;
  status: 'PROPOSED' | 'APPROVED' | 'REJECTED' | 'ARCHIVED' | 'ROLLED_BACK' | string;
  proposal: Record<string, unknown> | null;
  rollback_target: Record<string, unknown> | null;
  created_by: string | null;
  reviewed_by: string | null;
}

export interface StorageTableMetric {
  table_name: string;
  bytes: number;
  pretty_size: string;
}

export interface PgCronJobItem {
  jobid: number;
  jobname: string;
  schedule: string;
  active: boolean;
  command: string;
}

export interface StorageAndCronOverview {
  total_db_bytes: number;
  total_db_pretty: string;
  evolution_logs_count: number;
  pending_proposals_count: number;
  pending_decisions_count: number;
  verified_memories_count: number;
  tables: StorageTableMetric[];
  cron_jobs: PgCronJobItem[];
}

export interface AgentLeaseItem {
  slot_id: string;
  agent_name: string;
  role: string | null;
  lane: string | null;
  issue_number: number | null;
  branch_name: string | null;
  heartbeat_at: string | null;
  expires_at: string | null;
  state: string;
  source: string | null;
  updated_at: string | null;
}

export interface ClientSlotItem {
  slot_id: string;
  slot_name: string;
  tenant_id: string | null;
  role: string;
  status: 'active' | 'suspended' | string;
  credential_id: string | null;
  provisioned_at: string | null;
  rotated_at: string | null;
  last_verified_at: string | null;
  suspended_reason: string | null;
  updated_at: string | null;
}

export interface McpTenantItem {
  id: string;
  name: string;
  owner_email: string | null;
  type: string | null;
  status: 'active' | 'suspended' | string;
  plan: string;
  max_clients: number;
  max_tools_per_min: number;
  max_token_days: number;
  allowed_categories: string[];
  updated_at: string | null;
}

export interface TenantLimitItem {
  tenant_id: string;
  org_name: string | null;
  requests_per_minute: number;
  max_tokens_per_day: number;
  max_concurrent_sessions: number;
  billing_tier: string;
  updated_at: string | null;
}

export interface DbFeatureFlagItem {
  feature_name: string;
  enabled: boolean;
  rollout_percentage: number;
  allowed_users: string[];
  description: string;
}

export interface DbGuardrailItem {
  id: string;
  layer_name: string;
  rule_definition: Record<string, unknown>;
  priority: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface CommunityContributedKeyItem {
  id: string;
  user_id: string;
  provider: string;
  key_fingerprint: string;
  key_hint: string | null;
  status: 'active' | 'revoked' | 'invalid' | 'rate_limited' | string;
  bonus_weight: number;
  last_verified_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface UserBonusQuotaItem {
  user_id: string;
  valid_keys_count: number;
  daily_bonus_tokens: number;
  updated_at: string;
}

export interface CrawlPolicyItem {
  id: string;
  tenant_id: string | null;
  name: string;
  is_active: boolean;
  max_depth: number;
  max_results: number;
  default_rate_limit_per_min: number;
  request_timeout_seconds: number;
  cache_ttl_hours: number;
  allowed_domains: string[];
  blocked_domains: string[];
  updated_at: string | null;
}

export interface UserPasskeyAdminItem {
  credential_id: string;
  user_id: string;
  role: string | null;
  device_name: string | null;
  counter: number;
  created_at: number | string;
  last_used_at: number | string | null;
  revoked: boolean;
}

export interface SystemAutoIncidentItem {
  id: string;
  incident_type: string | null;
  severity: string | null;
  is_auto_resolved: boolean;
  remediation_log: string | null;
  resolved_at: string | null;
}
