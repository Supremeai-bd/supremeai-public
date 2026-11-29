/**
 * বাংলা মন্তব্য: W2 হার্ড-কাট — প্ল্যান ও ক্রেডিট প্যাকেজ (`/api/packages` ও `/api/admin/packages/*`)
 * এখন `supremeai-core-edge` ওয়ার্কার থেকে পরিবেশিত হয়।
 */

import { onRequestViaEdgeGateway } from './edgeHelpers';

type Env = Record<string, string | undefined> | undefined;

export type PackageKind = 'plan' | 'topup';
export type BillingPeriod = 'one_time' | 'monthly' | 'yearly';

export interface CreditPackage {
  id: string;
  kind: PackageKind;
  name: string;
  description: string | null;
  credits: number;
  priceUsd: number;
  billingPeriod: BillingPeriod;
  badge: string | null;
  sortOrder: number;
  active: boolean;
  updatedAt: string | null;
}

export function handlePublicPackagesRoute(
  request: Request,
  env: Env,
  fetchImpl: typeof fetch = fetch
): Promise<Response> {
  return onRequestViaEdgeGateway({ request, env }, fetchImpl);
}

export async function handleAdminPackagesRoute(
  path: string,
  request: Request,
  env: Env,
  _audit: { actor: string; details?: string },
  fetchImpl: typeof fetch = fetch
): Promise<Response | null> {
  if (path !== '/api/admin/packages' && !path.startsWith('/api/admin/packages/')) {
    return null;
  }
  return onRequestViaEdgeGateway({ request, env }, fetchImpl);
}
