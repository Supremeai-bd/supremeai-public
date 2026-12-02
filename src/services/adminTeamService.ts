import type {
  TeamMember,
  TeamRole,
  TeamStatus,
  TeamSummary,
} from '../contracts/adminGatewayDtos';
import { apiClient } from './apiClient';

export type { TeamMember, TeamRole, TeamStatus, TeamSummary };

export const adminTeamService = {
  async list(): Promise<{ members: TeamMember[]; summary: TeamSummary }> {
    const res = await apiClient.get<{ members?: TeamMember[]; summary?: TeamSummary }>(
      '/api/admin/team'
    );
    const members = Array.isArray(res.members) ? res.members : [];
    return {
      members,
      summary: res.summary ?? {
        total: members.length,
        admins: members.filter((m) => m.role === 'admin').length,
        users: members.filter((m) => m.role === 'user').length,
        invited: members.filter((m) => m.status === 'invited').length,
        suspended: members.filter((m) => m.status === 'suspended').length,
      },
    };
  },

  async setRole(id: string, role: TeamRole): Promise<TeamMember> {
    const res = await apiClient.patch<{ member: TeamMember }>(
      `/api/admin/team/${encodeURIComponent(id)}/role`,
      { role }
    );
    return res.member;
  },

  async setSuspended(id: string, suspended: boolean): Promise<TeamMember> {
    const res = await apiClient.post<{ member: TeamMember }>(
      `/api/admin/team/${encodeURIComponent(id)}/suspend`,
      { suspended }
    );
    return res.member;
  },

  async invite(email: string, role: TeamRole): Promise<void> {
    await apiClient.post('/api/admin/team/invite', { email, role });
  },
};
