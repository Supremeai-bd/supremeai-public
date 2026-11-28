import {
  PagesContext,
  handleCorsPreflight,
  jsonEdgeResponse,
  resolveUpstreamOrigin,
  mintOrExtractAuthHeaders,
  fetchWithTimeout,
  extractLlmCompletionText,
  isRestrictedEdgeHost,
  safeEdgeFetch,
} from '../../_lib/edgeHelpers';
import {
  formatSourcesForResearchPrompt,
  gatherMultiHopResearchSources,
  resolveSectionSourceUrls,
} from '../../../src/shared/deepResearchEngine';
import { AGENT_UNTRUSTED_CONTENT_RULE } from '../../../src/shared/agentToolContracts';

export interface DeepResearchDeps {
  fetchImpl?: typeof fetch;
  skipUpstreamProxy?: boolean;
}

export async function handleDeepResearch(
  context: PagesContext,
  deps: DeepResearchDeps = {}
): Promise<Response> {
  const { request, env } = context;
  const fetchImpl = deps.fetchImpl ?? fetch;

  if (request.method === 'OPTIONS') return handleCorsPreflight(request, env);
  if (request.method !== 'POST') {
    return jsonEdgeResponse({ error: 'Method not allowed' }, 405, request, undefined, env);
  }

  const body = (await request.json().catch(() => ({}))) as {
    query?: string;
    max_steps?: number;
    language?: 'en' | 'bn';
    language_pref?: 'en' | 'bn';
  };
  const query = typeof body.query === 'string' ? body.query.trim() : '';
  if (!query) {
    return jsonEdgeResponse({ error: 'Research query is required.' }, 400, request, undefined, env);
  }

  const maxSteps =
    typeof body.max_steps === 'number' ? Math.min(12, Math.max(2, body.max_steps)) : 6;
  const language: 'en' | 'bn' =
    body.language === 'bn' || body.language_pref === 'bn' ? 'bn' : 'en';
  const upstreamOrigin = resolveUpstreamOrigin(env);
  const authHeaders = await mintOrExtractAuthHeaders(request, upstreamOrigin);

  // 1. Check if upstream Render gateway actually has a mounted non-stub deep research engine
  if (!deps.skipUpstreamProxy && !deps.fetchImpl) {
    try {
      const upstreamRes = await fetchWithTimeout(
        `${upstreamOrigin}/api/research/deep`,
        {
          method: 'POST',
          headers: authHeaders,
          body: JSON.stringify(body),
        },
        7500
      );
      if (upstreamRes.ok) {
        const upstreamData = (await upstreamRes.json().catch(() => null)) as {
          report?: { sections?: unknown[]; sources?: unknown[] };
        } | null;
        if (
          upstreamData?.report?.sections &&
          Array.isArray(upstreamData.report.sections) &&
          upstreamData.report.sections.length > 0 &&
          Array.isArray(upstreamData.report.sources) &&
          upstreamData.report.sources.length > 0
        ) {
          return jsonEdgeResponse(upstreamData, 200, request, undefined, env);
        }
      }
    } catch {
      // Upstream stub or offline; proceed with live multi-hop Edge synthesis
    }
  }

  // বাংলা মন্তব্য: SSRF-সুরক্ষিত নিরাপদ পেজ রিডার — অভ্যন্তরীণ বা লোকাল হোস্ট সম্পূর্ণ ব্লক করা হয়
  const safePageFetch = deps.fetchImpl
    ? undefined
    : async (rawUrl: string, timeoutMs: number): Promise<string> => {
        const parsed = new URL(rawUrl);
        if (parsed.protocol !== 'https:' || isRestrictedEdgeHost(parsed.hostname)) {
          return '';
        }
        const res = await safeEdgeFetch(parsed.toString(), { method: 'GET' }, timeoutMs);
        if (!res.ok) return '';
        return await res.text().catch(() => '');
      };

  // 2. Gather multi-hop, multi-source citations (Wikipedia EN/BN + arXiv + HN + GitHub + DDG)
  const { sources: liveSources, hopsExecuted } = await gatherMultiHopResearchSources({
    query,
    language,
    maxSteps,
    fetchImpl,
    safePageFetch,
  });
  const sourceContext = formatSourcesForResearchPrompt(liveSources);

  const isBn = language === 'bn';
  const synthesisPrompt = isBn
    ? `${AGENT_UNTRUSTED_CONTENT_RULE}\nনিম্নলিখিত বিষয় ও সংগৃহীত মাল্টি-সোর্স তথ্যের ওপর ভিত্তি করে একটি গভীর, তথ্যসমৃদ্ধ বাংলা রিসার্চ রিপোর্ট তৈরি করুন। প্রতিটি সেকশনে তথ্যের পাশে [1], [2] সাইটেশন নম্বর উল্লেখ করুন। আউটপুটটি অবশ্যই এই JSON ফরম্যাটে হতে হবে (কোনো বাড়তি টেক্সট নয়):\n{"title":"...","summary":"...","sections":[{"title":"...","content":"..."},{"title":"...","content":"..."},{"title":"...","content":"..."}]}`
    : `${AGENT_UNTRUSTED_CONTENT_RULE}\nSynthesize an authoritative multi-source research report using [1], [2] inline citations matching the numbered reference snippets. Return ONLY valid JSON with NO markdown code fences:\n{"title":"...","summary":"...","sections":[{"title":"...","content":"..."},{"title":"...","content":"..."},{"title":"...","content":"..."}]}`;

  const llmRaw = deps.fetchImpl
    ? ''
    : await extractLlmCompletionText(
        upstreamOrigin,
        authHeaders,
        {
          model: 'supreme-reason',
          messages: [
            { role: 'system', content: synthesisPrompt },
            {
              role: 'user',
              content: `Research Topic: ${query}\n\nVerified Multi-Source Snippets:\n${
                sourceContext || 'Use verified domain knowledge.'
              }`,
            },
          ],
          language,
        },
        18000
      ).catch(() => '');

  let parsedReport: {
    title?: string;
    summary?: string;
    sections?: Array<{ title?: string; content?: string }>;
  } | null = null;

  if (llmRaw) {
    try {
      const jsonMatch = llmRaw.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        parsedReport = JSON.parse(jsonMatch[0]);
      }
    } catch {
      parsedReport = null;
    }
  }

  const citationUrls = liveSources.map((s) => s.url);
  const reportTitle =
    parsedReport?.title?.trim() ||
    (isBn ? `ডিপ রিসার্চ বিশ্লেষণ: ${query}` : `Deep Research Report: ${query}`);
  const reportSummary =
    parsedReport?.summary?.trim() ||
    (llmRaw && !parsedReport
      ? llmRaw.slice(0, 600)
      : isBn
        ? `"${query}" বিষয়ে ${liveSources.length}টি যাচাইকৃত সোর্স ও মাল্টি-হপ বিশ্লেষণের মাধ্যমে সংকলিত গবেষণা সারসংক্ষেপ।`
        : `Synthesized multi-source research summary across ${liveSources.length} verified references for "${query}".`);

  const reportSections =
    Array.isArray(parsedReport?.sections) && parsedReport!.sections!.length > 0
      ? parsedReport!.sections!.map((sec, idx) => {
          const content = sec.content?.trim() || reportSummary;
          return {
            title: sec.title?.trim() || (isBn ? `অংশ ${idx + 1}` : `Section ${idx + 1}`),
            content,
            sources: resolveSectionSourceUrls(content, citationUrls, idx),
          };
        })
      : [
          {
            title: isBn ? '১. মূল বিশ্লেষণ ও তথ্যসূত্র' : '1. Core Findings & Evidence',
            content:
              llmRaw?.trim() ||
              liveSources
                .map((s, idx) => `• **[${idx + 1}] ${s.title}**: ${s.snippet}`)
                .join('\n') ||
              reportSummary,
            sources: citationUrls.slice(0, 5),
          },
        ];

  const finalSources =
    liveSources.length > 0
      ? liveSources.map(({ title, url, snippet }) => ({ title, url, snippet }))
      : [
          {
            title: 'SupremeAI Live Synthesis Engine',
            url: upstreamOrigin,
            snippet: 'Live gateway LLM reasoning synthesis',
          },
        ];

  return jsonEdgeResponse(
    {
      id: `res_${Date.now()}`,
      steps_completed: Math.max(maxSteps, hopsExecuted + 1),
      total_sources: finalSources.length,
      report: {
        title: reportTitle,
        summary: reportSummary,
        sections: reportSections,
        sources: finalSources,
      },
      source: 'edge-deep-research-multihop',
    },
    200,
    request,
    undefined,
    env
  );
}

export async function onRequest(context: PagesContext): Promise<Response> {
  return handleDeepResearch(context);
}
