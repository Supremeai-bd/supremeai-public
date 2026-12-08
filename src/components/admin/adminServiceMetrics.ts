import type { McpTowerService } from '../../types';
import type { AdminInspectorMetric } from '../../stores/useAdminInspectorStore';

// বাংলা মন্তব্য: দুই অ্যাডমিন নেভিগেশনে একই রিসোর্স মেট্রিক ও অজানা মান দেখানো হয়।
export function serviceResourceMetrics(
  service: Pick<McpTowerService, 'cpuPercent' | 'memoryMb'>
): AdminInspectorMetric[] {
  return [
    {
      label: 'CPU',
      value: typeof service.cpuPercent === 'number' ? `${service.cpuPercent}%` : '—',
    },
    {
      label: 'Memory',
      value: typeof service.memoryMb === 'number' ? `${service.memoryMb} MB` : '—',
    },
  ];
}
