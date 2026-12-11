// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  canonicalRepoUrl,
  describeAutoFilledRepo,
  describeRepoFreshness,
  inferLanguageFromFilenames,
  normalizeRepoMetadata,
  splitRepoSlug,
  suggestScheduleTitle,
  summarizeLanguageBytes,
} from './githubRepoMetadata';

/**
 * বাংলা মন্তব্য: "Add GitHub Project" মডেলের বিভ্রান্তি-ফিক্সের রিগ্রেশন।
 * আগে ব্যবহারকারীকে নাম, শাখা, **primary language**, বর্ণনা — সব হাতে লিখতে হতো, আর
 * language ডিফল্ট ছিল "TypeScript" (Python রিপোতেও ভুল দেখাত)। এখন URL দিলেই সব আসে।
 */

describe('splitRepoSlug', () => {
  it('accepts every URL form a user might paste', () => {
    expect(splitRepoSlug('https://github.com/o/r')).toEqual({ owner: 'o', repo: 'r' });
    expect(splitRepoSlug('https://github.com/o/r.git')).toEqual({ owner: 'o', repo: 'r' });
    expect(splitRepoSlug('git@github.com:o/r.git')).toEqual({ owner: 'o', repo: 'r' });
    expect(splitRepoSlug('github.com/o/r/tree/main/src')).toEqual({ owner: 'o', repo: 'r' });
    expect(splitRepoSlug('o/r')).toEqual({ owner: 'o', repo: 'r' });
  });

  it('rejects garbage, traversal and non-GitHub hosts', () => {
    expect(splitRepoSlug('')).toBeNull();
    expect(splitRepoSlug('https://gitlab.com/o/r')).toBeNull();
    expect(splitRepoSlug('https://github.com/onlyone')).toBeNull();
    expect(splitRepoSlug('https://github.com/../etc')).toBeNull();
    expect(splitRepoSlug('https://github.com/o/..')).toBeNull();
  });

  it('builds a canonical URL for dedupe/display', () => {
    expect(canonicalRepoUrl('git@github.com:o/r.git')).toBe('https://github.com/o/r');
    expect(canonicalRepoUrl('nope')).toBeNull();
  });
});

describe('inferLanguageFromFilenames', () => {
  it('picks the dominant real language, ignoring docs and dotfiles', () => {
    expect(
      inferLanguageFromFilenames([
        'src/app.ts',
        'src/util.ts',
        'src/index.tsx',
        'README.md',
        '.eslintrc',
        'package.json',
        'styles.css',
      ])
    ).toBe('TypeScript');
    expect(inferLanguageFromFilenames(['main.py', 'utils.py', 'requirements.txt'])).toBe('Python');
  });

  it('returns empty when nothing is recognizable (never invents "TypeScript")', () => {
    expect(inferLanguageFromFilenames(['README.md', '.gitignore', 'LICENSE'])).toBe('');
    expect(inferLanguageFromFilenames([])).toBe('');
    expect(inferLanguageFromFilenames(null)).toBe('');
  });
});

describe('summarizeLanguageBytes', () => {
  it('converts byte counts to sorted percentages', () => {
    const shares = summarizeLanguageBytes({ TypeScript: 9000, CSS: 800, Shell: 200 }, 3);
    expect(shares[0]).toEqual({ language: 'TypeScript', percent: 90 });
    expect(shares.map((s) => s.language)).toEqual(['TypeScript', 'CSS', 'Shell']);
    expect(shares.reduce((a, s) => a + s.percent, 0)).toBeCloseTo(100, 1);
  });

  it('is safe for empty/invalid payloads', () => {
    expect(summarizeLanguageBytes(null)).toEqual([]);
    expect(summarizeLanguageBytes({})).toEqual([]);
    expect(summarizeLanguageBytes({ TS: 0 })).toEqual([]);
    expect(summarizeLanguageBytes({ TS: Number.NaN } as unknown as Record<string, number>)).toEqual(
      []
    );
  });
});

describe('normalizeRepoMetadata', () => {
  it('fills name/branch/language from the GitHub snapshot — no manual input', () => {
    // বাংলা মন্তব্য: guard #346 P0.3 — হার্ডকোডেড টাইমস্ট্যাম্প নয়, আপেক্ষিক সময়
    const pushedAtIso = new Date(Date.now() - 8 * 86_400_000).toISOString();
    const meta = normalizeRepoMetadata({
      repoUrl: 'https://github.com/acme/shop',
      snapshot: {
        name: 'shop',
        full_name: 'acme/shop',
        description: 'E-commerce app',
        default_branch: 'develop',
        language: 'Python',
        stargazers_count: 42,
        forks_count: 3,
        open_issues_count: 1,
        pushed_at: pushedAtIso,
        owner: { login: 'acme' },
      },
    });
    expect(meta).toMatchObject({
      name: 'shop',
      fullName: 'acme/shop',
      defaultBranch: 'develop',
      language: 'Python',
      description: 'E-commerce app',
      stars: 42,
      forks: 3,
      openIssues: 1,
      fromGitHub: true,
    });
    expect(meta.pushedAt).toBe(Date.parse(pushedAtIso));
  });

  it('degrades to URL-based guessing when GitHub is unreachable (never blocks the form)', () => {
    const meta = normalizeRepoMetadata({ repoUrl: 'git@github.com:acme/legacy.git' });
    expect(meta.name).toBe('legacy');
    expect(meta.defaultBranch).toBe('main');
    expect(meta.language).toBe(''); // ★ no fake "TypeScript"
    expect(meta.fromGitHub).toBe(false);
  });

  it('can infer language from file names as a second fallback', () => {
    const meta = normalizeRepoMetadata({
      repoUrl: 'https://github.com/acme/scripts',
      filenames: ['a.py', 'b.py', 'c.sh'],
    });
    expect(meta.language).toBe('Python');
  });

  it('clamps absurd numbers instead of trusting them', () => {
    const meta = normalizeRepoMetadata({
      repoUrl: 'https://github.com/o/r',
      snapshot: { stargazers_count: -5, forks_count: Number.NaN },
    });
    expect(meta.stars).toBe(0);
    expect(meta.forks).toBe(0);
  });
});

describe('describeAutoFilledRepo', () => {
  it('says what came from GitHub, and is honest when it only guessed', () => {
    const real = normalizeRepoMetadata({
      repoUrl: 'https://github.com/o/r',
      snapshot: { language: 'Rust', default_branch: 'trunk', stargazers_count: 7 },
    });
    expect(describeAutoFilledRepo(real)).toContain('Rust');
    expect(describeAutoFilledRepo(real)).toContain('trunk');
    expect(describeAutoFilledRepo(real)).toContain('7 ★');

    const guessed = normalizeRepoMetadata({ repoUrl: 'https://github.com/o/r' });
    expect(describeAutoFilledRepo(guessed)).toContain('URL');
  });
});

describe('describeRepoFreshness', () => {
  // বাংলা মন্তব্য: guard #346 P0.3 — fixed wall-clock নয়, সবই এখন থেকে আপেক্ষিক
  const now = Date.now();
  const daysAgo = (days: number) => now - days * 86_400_000;
  it('buckets last-push recency for the project card', () => {
    expect(describeRepoFreshness(daysAgo(4), now)).toBe('active');
    expect(describeRepoFreshness(daysAgo(99), now)).toBe('stale');
    expect(describeRepoFreshness(daysAgo(900), now)).toBe('dormant');
    expect(describeRepoFreshness(null, now)).toBe('unknown');
    // clock skew must never alarm the user
    expect(describeRepoFreshness(daysAgo(-180), now)).toBe('active');
  });
});

describe('suggestScheduleTitle', () => {
  it('derives a readable title so the field is optional', () => {
    expect(suggestScheduleTitle('https://github.com/trending')).toBe('Trending · github.com');
    expect(suggestScheduleTitle('https://news.ycombinator.com/')).toBe('news.ycombinator.com');
    expect(suggestScheduleTitle('https://example.com/blog/latest-posts')).toBe(
      'Latest posts · example.com'
    );
  });

  it('never throws on nonsense input', () => {
    expect(suggestScheduleTitle('')).toBe('');
    expect(suggestScheduleTitle('not a url')).toBe('not a url');
  });
});
