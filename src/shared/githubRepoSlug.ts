// বাংলা মন্তব্য: GitHub repo slug যাচাই — src/shared/serverSecurity.ts ও
// functions/_lib/edge/http.ts উভয়ের একমাত্র উৎস (#2238, #2230 Phase 0 dedup)।

export function isSafeGitHubRepoSlug(repo: string): boolean {
  const trimmed = String(repo || '').trim();
  if (!trimmed || trimmed.includes('..')) return false;
  return /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(trimmed);
}
