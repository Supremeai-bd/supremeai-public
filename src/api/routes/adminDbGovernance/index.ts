import { Hono } from 'hono';
import { createLearningRoutes } from './learning';
import { createSlotRoutes } from './slots';
import { createPolicyRoutes } from './policies';
import type { AdminDbGovernanceDeps } from './shared';

export type { AdminDbGovernanceDeps } from './shared';

// বাংলা মন্তব্য: আগের registration ও fallback seed তৈরির ক্রম একই থাকে।
export function createAdminDbGovernanceRoutes(
  getDeps: AdminDbGovernanceDeps | (() => AdminDbGovernanceDeps)
): Hono {
  return new Hono()
    .route('/', createLearningRoutes(getDeps))
    .route('/', createSlotRoutes(getDeps))
    .route('/', createPolicyRoutes(getDeps));
}
