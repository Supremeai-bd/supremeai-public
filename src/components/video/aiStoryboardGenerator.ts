// বাংলা মন্তব্য: এক লাইনের বাংলা বা ইংরেজি আইডিয়া থেকে `/api/chat` এলএলএম ব্যবহার করে সম্পূর্ণ প্রফেশনাল ভিডিও স্টোরিবোর্ড জেনারেটর (অফলাইন স্মার্ট ফলব্যাকসহ)।

import { env } from '../../config/env';
import { getWorkspaceAuthHeaders } from '../../utils/workspaceAuth';
import {
  buildSmartIdeaVideoSpec,
  normalizeVideoSpec,
  parseCodeToVideoSpec,
  SUPREMEAI_CAMPAIGN_SPEC,
  type VideoAspectRatio,
  type VideoProjectSpec,
} from './videoScriptSchema';

export interface AiStoryboardRequest {
  idea: string;
  aspectRatio?: VideoAspectRatio;
  targetDurationSec?: number;
  baseSpec?: VideoProjectSpec;
  signal?: AbortSignal;
}

export interface AiStoryboardResult {
  spec: VideoProjectSpec;
  source: 'ai' | 'smart-template';
  modelUsed?: string;
  notice?: string;
}

const STORYBOARD_SYSTEM_PROMPT = `You are SupremeAI's Broadcast Creative Director & Bangla Copywriter.
Convert the user's video idea into a strict JSON VideoProjectSpec object (no markdown commentary outside JSON).

Rules:
1. Output ONLY valid JSON matching this structure:
{
  "brandName": "SHORT BRAND NAME",
  "campaignTitle": "Campaign Title",
  "sloganPrimary": "SHORT IMPACT LINE",
  "sloganSecondary": "SECONDARY TAGLINE",
  "aspectRatio": "9:16" | "16:9" | "1:1",
  "fps": 30,
  "musicMood": "cinematic" | "corporate" | "calm" | "upbeat",
  "scenes": [
    {
      "id": "scene-1",
      "title": "01. Scene Title",
      "startSec": 0,
      "endSec": 7,
      "visualMode": "product-showcase" | "promo-offer" | "educational-explainer" | "testimonial-quote" | "fragmented-convergence" | "neural-genesis" | "ecosystem-benefits" | "modular-future" | "global-finale",
      "badgeText": "OPTIONAL SHORT BADGE",
      "priceBadge": "OPTIONAL PRICE OR % OFF",
      "headline": "SHORT PUNCHY HEADLINE (2-5 WORDS)",
      "subHeadline": "Short supporting subtitle",
      "keywords": ["POINT 1", "POINT 2", "POINT 3"],
      "ctaPrimary": "OPTIONAL CTA ON FINAL SCENE",
      "ctaSecondary": "OPTIONAL SUB-CTA",
      "voiceoverBn": "স্বাভাবিক, প্রাঞ্জল ও আকর্ষণীয় বাংলা ভয়েসওভার স্ক্রিপ্ট (১-২টি পূর্ণ বাক্য)।",
      "accentHex": "#38bdf8",
      "secondaryHex": "#818cf8",
      "showBrandEmblem": true
    }
  ]
}
2. Create 4 to 5 well-paced scenes (Hook -> Value/Solution -> Proof/Features/Offer -> Call to Action).
3. Every scene MUST have natural, persuasive Bengali script in "voiceoverBn" (unless the user explicitly asks for English voiceover).
4. Pick visualMode and hex colors (#RRGGBB) that fit the industry: e-commerce/product -> "product-showcase" & "promo-offer", courses/tutorials -> "educational-explainer", reviews -> "testimonial-quote", AI/tech/SaaS -> 3D modes ("neural-genesis", "ecosystem-benefits", "global-finale").`;

export function extractJsonObjectFromText(rawText: string): string | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fencedMatch && fencedMatch[1]) {
    return fencedMatch[1].trim();
  }

  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return null;
}

export async function generateStoryboardFromIdea({
  idea,
  aspectRatio,
  targetDurationSec = 28,
  baseSpec = SUPREMEAI_CAMPAIGN_SPEC,
  signal,
}: AiStoryboardRequest): Promise<AiStoryboardResult> {
  const cleanIdea = idea.trim();
  const effectiveBase: VideoProjectSpec = {
    ...baseSpec,
    aspectRatio: aspectRatio || baseSpec.aspectRatio,
  };

  if (!cleanIdea) {
    return {
      spec: normalizeVideoSpec(effectiveBase),
      source: 'smart-template',
      notice: 'খালি আইডিয়ার পরিবর্তে বর্তমান স্টোরিবোর্ড রাখা হয়েছে।',
    };
  }

  try {
    const adminToken =
      typeof sessionStorage !== 'undefined'
        ? sessionStorage.getItem('supremeai_admin_token')
        : null;
    const headers = getWorkspaceAuthHeaders({
      'Content-Type': 'application/json',
      ...(adminToken ? { 'X-Admin-Token': adminToken } : {}),
    });

    const userPrompt = `${STORYBOARD_SYSTEM_PROMPT}\n\nTarget Aspect Ratio: ${
      effectiveBase.aspectRatio
    }\nTarget Total Duration: ~${targetDurationSec} seconds\nUser Idea: ${cleanIdea}`;

    const res = await fetch(`${env.apiBaseUrl}/api/chat`, {
      method: 'POST',
      headers,
      signal,
      body: JSON.stringify({
        model: 'supreme-fast',
        stream: false,
        temperature: 0.55,
        messages: [{ role: 'user', content: userPrompt }],
      }),
    });

    if (res.ok) {
      const payload = (await res.json()) as {
        text?: string;
        response?: string;
        model?: string;
        routeMeta?: { servedModel?: string };
      };
      const rawContent = payload.text || payload.response || '';
      const jsonCandidate = extractJsonObjectFromText(rawContent);
      if (jsonCandidate) {
        const parsed = parseCodeToVideoSpec(jsonCandidate);
        if (parsed.spec && parsed.spec.scenes.length > 0) {
          const merged: VideoProjectSpec = normalizeVideoSpec({
            ...parsed.spec,
            aspectRatio: aspectRatio || parsed.spec.aspectRatio || effectiveBase.aspectRatio,
            brandLogoDataUrl: effectiveBase.brandLogoDataUrl,
            voicePreset: effectiveBase.voicePreset,
            voiceSpeed: effectiveBase.voiceSpeed,
            subtitleMode: effectiveBase.subtitleMode,
            autoFitVoiceDuration: effectiveBase.autoFitVoiceDuration,
          });
          return {
            spec: merged,
            source: 'ai',
            modelUsed: payload.routeMeta?.servedModel || payload.model || 'supreme-fast',
          };
        }
      }
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    // AI endpoint অনুপলব্ধ হলে স্মার্ট লোকাল স্টোরিবোর্ড ইঞ্জিন তাৎক্ষণিক কাজ করবে।
  }

  const fallbackSpec = buildSmartIdeaVideoSpec(cleanIdea, effectiveBase);
  return {
    spec: fallbackSpec,
    source: 'smart-template',
    notice:
      'স্মার্ট টেমপ্লেট ইঞ্জিন দিয়ে বাংলা স্টোরিবোর্ড তৈরি হয়েছে (AI সার্ভার কী সংযুক্ত থাকলে আরও কাস্টম স্ক্রিপ্ট তৈরি হবে)।',
  };
}
