import { describe, expect, it } from 'vitest';
import {
  ADMIN_NAV_TAB_IDS,
  ADMIN_PRIMARY_GROUPS,
  ADMIN_SECTIONS,
  ADMIN_USE_CASE_GROUPS,
  findAdminPrimaryGroup,
  findAdminSection,
} from './adminSections';
import { ADMIN_ONLY_TABS, isRoutableTab } from './navigationTabs';

describe('adminSections — clean admin console structure', () => {
  it('has at most 9 top-level sections', () => {
    expect(ADMIN_SECTIONS.length).toBeLessThanOrEqual(9);
  });

  it('every nav tab is routable and admin-only', () => {
    for (const id of ADMIN_NAV_TAB_IDS) {
      expect(isRoutableTab(id), id).toBe(true);
      expect(ADMIN_ONLY_TABS.has(id), id).toBe(true);
    }
  });

  it('every admin-only tab belongs to a section (no orphan pages)', () => {
    for (const id of ADMIN_ONLY_TABS) expect(findAdminSection(id), id).not.toBeNull();
  });

  it('no tab appears in two sections', () => {
    expect(new Set(ADMIN_NAV_TAB_IDS).size).toBe(ADMIN_NAV_TAB_IDS.length);
  });

  it('organizes every primary-group tool exactly once in its use-case categories', () => {
    for (const group of ADMIN_PRIMARY_GROUPS) {
      const categorized = ADMIN_USE_CASE_GROUPS[group.id].flatMap((category) => category.tabIds);
      expect(new Set(categorized).size, group.id).toBe(categorized.length);
      expect([...categorized].sort(), group.id).toEqual(
        group.childTabs.map((child) => child.tabId).sort()
      );
      for (const child of group.childTabs) {
        expect(isRoutableTab(child.tabId), child.tabId).toBe(true);
        expect(ADMIN_ONLY_TABS.has(child.tabId), child.tabId).toBe(true);
        expect(findAdminPrimaryGroup(child.tabId)?.id, child.tabId).toBe(group.id);
      }
    }
  });

  it('exposes every routable admin view in exactly one primary group', () => {
    const children = ADMIN_PRIMARY_GROUPS.flatMap((group) =>
      group.childTabs.map((child) => child.tabId)
    );
    const hubTabs = new Set(ADMIN_PRIMARY_GROUPS.map((group) => group.tabId));
    const views = [...ADMIN_ONLY_TABS].filter(
      (tab) =>
        tab !== 'admin-overview' &&
        !hubTabs.has(tab as (typeof ADMIN_PRIMARY_GROUPS)[number]['tabId'])
    );
    expect(new Set(children).size).toBe(children.length);
    expect(children.sort()).toEqual(views.sort());
  });

  it('maps legacy and child tabs to their section', () => {
    expect(findAdminSection('provider-keys')?.id).toBe('ai');
    expect(findAdminSection('release-gate')?.id).toBe('deploy');
    expect(findAdminSection('system-audit')?.id).toBe('security');
    expect(findAdminSection('compute-fleet')?.id).toBe('agents');
    expect(findAdminSection('chat')).toBeNull();
    expect(findAdminSection(undefined)).toBeNull();
  });
});
