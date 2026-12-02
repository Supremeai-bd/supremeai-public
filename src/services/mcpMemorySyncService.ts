import { apiClient } from './apiClient';

export interface McpSyncClient {
  id: string;
  name: string;
  provider: string;
  tokenPrefix: string;
  status: string;
  lastSeenAt: string | null;
  createdAt: string;
}

export interface McpSyncState {
  success: boolean;
  slug: string | null;
  vanityEndpoint: string | null;
  serverEndpoint: string;
  quarantineEnabled: boolean;
  clients: McpSyncClient[];
}

export interface CreatedMcpClientResponse {
  success: boolean;
  token: string;
  connectorUrl: string;
  serverEndpoint: string;
  claudeCodeCli: string;
  client: McpSyncClient;
}

export const mcpMemorySyncService = {
  async getState(): Promise<McpSyncState> {
    return apiClient.get<McpSyncState>('/api/user/mcp-sync');
  },

  async claimSlug(slug: string): Promise<{ success: boolean; slug: string; vanityEndpoint: string }> {
    return apiClient.post('/api/user/mcp-sync/slug', { slug });
  },

  async createClient(provider: string, name: string): Promise<CreatedMcpClientResponse> {
    return apiClient.post<CreatedMcpClientResponse>('/api/user/mcp-sync/clients', {
      provider,
      name,
    });
  },

  async updateQuarantinePolicy(
    quarantineEnabled: boolean
  ): Promise<{ success: boolean; quarantineEnabled: boolean }> {
    return apiClient.patch('/api/user/mcp-sync/policy', { quarantineEnabled });
  },

  async revokeClient(clientId: string): Promise<{ success: boolean }> {
    return apiClient.delete(`/api/user/mcp-sync/clients/${encodeURIComponent(clientId)}`);
  },
};
