import type {
  BackupArtifact,
  BackupHealth,
  BackupRun,
  BackupState,
} from '../contracts/adminGatewayDtos';
import { apiClient } from './apiClient';

export type { BackupArtifact, BackupHealth, BackupRun, BackupState };

const HEALTH: BackupHealth[] = ['ok', 'stale', 'failing', 'never', 'not-deployed'];

export const adminBackupService = {
  async getState(): Promise<BackupState> {
    const res = await apiClient.get<Partial<BackupState>>('/api/admin/backups');
    return {
      health: HEALTH.includes(res.health as BackupHealth) ? (res.health as BackupHealth) : 'never',
      schedule: String(res.schedule || ''),
      retentionDays: Number(res.retentionDays) || 30,
      encryption: String(res.encryption || 'AES-256'),
      lastRun: res.lastRun ?? null,
      lastSuccessAt: res.lastSuccessAt ?? null,
      backups: Array.isArray(res.backups) ? res.backups : [],
      workflowUrl: String(res.workflowUrl || ''),
    };
  },
};
