import { apiClient } from './apiClient';

/**
 * Admin Agent Rules service (OA-002) — rules.yml / AGENTS.md update-proposal
 * queue-র thin client। UI কখনো Supabase বা core-এ সরাসরি যায় না — সব কল
 * admin-authenticated same-origin `/api/admin/agent-rules/*` রাউটে যায়
 * (Edge/Node সেখানে path-map করে core `/admin-api/agent-rules/*`-এ forward করে)।
 */

export type RuleProposalStatus = 'proposed' | 'applied' | 'rejected';

export interface AgentRulesSummary {
  ssot: string;
  rules_version: string | null;
  generated: string;
  public_sync: string;
  owner_action_queue_issue: number;
  proposals: { proposed: number; applied: number; rejected: number };
}

export interface RuleProposal {
  proposal_id: string;
  rule_key: string;
  title: string;
  rule_text: string;
  status: RuleProposalStatus;
  applied_pr: number | null;
  created_by: string | null;
  created_at: string;
}

export interface CreateRuleProposalInput {
  rule_key: string;
  title: string;
  rule_text: string;
}

export interface CreateRuleProposalResult {
  status: string;
  proposal_id: string;
  content_sha256: string;
}

export interface SetRuleProposalStatusInput {
  status: 'applied' | 'rejected';
  applied_pr?: number;
}

export const adminAgentRulesService = {
  async getSummary(): Promise<AgentRulesSummary> {
    return apiClient.get<AgentRulesSummary>('/api/admin/agent-rules/summary');
  },

  async listProposals(status?: RuleProposalStatus): Promise<RuleProposal[]> {
    const query = status ? `?status=${encodeURIComponent(status)}` : '';
    const res = await apiClient.get<RuleProposal[]>(`/api/admin/agent-rules/proposals${query}`);
    return Array.isArray(res) ? res : [];
  },

  async createProposal(input: CreateRuleProposalInput): Promise<CreateRuleProposalResult> {
    return apiClient.post<CreateRuleProposalResult>('/api/admin/agent-rules/proposals', input);
  },

  async setProposalStatus(
    proposalId: string,
    input: SetRuleProposalStatusInput
  ): Promise<{ status: string; proposal_id: string; new_status: string }> {
    return apiClient.post<{ status: string; proposal_id: string; new_status: string }>(
      `/api/admin/agent-rules/proposals/${encodeURIComponent(proposalId)}/status`,
      input
    );
  },
};
