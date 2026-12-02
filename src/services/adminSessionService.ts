import type {
  AdminSession,
  AdminSessionsState,
  AdminSessionUser,
  SessionClient,
} from '../contracts/adminGatewayDtos';
import { apiClient } from './apiClient';

export type { AdminSession, AdminSessionsState, AdminSessionUser, SessionClient };

export const adminSessionService = {
  async getState(): Promise<AdminSessionsState> {
    const res = await apiClient.get<Partial<AdminSessionsState>>('/api/admin/sessions');
    return {
      users: Array.isArray(res.users) ? res.users : [],
      summary: res.summary ?? { liveSessions: 0, usersOnline: 0, pendingCleanup: 0 },
    };
  },
  async revoke(userId: string, sessionId?: string): Promise<number> {
    const res = await apiClient.post<{ revoked?: number }>('/api/admin/sessions/revoke', {
      userId,
      ...(sessionId ? { sessionId } : {}),
    });
    return Number(res.revoked) || 0;
  },
};
