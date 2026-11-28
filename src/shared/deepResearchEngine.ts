/**
 * বাংলা মন্তব্য: মাল্টি-হপ ও মাল্টি-সোর্স ডিপ রিসার্চ ইঞ্জিন ($0 খরচ, Single Source of Logic)।
 * শুধু Wikipedia-এর ৪টি স্নিপেটের সীমাবদ্ধতা দূর করে Wikipedia (EN + BN), arXiv, HackerNews Algolia,
 * GitHub Search এবং DuckDuckGo Instant Answer থেকে সমান্তরালভাবে তথ্য সংগ্রহ, ডুপ্লিকেট ছাঁটাই,
 * SSRF-সুরক্ষিত ফুল-পেজ রিডিং এবং সাইটেশন ম্যাপিং সম্পন্ন করে।
 */

import { wrapUntrustedWebContent } from './agentToolContracts';
import { extractReadablePageSnippet } from './scheduleExecution';

export interface ResearchSourceItem {
  title: string;
  url: string;
  snippet: string;
  provider?: 'wikipedia' | 'wikipedia-bn' | 'arxiv' | 'hackernews' | 'github' | 'duckduckgo' | 'web';
}

export interface GatherResearchOptions {
  query: string;
  language?: 'en' | 'bn';
  maxSteps?: number;
  fetchImpl?: typeof fetch;
  /**
   * Optional SSRF-hardened reader for crawling discovered external HTTPS pages
   * to enrich short snippets with full readable excerpts.
   */
  safePageFetch?: (url: string, timeoutMs: number) => Promise<string>;
}

const BENGALI_CHAR_RE = /[\u0980-\u09FF]/;
const TECH_OR_CODE_QUERY_RE =
  /\b(ai|llm|agent|model|framework|library|sdk|api|python|rust|typescript|javascript|react|nextjs|vite|tauri|supabase|cloudflare|docker|kubernetes|database|sql|vector|rag|mcp|github|open[\s-]?source|benchmark|compiler|algorithm|security|architecture)\b/i;

const HTML_ENTITY_MAP: Record<string, string> = {
  nbsp: ' ',
  quot: '"',
  '#39': "'",
  apos: "'",
  lt: '<',
  gt: '>',
  amp: '&',
};

function stripHtmlTags(raw: string): string {
  return String(raw || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(nbsp|quot|#39|apos|lt|gt|amp);/gi, (_, entity: string) => {
      return HTML_ENTITY_MAP[entity.toLowerCase()] ?? '';
    })
    .replace(/\s+/g, ' ')
    .trim();
}

async function timedJsonFetch(
  fetchImpl: typeof fetch,
  url: string,
  headers: Record<string, string>,
  timeoutMs: number
): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      method: 'GET',
      headers,
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return await res.json().catch(() => null);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function timedTextFetch(
  fetchImpl: typeof fetch,
  url: string,
  headers: Record<string, string>,
  timeoutMs: number
): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      method: 'GET',
      headers,
      signal: controller.signal,
    });
    if (!res.ok) return '';
    return await res.text().catch(() => '');
  } catch {
    return '';
  } finally {
    clearTimeout(timer);
  }
}

/**
 * বাংলা মন্তব্য: জটিল প্রশ্নকে একাধিক ফোকাসড সাব-কোয়েরিতে ভাগ করে (যেমন "X vs Y", বাংলা ও ইংরেজি কীওয়ার্ড)।
 */
export function decomposeResearchQuery(query: string): string[] {
  const clean = String(query || '').replace(/\s+/g, ' ').trim();
  if (!clean) return [];

  const subQueries: string[] = [clean];
  const vsSplit = clean.split(/\s+(?:vs\.?|versus|compared\s+to|বনাম|তুলনা)\s+/i);
  if (vsSplit.length >= 2) {
    for (const part of vsSplit.slice(0, 2)) {
      const trimmed = part.replace(/[?।!]+$/g, '').trim();
      if (trimmed.length >= 3 && !subQueries.includes(trimmed)) {
        subQueries.push(trimmed);
      }
    }
  } else if (clean.length > 56) {
    const clauses = clean
      .split(/\s+(?:and|with|using|for|এবং|ও)\s+/i)
      .map((s) => s.replace(/[?।!]+$/g, '').trim())
      .filter((s) => s.length >= 5);
    if (clauses.length >= 2 && !subQueries.includes(clauses[0])) {
      subQueries.push(clauses[0]);
    }
  }

  return subQueries.slice(0, 3);
}

async function fetchWikipediaSources(
  query: string,
  wikiLang: 'en' | 'bn',
  limit: number,
  fetchImpl: typeof fetch
): Promise<ResearchSourceItem[]> {
  const host = wikiLang === 'bn' ? 'https://bn.wikipedia.org' : 'https://en.wikipedia.org';
  const url = `${host}/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
    query
  )}&srlimit=${limit}&format=json&origin=*`;

  const json = (await timedJsonFetch(
    fetchImpl,
    url,
    {
      Accept: 'application/json',
      'Api-User-Agent': 'SupremeAI-DeepResearch/2.0 (https://supremeai-studio.pages.dev)',
    },
    4200
  )) as { query?: { search?: Array<{ title?: string; snippet?: string }> } } | null;

  const items = Array.isArray(json?.query?.search) ? json.query.search : [];
  const results: ResearchSourceItem[] = [];
  for (const item of items) {
    if (!item?.title) continue;
    const title = String(item.title).trim();
    const snippet = stripHtmlTags(String(item.snippet || ''));
    if (!title) continue;
    results.push({
      title,
      url: `${host}/wiki/${encodeURIComponent(title.replace(/\s+/g, '_'))}`,
      snippet: snippet || title,
      provider: wikiLang === 'bn' ? 'wikipedia-bn' : 'wikipedia',
    });
  }
  return results;
}

async function fetchArxivSources(
  query: string,
  limit: number,
  fetchImpl: typeof fetch
): Promise<ResearchSourceItem[]> {
  const url = `https://export.arxiv.org/api/query?search_query=all:${encodeURIComponent(
    query
  )}&start=0&max_results=${limit}`;
  const xml = await timedTextFetch(
    fetchImpl,
    url,
    {
      Accept: 'application/atom+xml,text/xml',
      'User-Agent': 'SupremeAI-DeepResearch/2.0',
    },
    4500
  );
  if (!xml) return [];

  const entries = xml.match(/<entry>[\s\S]*?<\/entry>/gi) || [];
  const results: ResearchSourceItem[] = [];
  for (const entry of entries.slice(0, limit)) {
    const titleMatch = entry.match(/<title>([\s\S]*?)<\/title>/i);
    const summaryMatch = entry.match(/<summary>([\s\S]*?)<\/summary>/i);
    const idMatch = entry.match(/<id>([\s\S]*?)<\/id>/i);
    const title = stripHtmlTags(titleMatch?.[1] || '');
    const rawId = stripHtmlTags(idMatch?.[1] || '').replace(/^http:\/\//i, 'https://');
    const summary = stripHtmlTags(summaryMatch?.[1] || '').slice(0, 380);
    if (!title || !rawId.startsWith('https://')) continue;
    results.push({
      title: `[arXiv] ${title}`,
      url: rawId,
      snippet: summary || title,
      provider: 'arxiv',
    });
  }
  return results;
}

async function fetchHackerNewsSources(
  query: string,
  limit: number,
  fetchImpl: typeof fetch
): Promise<ResearchSourceItem[]> {
  const url = `https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(
    query
  )}&tags=story&hitsPerPage=${limit}`;
  const json = (await timedJsonFetch(
    fetchImpl,
    url,
    { Accept: 'application/json' },
    3800
  )) as {
    hits?: Array<{
      objectID?: string;
      title?: string;
      url?: string;
      points?: number;
      num_comments?: number;
      story_text?: string;
    }>;
  } | null;

  const hits = Array.isArray(json?.hits) ? json.hits : [];
  const results: ResearchSourceItem[] = [];
  for (const hit of hits.slice(0, limit)) {
    const title = stripHtmlTags(String(hit?.title || ''));
    if (!title) continue;
    const targetUrl =
      typeof hit.url === 'string' && /^https?:\/\//i.test(hit.url)
        ? hit.url
        : `https://news.ycombinator.com/item?id=${encodeURIComponent(String(hit.objectID || ''))}`;
    const storySnippet = stripHtmlTags(String(hit.story_text || '')).slice(0, 280);
    const meta = `HN community signal: ${Number(hit.points || 0)} pts, ${Number(
      hit.num_comments || 0
    )} comments.`;
    results.push({
      title,
      url: targetUrl,
      snippet: storySnippet ? `${storySnippet} (${meta})` : `${title} — ${meta}`,
      provider: 'hackernews',
    });
  }
  return results;
}

async function fetchGitHubRepoSources(
  query: string,
  limit: number,
  fetchImpl: typeof fetch
): Promise<ResearchSourceItem[]> {
  const url = `https://api.github.com/search/repositories?q=${encodeURIComponent(
    query
  )}&sort=stars&order=desc&per_page=${limit}`;
  const json = (await timedJsonFetch(
    fetchImpl,
    url,
    {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'SupremeAI-DeepResearch/2.0',
    },
    4000
  )) as {
    items?: Array<{
      full_name?: string;
      html_url?: string;
      description?: string;
      stargazers_count?: number;
      language?: string;
    }>;
  } | null;

  const items = Array.isArray(json?.items) ? json.items : [];
  const results: ResearchSourceItem[] = [];
  for (const repo of items.slice(0, limit)) {
    if (!repo?.full_name || !repo?.html_url) continue;
    const desc = stripHtmlTags(String(repo.description || '')).slice(0, 280);
    const stars = Number(repo.stargazers_count || 0);
    const lang = repo.language ? ` · ${repo.language}` : '';
    results.push({
      title: `GitHub: ${repo.full_name} (★${stars}${lang})`,
      url: String(repo.html_url),
      snippet: desc || `Open-source repository ${repo.full_name}`,
      provider: 'github',
    });
  }
  return results;
}

async function fetchDuckDuckGoInstantSources(
  query: string,
  limit: number,
  fetchImpl: typeof fetch
): Promise<ResearchSourceItem[]> {
  const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(
    query
  )}&format=json&no_html=1&skip_disambig=1`;
  const json = (await timedJsonFetch(
    fetchImpl,
    url,
    { Accept: 'application/json' },
    3500
  )) as {
    Heading?: string;
    AbstractText?: string;
    AbstractURL?: string;
    RelatedTopics?: Array<{ Text?: string; FirstURL?: string }>;
  } | null;

  if (!json) return [];
  const results: ResearchSourceItem[] = [];
  if (json.AbstractText && json.AbstractURL && /^https?:\/\//i.test(json.AbstractURL)) {
    results.push({
      title: stripHtmlTags(json.Heading || query),
      url: json.AbstractURL,
      snippet: stripHtmlTags(json.AbstractText).slice(0, 380),
      provider: 'duckduckgo',
    });
  }
  const topics = Array.isArray(json.RelatedTopics) ? json.RelatedTopics : [];
  for (const topic of topics) {
    if (results.length >= limit) break;
    if (!topic?.Text || !topic?.FirstURL || !/^https?:\/\//i.test(topic.FirstURL)) continue;
    const cleanText = stripHtmlTags(topic.Text);
    results.push({
      title: cleanText.split(' - ')[0]?.slice(0, 90) || query,
      url: topic.FirstURL,
      snippet: cleanText.slice(0, 320),
      provider: 'duckduckgo',
    });
  }
  return results;
}

function normalizeUrlKey(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    parsed.hash = '';
    return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}${parsed.search}`.toLowerCase();
  } catch {
    return rawUrl.trim().toLowerCase();
  }
}

function scoreSourceRelevance(item: ResearchSourceItem, terms: string[]): number {
  const haystack = `${item.title} ${item.snippet}`.toLowerCase();
  let score = Math.min(3, Math.floor(item.snippet.length / 90));
  for (const term of terms) {
    if (term.length >= 2 && haystack.includes(term)) {
      score += 3;
    }
  }
  if (item.provider === 'arxiv' || item.provider === 'wikipedia' || item.provider === 'wikipedia-bn') {
    score += 1;
  }
  return score;
}

/**
 * বাংলা মন্তব্য: মাল্টি-হপ লাইভ সোর্স গ্যাদারিং — সমান্তরাল ফেচ + ২য় রাউন্ড গ্যাপ ফিলিং + ফুল-পেজ স্নিপেট সমৃদ্ধকরণ।
 */
export async function gatherMultiHopResearchSources(
  options: GatherResearchOptions
): Promise<{ sources: ResearchSourceItem[]; hopsExecuted: number }> {
  const {
    query,
    language = 'en',
    maxSteps = 6,
    fetchImpl = fetch,
    safePageFetch,
  } = options;

  const subQueries = decomposeResearchQuery(query);
  if (subQueries.length === 0) {
    return { sources: [], hopsExecuted: 0 };
  }

  const primaryQuery = subQueries[0];
  const wantsBengali = language === 'bn' || BENGALI_CHAR_RE.test(primaryQuery);
  const isTechTopic = TECH_OR_CODE_QUERY_RE.test(primaryQuery);

  // Hop 1: Parallel multi-engine live retrieval
  const hop1Tasks: Array<Promise<ResearchSourceItem[]>> = [
    fetchWikipediaSources(primaryQuery, 'en', 4, fetchImpl),
    fetchDuckDuckGoInstantSources(primaryQuery, 3, fetchImpl),
    fetchHackerNewsSources(primaryQuery, 3, fetchImpl),
    fetchArxivSources(primaryQuery, isTechTopic ? 3 : 2, fetchImpl),
  ];
  if (wantsBengali) {
    hop1Tasks.push(fetchWikipediaSources(primaryQuery, 'bn', 3, fetchImpl));
  }
  if (isTechTopic) {
    hop1Tasks.push(fetchGitHubRepoSources(primaryQuery, 3, fetchImpl));
  }

  const hop1Batches = await Promise.all(hop1Tasks);
  let hopsExecuted = 1;
  const deduped = new Map<string, ResearchSourceItem>();

  const ingest = (items: ResearchSourceItem[]) => {
    for (const item of items) {
      if (!item.url || !item.title) continue;
      const key = normalizeUrlKey(item.url);
      const existing = deduped.get(key);
      if (!existing || item.snippet.length > existing.snippet.length) {
        deduped.set(key, item);
      }
    }
  };

  for (const batch of hop1Batches) ingest(batch);

  // Hop 2: Sub-query expansion / gap-fill when user requested deeper steps
  if (maxSteps >= 4 && (subQueries.length > 1 || deduped.size < 5)) {
    const secondaryQuery =
      subQueries[1] ||
      `${primaryQuery} ${isTechTopic ? 'architecture benchmark' : 'overview research'}`;
    const hop2Batches = await Promise.all([
      fetchWikipediaSources(secondaryQuery, 'en', 3, fetchImpl),
      isTechTopic
        ? fetchGitHubRepoSources(secondaryQuery, 2, fetchImpl)
        : fetchArxivSources(secondaryQuery, 2, fetchImpl),
    ]);
    for (const batch of hop2Batches) ingest(batch);
    hopsExecuted += 1;
  }

  const queryTerms = primaryQuery
    .toLowerCase()
    .split(/[^a-z0-9\u0980-\u09FF]+/i)
    .filter((w) => w.length >= 3);

  const ranked = Array.from(deduped.values())
    .sort((a, b) => scoreSourceRelevance(b, queryTerms) - scoreSourceRelevance(a, queryTerms))
    .slice(0, 10);

  // Hop 3: Deep page excerpt crawl on top external non-wiki links if safePageFetch is supplied
  if (safePageFetch && maxSteps >= 5 && ranked.length > 0) {
    const crawlCandidates = ranked
      .filter(
        (s) =>
          s.snippet.length < 220 &&
          s.provider !== 'wikipedia' &&
          s.provider !== 'wikipedia-bn' &&
          /^https:\/\//i.test(s.url)
      )
      .slice(0, 2);

    if (crawlCandidates.length > 0) {
      await Promise.all(
        crawlCandidates.map(async (item) => {
          try {
            const rawHtml = await safePageFetch(item.url, 3500);
            const excerpt = extractReadablePageSnippet(rawHtml, 520);
            if (excerpt && excerpt.length > item.snippet.length) {
              item.snippet = excerpt;
            }
          } catch {
            // Keep initial snippet on crawl timeout
          }
        })
      );
      hopsExecuted += 1;
    }
  }

  return { sources: ranked, hopsExecuted };
}

/**
 * বাংলা মন্তব্য: প্রম্পট-ইনজেকশন প্রতিরোধী ফরম্যাটে সব সোর্স LLM-এর জন্য সাজানো।
 */
export function formatSourcesForResearchPrompt(sources: ResearchSourceItem[]): string {
  if (sources.length === 0) return '';
  return sources
    .map((s, idx) =>
      wrapUntrustedWebContent(
        `[${idx + 1}] ${s.title}\nURL: ${s.url}\nExcerpt: ${s.snippet}`,
        s.url
      )
    )
    .join('\n\n');
}

/**
 * বাংলা মন্তব্য: রিপোর্ট সেকশনের ভেতরের `[1]`, `[2]` সাইটেশন ইনডেক্স খুঁজে সঠিক URL ম্যাপিং করে।
 */
export function resolveSectionSourceUrls(
  sectionContent: string,
  allCitationUrls: string[],
  fallbackIndex: number
): string[] {
  if (allCitationUrls.length === 0) return [];
  const matched = new Set<string>();
  const refRegex = /\[(\d{1,2})\]/g;
  let m: RegExpExecArray | null;
  while ((m = refRegex.exec(sectionContent)) !== null) {
    const idx = parseInt(m[1], 10) - 1;
    if (idx >= 0 && idx < allCitationUrls.length) {
      matched.add(allCitationUrls[idx]);
    }
  }
  if (matched.size > 0) {
    return Array.from(matched).slice(0, 4);
  }
  const start = (fallbackIndex * 2) % allCitationUrls.length;
  const fallback = [allCitationUrls[start]];
  if (allCitationUrls.length > 1) {
    fallback.push(allCitationUrls[(start + 1) % allCitationUrls.length]);
  }
  return Array.from(new Set(fallback));
}
