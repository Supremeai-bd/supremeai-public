import type {
  AlertChannel,
  AlertChannelKind,
  AlertChannelSecret,
  AlertEvent,
  AlertSeverity,
  AlertsState,
  ChannelSaveResult,
} from '../contracts/adminGatewayDtos';
import { apiClient } from './apiClient';

export type {
  AlertChannel,
  AlertChannelKind,
  AlertChannelSecret,
  AlertEvent,
  AlertSeverity,
  AlertsState,
  ChannelSaveResult,
};

export const adminAlertService = {
  async getState(): Promise<AlertsState> {
    const res = await apiClient.get<Partial<AlertsState>>('/api/admin/alerts');
    return {
      channels: Array.isArray(res.channels) ? res.channels : [],
      events: Array.isArray(res.events) ? res.events : [],
    };
  },
  async create(
    input: {
      kind: AlertChannelKind;
      label: string;
      minSeverity: AlertSeverity;
    } & AlertChannelSecret
  ): Promise<ChannelSaveResult> {
    return apiClient.post<ChannelSaveResult>('/api/admin/alerts/channels', input);
  },
  async update(
    id: string,
    patch: Partial<Pick<AlertChannel, 'label' | 'minSeverity' | 'enabled'>> & AlertChannelSecret
  ): Promise<ChannelSaveResult> {
    return apiClient.patch<ChannelSaveResult>(
      `/api/admin/alerts/channels/${encodeURIComponent(id)}`,
      patch
    );
  },
  async remove(id: string): Promise<void> {
    await apiClient.delete(`/api/admin/alerts/channels/${encodeURIComponent(id)}`);
  },
  async acknowledge(id: string): Promise<void> {
    await apiClient.post(`/api/admin/alerts/events/${encodeURIComponent(id)}/ack`, {});
  },
};
