/**
 * বাংলা মন্তব্য (#1282): `packages/contracts/*.json` থেকে derived catalog constants-এর
 * একক উৎস (SSOT)। Web (`src/shared/platformCatalog.ts`) এই মডিউল সরাসরি import করে।
 * VS Code Extension `tsc` build (rootDir=src) প্যাকেজের বাইরে থেকে import করতে পারে
 * না, তাই `npm run version:sync` এই ফাইলের byte-identical twin
 * `packages/vscode-extension/src/contracts/catalog.ts`-এ কপি করে; drift হলে
 * `version:sync --check` ও `contract:verify` CI-তে লাল হয়।
 */

export interface ContractRoleInput {
  id: string;
  name: string;
  badge: string;
  tagline: string;
  description: string;
  suggestedModel: string;
  systemInstruction: string;
  quickPrompts: string[];
}

export type ContractThemeMode = 'system' | 'light' | 'dark';

export function resolveDefaultModelId(modelsContract: { defaultModelId?: string | null }): string {
  return modelsContract.defaultModelId || 'supreme-core';
}

export function resolveDefaultRoleId(rolesContract: { defaultRoleId?: string | null }): string {
  return rolesContract.defaultRoleId || 'supreme-general';
}

export function mapContractRoles<S extends string>(
  roles: readonly ContractRoleInput[],
  normalizeSuggestedModel: (suggestedModel: string) => S
): Array<Omit<ContractRoleInput, 'suggestedModel'> & { suggestedModel: S }> {
  return roles.map((r) => ({
    id: r.id,
    name: r.name,
    badge: r.badge,
    tagline: r.tagline,
    description: r.description,
    suggestedModel: normalizeSuggestedModel(r.suggestedModel),
    systemInstruction: r.systemInstruction,
    quickPrompts: [...r.quickPrompts],
  }));
}

export function contractThemeIds(themes: readonly { id: string }[]): string[] {
  return themes.map((p) => p.id);
}

export function resolveDefaultLiveThemeId(
  themes: readonly { id: string }[],
  fallback = 'alpine-dunes'
): string {
  return themes[0]?.id || fallback;
}
