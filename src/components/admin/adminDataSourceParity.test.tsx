import React from 'react';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { env } from '../../config/env';
import { useAdminStore } from '../../stores/useAdminStore';
import { useAdminHealthStore } from '../../stores/useAdminHealthStore';
import { useControlCenterStore } from '../../stores/useControlCenterStore';
import { usePlatformStore } from '../../stores/usePlatformStore';
import { AdminLogsView } from './AdminLogsView';
import { AdminPlatformSettingsView } from './AdminPlatformSettingsView';

/**
 * বাংলা মন্তব্য (#582, #433): admin কনসোলের প্রতিটি রাউটেড ভিউ নিজের ডেটা-উৎস বলবে —
 * LIVE / DEMO / DEGRADED / UNKNOWN। নতুন ভিউ ব্যাজ ছাড়া যোগ হলে এই টেস্ট লাল হবে।
 */
const ADMIN_DIR = resolve(__dirname);
const ROUTER = resolve(__dirname, '../app/AppSubviewRouter.tsx');

function routedAdminViews(): string[] {
  const src = readFileSync(ROUTER, 'utf8');
  return [...new Set([...src.matchAll(/<(Admin[A-Za-z]+View)\b/g)].map((m) => m[1]))].sort();
}

/** ভিউ নিজে, বা তার import করা স্থানীয় কম্পোনেন্ট (এক ধাপ), DataSourceBadge রেন্ডার করে কি না */
function rendersBadge(file: string): boolean {
  const src = readFileSync(file, 'utf8');
  if (/<DataSourceBadge\b/.test(src)) return true;
  for (const m of src.matchAll(/from '(\.\/[^']+)'/g)) {
    const base = resolve(dirname(file), m[1]);
    const child = [`${base}.tsx`, `${base}/index.tsx`].find((p) => existsSync(p));
    if (child && /<DataSourceBadge\b/.test(readFileSync(child, 'utf8'))) return true;
  }
  return false;
}

describe('admin DataSourceBadge parity', () => {
  it('every routed Admin*View tells the user where its data came from', () => {
    const views = routedAdminViews();
    expect(views.length).toBeGreaterThanOrEqual(20);
    const missing = views.filter((v) => !rendersBadge(resolve(ADMIN_DIR, `${v}.tsx`)));
    expect(missing).toEqual([]);
  });
});

const originalMock = env.isMockEnabled;
const realFetchConfig = usePlatformStore.getState().fetchConfig;

afterEach(() => {
  cleanup();
  env.isMockEnabled = originalMock;
  usePlatformStore.setState({ fetchConfig: realFetchConfig });
});

describe('AdminLogsView — one honest badge over seven sources', () => {
  beforeEach(() => {
    env.isMockEnabled = false;
    const now = Date.now();
    useAdminStore.setState({
      serverSyncedAt: { mcpServices: now, security: now, audit: now, swarm: now },
      lastSyncError: null,
    });
    useControlCenterStore.setState({ domainProvenance: { serviceHealth: { at: now } } });
    useAdminHealthStore.setState({
      providers: [],
      deployments: [],
      lastRefreshedAt: now,
      isRefreshing: false,
      refreshAll: vi.fn(async () => {}),
    });
  });

  it('is LIVE only when all seven sources synced', () => {
    render(<AdminLogsView onNavigateTab={() => {}} />);
    const badge = screen.getByTestId('data-source-badge');
    expect(badge).toHaveAttribute('data-source', 'live');
    expect(badge.getAttribute('title')).toContain('সব 7টি উৎস লাইভ');
  });

  it('turns DEGRADED and names the source when deployments did not arrive', () => {
    useAdminHealthStore.setState({ deployments: null });
    render(<AdminLogsView onNavigateTab={() => {}} />);
    const badge = screen.getByTestId('data-source-badge');
    expect(badge).toHaveAttribute('data-source', 'degraded');
    expect(badge.getAttribute('title')).toContain('Deploys: ');
    expect(badge.getAttribute('title')).toContain('7টির মধ্যে 6টি উৎস লাইভ');
  });

  it('is UNKNOWN (not LIVE) while one admin collection never synced', () => {
    useAdminStore.setState({ serverSyncedAt: { mcpServices: Date.now() } });
    render(<AdminLogsView onNavigateTab={() => {}} />);
    expect(screen.getByTestId('data-source-badge')).toHaveAttribute('data-source', 'unknown');
  });
});

describe('AdminPlatformSettingsView — config provenance instead of "Synced"', () => {
  const badgeIn = () =>
    screen
      .getAllByTestId('data-source-badge')
      .find((b) => b.closest('[data-testid="admin-platform-settings"]'))!;

  it('says local defaults are shown when the config never loaded', () => {
    env.isMockEnabled = false;
    usePlatformStore.setState({
      isLoaded: false,
      loadedAt: null,
      loadError: 'core unreachable',
      fetchConfig: vi.fn(async () => {}),
    });
    render(<AdminPlatformSettingsView onNavigateTab={() => {}} />);
    const badge = badgeIn();
    expect(badge).toHaveAttribute('data-source', 'unknown');
    expect(badge.getAttribute('title')).toContain('core unreachable');
    expect(badge.getAttribute('title')).toContain('লোকাল ডিফল্ট');
    expect(screen.queryByText('Synced')).toBeNull();
    expect(usePlatformStore.getState().fetchConfig).toHaveBeenCalled();
  });

  it('is LIVE with the real config age once loaded', () => {
    env.isMockEnabled = false;
    usePlatformStore.setState({
      isLoaded: true,
      loadedAt: Date.now() - 2 * 60_000,
      loadError: null,
      fetchConfig: vi.fn(async () => {}),
    });
    render(<AdminPlatformSettingsView onNavigateTab={() => {}} />);
    const badge = badgeIn();
    expect(badge).toHaveAttribute('data-source', 'live');
    expect(badge).toHaveTextContent('2m আগে');
  });
});
