/**
 * বাংলা মন্তব্য: **GitHub রিপো মেটাডেটা — শূন্য ইনপুট, স্বয়ংক্রিয় অনুমান।**
 *
 * WHY (user-reported confusion)
 *   "Add GitHub Project" মডেলে ব্যবহারকারীকে ৫টি জিনিস হাতে লিখতে হতো:
 *   project name, repo URL, default branch, **primary language**, description।
 *   কিন্তু GitHub-এর `/repos/{owner}/{repo}` একই তথ্য নিজেই দেয় (language, default_branch,
 *   description, stars, open_issues, pushed_at)। "TypeScript" ডিফল্ট মানটা আরও বিভ্রান্তিকর —
 *   Python রিপো জোড়া লাগলেও কার্ডে "TypeScript" দেখাত।
 *
 * এই মডিউলটি pure (কোনো fetch/ব্রাউজার নেই): URL/পাথ থেকে সংখ্যা বের করা, GitHub-এর JSON
 * রেসপন্স নরমালাইজ, ভাষা অনুমান (ফাইল-এক্সটেনশন থেকে), ব্রাঞ্চ অনুমান, আর UI-তে দেখানোর
 * জন্য সংক্ষিপ্ত "গৃহীত তথ্য" সারাংশ তৈরি করে। সার্ভার (/api/v1/projects) এবং ক্লায়েন্ট —
 * দুটোই একই নিয়ম ব্যবহার করতে পারে।
 */

/** GitHub-এর `/repos/:owner/:repo` থেকে দরকারি কয়েকটি ফিল্ড (অন্যান্য উপেক্ষিত)। */
export interface GitHubRepoSnapshotInput {
  name?: string | null;
  full_name?: string | null;
  description?: string | null;
  default_branch?: string | null;
  language?: string | null;
  stargazers_count?: number | null;
  forks_count?: number | null;
  open_issues_count?: number | null;
  private?: boolean | null;
  archived?: boolean | null;
  disabled?: boolean | null;
  pushed_at?: string | null;
  updated_at?: string | null;
  homepage?: string | null;
  topics?: string[] | null;
  license?: { spdx_id?: string | null; name?: string | null } | null;
  owner?: { login?: string | null } | null;
}

/** ক্লায়েন্ট/সার্ভার দুই জায়গাতেই ব্যবহারযোগ্য নরমালাইজড মেটাডেটা। */
export interface RepoMetadata {
  name: string;
  fullName: string;
  owner: string;
  description: string;
  defaultBranch: string;
  /** GitHub-এর অনুমান করা primary language; অজানা হলে ''. */
  language: string;
  stars: number;
  forks: number;
  openIssues: number;
  isPrivate: boolean;
  isArchived: boolean;
  isDisabled: boolean;
  pushedAt: number | null;
  /** GitHub API থেকে পাওয়া গেছে কি না (false = কোনো নেটওয়ার্ক কল ছাড়াই fallback)। */
  fromGitHub: boolean;
}

/** রিপো URL/পাথ থেকে owner+repo বের করার সরল সংস্করণ (projectRepoUtils-এর উপর নির্ভর নয়)। */
export function splitRepoSlug(
  input: string | null | undefined
): { owner: string; repo: string } | null {
  const raw = String(input || '')
    .trim()
    .replace(/^git@github\.com:/i, '')
    .replace(/^(?:https?:\/\/)?(?:www\.)?github\.com\//i, '')
    .replace(/\.git$/i, '');
  if (!raw) return null;
  const parts = raw.split('/').filter(Boolean);
  if (parts.length < 2) return null;
  const owner = parts[0];
  const repo = parts[1];
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(owner) || !/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(repo)) {
    return null;
  }
  if (owner.includes('..') || repo.includes('..')) return null;
  return { owner, repo };
}

/** `/owner/repo` বা পূর্ণ URL — যেকোনো রূপ থেকে ক্যানোনিক্যাল ওয়েব URL। */
export function canonicalRepoUrl(input: string | null | undefined): string | null {
  const slug = splitRepoSlug(input);
  return slug ? `https://github.com/${slug.owner}/${slug.repo}` : null;
}

/**
 * বাংলা মন্তব্য: ব্যবহারকারী GitHub থেকে যা-ই কপি করুন — `https://...`, ssh (`git@github.com:o/r`),
 * `.git` সাফিক্স, বা প্লেইন `github.com/o/r` — সবই বৈধ ধরতে হবে। ডেভেলপাররা সাধারণত
 * `git remote get-url origin`-এর ssh ফর্মটাই পেস্ট করেন, তাই শুধু https:// ম্যাচ করলে
 * ফর্ম চুপচাপ কিছুই করত না (নিজেদের করা বাগ, টেস্টে ধরা পড়েছে)।
 */
export function looksLikeGitHubRepoUrl(input: string | null | undefined): boolean {
  return splitRepoSlug(input) !== null;
}

/** ফাইল এক্সটেনশন → ভাষা। GitHub API পাওয়া না গেলে এটাই fallback। */
const EXTENSION_LANGUAGE: Record<string, string> = {
  ts: 'TypeScript',
  tsx: 'TypeScript',
  js: 'JavaScript',
  jsx: 'JavaScript',
  mjs: 'JavaScript',
  cjs: 'JavaScript',
  py: 'Python',
  rb: 'Ruby',
  go: 'Go',
  rs: 'Rust',
  java: 'Java',
  kt: 'Kotlin',
  swift: 'Swift',
  php: 'PHP',
  cs: 'C#',
  cpp: 'C++',
  cc: 'C++',
  c: 'C',
  h: 'C',
  hpp: 'C++',
  dart: 'Dart',
  ex: 'Elixir',
  exs: 'Elixir',
  scala: 'Scala',
  sh: 'Shell',
  bash: 'Shell',
  sql: 'SQL',
  html: 'HTML',
  css: 'CSS',
  scss: 'SCSS',
  vue: 'Vue',
  svelte: 'Svelte',
  lua: 'Lua',
  r: 'R',
  pl: 'Perl',
  hs: 'Haskell',
  zig: 'Zig',
  nim: 'Nim',
  clj: 'Clojure',
  md: 'Markdown',
};

/** ফাইল নাম/পাথের তালিকা থেকে সবচেয়ে সম্ভাব্য প্রাথমিক ভাষা অনুমান করে। */
export function inferLanguageFromFilenames(
  filenames: readonly string[] | null | undefined
): string {
  const counts = new Map<string, number>();
  for (const raw of filenames || []) {
    const name = String(raw || '')
      .trim()
      .toLowerCase();
    if (!name || name.endsWith('/')) continue;
    const base = name.split('/').pop() || '';
    if (base.startsWith('.')) continue; // dotfiles (config, not primary language)
    if (base === 'package.json' || base === 'tsconfig.json') continue;
    const ext = base.includes('.') ? base.split('.').pop() || '' : '';
    const lang = EXTENSION_LANGUAGE[ext];
    if (!lang || lang === 'Markdown') continue;
    counts.set(lang, (counts.get(lang) || 0) + 1);
  }
  let best = '';
  let bestCount = 0;
  for (const [lang, count] of counts) {
    if (count > bestCount) {
      best = lang;
      bestCount = count;
    }
  }
  return best;
}

export interface RepoLanguageShare {
  language: string;
  percent: number;
}

/**
 * GitHub `/languages` রেসপন্স (byte-count ম্যাপ) → শতাংশ তালিকা (নামানো)।
 * `bytes` ০ বা invalid হলে খালি তালিকা।
 */
export function summarizeLanguageBytes(
  languageBytes: Record<string, number> | null | undefined,
  limit = 4
): RepoLanguageShare[] {
  const entries = Object.entries(languageBytes || {}).filter(
    ([name, bytes]) => name && Number.isFinite(bytes) && (bytes as number) > 0
  ) as Array<[string, number]>;
  if (entries.length === 0) return [];
  const total = entries.reduce((sum, [, bytes]) => sum + bytes, 0);
  if (total <= 0) return [];
  return entries
    .sort((a, b) => b[1] - a[1])
    .slice(0, Math.max(1, limit))
    .map(([language, bytes]) => ({
      language,
      percent: Math.round((bytes / total) * 1000) / 10,
    }));
}

/**
 * GitHub API-এর JSON → নরমালাইজড মেটাডেটা। API ব্যর্থ হলে (null) URL থেকেই নাম/শাখার
 * যুক্তিসঙ্গত অনুমান দেয় — ব্যবহারকারীকে হাতে লিখতে হয় না।
 */
export function normalizeRepoMetadata(params: {
  repoUrl: string;
  snapshot?: GitHubRepoSnapshotInput | null;
  /** `snapshot` না থাকলে ফাইল-তালিকা থেকে ভাষা অনুমান (ঐচ্ছিক)। */
  filenames?: readonly string[] | null;
}): RepoMetadata {
  const slug = splitRepoSlug(params.repoUrl);
  const snap = params.snapshot || null;
  const snapshotName = typeof snap?.name === 'string' ? snap.name.trim() : '';
  const snapshotFullName = typeof snap?.full_name === 'string' ? snap.full_name.trim() : '';
  const snapshotOwner = typeof snap?.owner?.login === 'string' ? snap.owner.login.trim() : '';

  const repo = slug?.repo || snapshotName || snapshotFullName.split('/')[1] || '';
  const owner = slug?.owner || snapshotOwner || snapshotFullName.split('/')[0] || '';

  const pushedAtRaw = snap?.pushed_at || snap?.updated_at || null;
  const pushedAt = pushedAtRaw ? Date.parse(pushedAtRaw) : NaN;

  const snapshotLanguage = typeof snap?.language === 'string' ? snap.language.trim() : '';
  const inferredLanguage = snapshotLanguage || inferLanguageFromFilenames(params.filenames) || '';

  return {
    name: snapshotName || repo,
    fullName: snapshotFullName || (owner && repo ? `${owner}/${repo}` : repo),
    owner,
    description: typeof snap?.description === 'string' ? snap.description.trim() : '',
    defaultBranch:
      (typeof snap?.default_branch === 'string' && snap.default_branch.trim()) || 'main',
    language: inferredLanguage,
    stars: Number.isFinite(snap?.stargazers_count)
      ? Math.max(0, snap!.stargazers_count as number)
      : 0,
    forks: Number.isFinite(snap?.forks_count) ? Math.max(0, snap!.forks_count as number) : 0,
    openIssues: Number.isFinite(snap?.open_issues_count)
      ? Math.max(0, snap!.open_issues_count as number)
      : 0,
    isPrivate: Boolean(snap?.private),
    isArchived: Boolean(snap?.archived),
    isDisabled: Boolean(snap?.disabled),
    pushedAt: Number.isFinite(pushedAt) ? pushedAt : null,
    fromGitHub: Boolean(snap),
  };
}

/**
 * ব্যবহারকারীকে দেখানোর জন্য সৎ, সংক্ষিপ্ত সারাংশ: "GitHub থেকে নেওয়া: TypeScript · main ·
 * 12 stars" — বা API পাওয়া না গেলে "নাম/শাখা URL থেকে অনুমান করা হয়েছে"।
 * বিভ্রান্তিকর ডিফল্ট ("TypeScript" সব রিপোতে) এখানে আর নেই।
 */
export function describeAutoFilledRepo(meta: RepoMetadata): string {
  const parts: string[] = [];
  if (meta.language) parts.push(meta.language);
  parts.push(meta.defaultBranch);
  if (meta.stars > 0) parts.push(`${meta.stars} ★`);
  if (meta.isPrivate) parts.push('private');
  if (meta.isArchived) parts.push('archived');
  if (!meta.fromGitHub) {
    return parts.length
      ? `URL থেকে অনুমান: ${parts.join(' · ')} — GitHub metadata এখনো পাওয়া যায়নি।`
      : 'GitHub metadata পাওয়া যায়নি — নাম ও শাখা URL থেকে অনুমান করা হয়েছে।';
  }
  return `GitHub থেকে স্বয়ংক্রিয়: ${parts.join(' · ')}`;
}

/** রিপোর "সারস্বতা" — শেষ পুশ কত দিন আগে (states for the card badge)। */
export function describeRepoFreshness(
  pushedAt: number | null,
  nowMs: number = Date.now()
): 'active' | 'stale' | 'dormant' | 'unknown' {
  if (!pushedAt || !Number.isFinite(pushedAt)) return 'unknown';
  const days = Math.floor((nowMs - pushedAt) / 86_400_000);
  if (days < 0) return 'active'; // clock skew — treat as fresh, never alarm the user
  if (days <= 30) return 'active';
  if (days <= 180) return 'stale';
  return 'dormant';
}

/**
 * বাংলা মন্তব্য: স্কেজুলার ফর্মে "Schedule Title" হাতে লেখার বাধ্যতা ছিল — ব্যবহারকারী URL
 * দিলেও নাম ভাবতে হতো। এখন URL/হোস্ট থেকে পাঠযোগ্য নাম স্বয়ংক্রিয় (title খালি থাকলে tick)।
 */
export function suggestScheduleTitle(targetUrl: string): string {
  const raw = String(targetUrl || '').trim();
  if (!raw) return '';
  try {
    const parsed = new URL(raw);
    const host = parsed.hostname.replace(/^www\./i, '');
    const path = parsed.pathname.replace(/\/+$/, '');
    const tail = path.split('/').filter(Boolean).pop() || '';
    const cleanTail = tail
      .replace(/\.[a-z0-9]{1,5}$/i, '')
      .replace(/[-_]+/g, ' ')
      .trim();
    if (cleanTail) {
      return `${cleanTail.charAt(0).toUpperCase()}${cleanTail.slice(1)} · ${host}`;
    }
    return host;
  } catch {
    return raw.slice(0, 60);
  }
}
