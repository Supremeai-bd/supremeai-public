import { apiClient } from './apiClient';

/**
 * Admin Tool-Access Policy service (#1694 ধাপ ৩)
 *
 * Thin client over the `/api/admin/tool-access/*` routes that read/write the
 * Supabase tool-access SSOT (`tool_access_policy` + `tool_capabilities`).
 * The UI never touches Supabase directly — all mutations go through the
 * admin-authenticated, audited server route.
 */

export type ToolAccessScopeType = 'role' | 'client' | 'profile';
export type ToolAccessEffect = 'allow' | 'deny';
export type ToolCapabilityAccess = 'safe' | 'restricted';
export type ToolRiskLevel = 'R0' | 'R1' | 'R2' | 'R3' | 'R4' | 'R5' | 'R6';
export type ToolDataClass = 'public' | 'internal' | 'secret';

export interface ToolPolicyRow {
  id: string;
  scope_type: ToolAccessScopeType;
  scope_value: string;
  tool_name: string;
  effect: ToolAccessEffect;
  priority: number;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface ToolCapabilityRow {
  id: string;
  pattern_type: 'exact' | 'prefix';
  pattern: string;
  access: ToolCapabilityAccess;
  risk_level: ToolRiskLevel;
  data_class: ToolDataClass;
  required_scope: string | null;
  approval_required: boolean;
  priority: number;
  description: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface ToolRegistryRow {
  id: string;
  name: string;
  risk_level?: string;
}

export interface ToolAccessOverview {
  policies: ToolPolicyRow[];
  capabilities: ToolCapabilityRow[];
  tools: ToolRegistryRow[];
  counts: { policies: number; capabilities: number; tools: number };
}

export const adminToolAccessService = {
  async getOverview(): Promise<ToolAccessOverview> {
    return apiClient.get<ToolAccessOverview>('/api/admin/tool-access/overview');
  },

  async listPolicies(): Promise<ToolPolicyRow[]> {
    const res = await apiClient.get<{ policies: ToolPolicyRow[] }>(
      '/api/admin/tool-access/policies',
    );
    return res.policies ?? [];
  },

  async setPolicy(input: {
    scopeType: ToolAccessScopeType;
    scopeValue: string;
    toolName: string;
    effect: ToolAccessEffect;
    priority?: number;
  }): Promise<ToolPolicyRow> {
    const res = await apiClient.post<{ policy: ToolPolicyRow }>(
      '/api/admin/tool-access/policies',
      input,
    );
    return res.policy;
  },

  async deletePolicy(id: string): Promise<void> {
    await apiClient.delete(`/api/admin/tool-access/policies/${encodeURIComponent(id)}`);
  },

  async listCapabilities(): Promise<ToolCapabilityRow[]> {
    const res = await apiClient.get<{ capabilities: ToolCapabilityRow[] }>(
      '/api/admin/tool-access/capabilities',
    );
    return res.capabilities ?? [];
  },

  async setCapability(input: {
    patternType: 'exact' | 'prefix';
    pattern: string;
    access: ToolCapabilityAccess;
    riskLevel: ToolRiskLevel;
    dataClass: ToolDataClass;
    requiredScope?: string | null;
    approvalRequired?: boolean;
    priority?: number;
    description?: string | null;
  }): Promise<ToolCapabilityRow> {
    const res = await apiClient.post<{ capability: ToolCapabilityRow }>(
      '/api/admin/tool-access/capabilities',
      input,
    );
    return res.capability;
  },

  async deleteCapability(id: string): Promise<void> {
    await apiClient.delete(`/api/admin/tool-access/capabilities/${encodeURIComponent(id)}`);
  },
};
