import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { createAdminDbGovernanceRoutes as fromBarrel } from '../adminDbGovernance';
import { createAdminDbGovernanceRoutes as fromPackage } from './index';
import type { AdminDbGovernanceDeps as BarrelDeps } from '../adminDbGovernance';
import type { AdminDbGovernanceDeps as PackageDeps } from './index';

it('keeps the stable public barrel and bounded resource package', () => {
  const source = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8');
  expect(fromBarrel).toBe(fromPackage);
  const deps: BarrelDeps = { supabaseRestRequest: async () => null };
  const packageDeps: PackageDeps = deps;
  expect(fromPackage(packageDeps).routes).toHaveLength(26);
  expect(source('../adminDbGovernance.ts').trim().split('\n').length).toBeLessThanOrEqual(5);
  expect(source('index.ts').trim().split('\n').length).toBeLessThanOrEqual(40);
  // বাংলা মন্তব্য: প্রতিটি resource-কে আবার monolith হওয়া থেকে স্থানীয় regression guard।
  for (const name of [
    'learning',
    'evolution',
    'slots',
    'policies',
    'tenants',
    'access',
    'shared',
  ]) {
    expect(source(`${name}.ts`).trim().split('\n').length, name).toBeLessThanOrEqual(600);
  }
});
