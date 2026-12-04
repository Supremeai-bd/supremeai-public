import type { Express, Request, Response } from 'express';
import { GoogleGenAI, Type } from '@google/genai';
import { routeRateLimit } from '../routeRateLimit';
import { registerAgentExecuteRoutes } from './agentExecute';
import {
  collectSttProviderKeys,
  executeSttProviderCascade,
  normalizeAudioInput,
} from '../../shared/audioTranscription';

/**
 * AI Media & Intent — `POST /api/transcribe` + `POST /api/avatar/analyze-face` +
 * `POST /api/intent/analyze`
 *
 * (`POST /api/chat/title` এখন unified Hono route — `src/api/routes/chatTitle.ts`;
 *  Node ও Edge দুই রানটাইমে একই কপি। docs/HONO_MIGRATION.md দেখো।)
 *
 * WHY THIS FILE EXISTS
 *   AI-powered endpoints (transcribe, face-trait extraction, intent
 *   orchestration) lived inline in `server.ts` (~400 lines).
 *   Cohesive (all are stateless Gemini calls with similar auth/WAF guards)
 *   and have no other consumer. Moving them keeps the monolith shrinking.
 *
 * CONTRACT WITH server.ts
 *   - The remaining 3 POST handlers are OWNED here (no other route reads their state).
 *   - `isIpBlocked` + `platformConfig` injected via ctx (closures over WAF +
 *     maintenance flag).
 *   - `GoogleGenAI`, `Type` imported directly.
 */

export interface MediaContext {
  isIpBlocked: (req: Request) => boolean;
  get platformConfig(): { maintenanceMode: boolean; maintenanceMessage?: string };
  resolveAuthenticatedEmail?: (req: Request) => Promise<string | null>;
  safeFetchWithRedirectCheck?: (
    initialUrl: string | URL,
    init?: RequestInit,
    isLocalRelative?: boolean,
    maxRedirects?: number
  ) => Promise<globalThis.Response>;
}

export function registerMediaRoutes(app: Express, ctx: MediaContext): void {
  // বাংলা মন্তব্য: সকল মিডিয়া ও ইন্টেন্ট LLM এন্ডপয়েন্টে প্রতি মিনিটে IP ভিত্তিক রেট-লিমিট যুক্ত করা হয়েছে
  const mediaRateLimit = routeRateLimit(60);

  // বাংলা মন্তব্য: ভয়েস মেসেজ ট্রান্সক্রিপশন ক্যাসকেড (Groq Whisper -> OpenAI Whisper -> Gemini Flash)
  app.post('/api/transcribe', mediaRateLimit, async (req: Request, res: Response) => {
    try {
      if (ctx.isIpBlocked(req)) {
        res.status(403).json({ error: 'Request rejected by platform WAF IP blacklist.' });
        return;
      }

      if (ctx.platformConfig.maintenanceMode) {
        res.status(503).json({
          error:
            ctx.platformConfig.maintenanceMessage || 'Platform is currently in maintenance mode.',
        });
        return;
      }

      const rawData = typeof req.body?.audioData === 'string' ? req.body.audioData : '';
      if (!rawData.trim()) {
        res.status(400).json({ error: 'Audio payload is required for transcription.' });
        return;
      }

      const rawEnv = process.env as Record<string, string | undefined>;
      const filteredEnv: Record<string, string | undefined> = { ...rawEnv };
      if (filteredEnv.GEMINI_API_KEY === 'MY_GEMINI_API_KEY') {
        delete filteredEnv.GEMINI_API_KEY;
      }

      const keys = collectSttProviderKeys(filteredEnv);
      if (
        keys.groqKeys.length === 0 &&
        keys.openaiKeys.length === 0 &&
        keys.geminiKeys.length === 0
      ) {
        res.status(503).json({
          error:
            'Speech-to-text provider key is not configured. Configure GROQ_API_KEY, OPENAI_API_KEY, or GEMINI_API_KEY.',
        });
        return;
      }

      const normalized = normalizeAudioInput(rawData, req.body?.mimeType);
      if (!normalized.ok) {
        res.status(normalized.status).json({ error: normalized.error });
        return;
      }

      const language =
        typeof req.body?.language === 'string' ? req.body.language.trim() : undefined;
      const startMs = Date.now();
      const outcome = await executeSttProviderCascade({
        audio: normalized.value,
        keys,
        language,
      });

      if (!outcome.ok) {
        res.status(outcome.status).json({ error: outcome.error });
        return;
      }

      res.json({
        transcript: outcome.transcript,
        model: outcome.model,
        source: outcome.source,
        latencyMs: Date.now() - startMs,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Audio transcription failed.';
      console.error('Error in /api/transcribe:', err);
      res.status(502).json({ error: msg });
    }
  });

  // Intelligent Face Detection & Trait Extraction for Custom 3D Avatar Matching (gemini-2.5-pro)
  app.post('/api/avatar/analyze-face', mediaRateLimit, async (req: Request, res: Response) => {
    try {
      if (ctx.isIpBlocked(req)) {
        res.status(403).json({ error: 'Request rejected by platform WAF IP blacklist.' });
        return;
      }
      if (ctx.platformConfig.maintenanceMode) {
        res.status(503).json({
          error:
            ctx.platformConfig.maintenanceMessage || 'Platform is currently in maintenance mode.',
        });
        return;
      }
      const rawData = typeof req.body?.imageData === 'string' ? req.body.imageData.trim() : '';
      const rawMimeType = typeof req.body?.mimeType === 'string' ? req.body.mimeType : 'image/jpeg';
      const base64Image = (rawData.includes(',') ? rawData.split(',')[1] : rawData).trim();
      const cleanMime = (rawMimeType.split(';')[0].trim() || 'image/jpeg').toLowerCase();
      if (!base64Image) {
        res.status(400).json({ error: 'imageData is required.' });
        return;
      }
      if (!cleanMime.startsWith('image/')) {
        res.status(400).json({ error: 'mimeType must be an image/* type.' });
        return;
      }

      const activeApiKey = process.env.GEMINI_API_KEY?.trim() || '';
      if (!activeApiKey || activeApiKey === 'MY_GEMINI_API_KEY') {
        res.json({ fallback: true, faceFound: false });
        return;
      }

      const ai = new GoogleGenAI({
        apiKey: activeApiKey,
        httpOptions: {
          apiVersion: 'v1beta',
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const response = await ai.models.generateContent({
        model: 'gemini-2.5-pro',
        contents: {
          parts: [
            {
              inlineData: {
                mimeType: cleanMime,
                data: base64Image,
              },
            },
            {
              text: 'Locate the primary human face in this image (even if full-body or wide shot). Return normalized 0..1 bounding box coordinates covering ONLY the head/face from top of forehead/hairline to bottom of chin and ear-to-ear (exclude torso, legs, and background). Also extract natural skin hex, hair hex, eye iris hex, lip hex, gender silhouette cue (female or male), hair length style (short, medium, or long), and whether eyeglasses are worn.',
            },
          ],
        },
        config: {
          thinkingConfig: { thinkingBudget: 128 },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              faceFound: { type: Type.BOOLEAN },
              faceBox: {
                type: Type.OBJECT,
                properties: {
                  x: { type: Type.NUMBER },
                  y: { type: Type.NUMBER },
                  width: { type: Type.NUMBER },
                  height: { type: Type.NUMBER },
                },
              },
              skinHex: { type: Type.STRING },
              hairHex: { type: Type.STRING },
              eyeHex: { type: Type.STRING },
              lipHex: { type: Type.STRING },
              genderCue: { type: Type.STRING },
              hairStyle: { type: Type.STRING },
              hasGlasses: { type: Type.BOOLEAN },
            },
          },
        },
      });

      const rawText = (response.text || '{}').trim();
      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(rawText);
      } catch {
        parsed = {};
      }

      res.json({
        fallback: false,
        faceFound: Boolean(parsed.faceFound),
        faceBox: parsed.faceBox || null,
        skinHex: typeof parsed.skinHex === 'string' ? parsed.skinHex : undefined,
        hairHex: typeof parsed.hairHex === 'string' ? parsed.hairHex : undefined,
        eyeHex: typeof parsed.eyeHex === 'string' ? parsed.eyeHex : undefined,
        lipHex: typeof parsed.lipHex === 'string' ? parsed.lipHex : undefined,
        genderCue: parsed.genderCue === 'female' ? 'female' : 'male',
        hairStyle:
          parsed.hairStyle === 'long' || parsed.hairStyle === 'medium' ? parsed.hairStyle : 'short',
        hasGlasses: Boolean(parsed.hasGlasses),
      });
    } catch (err: unknown) {
      console.warn('Face analysis fallback triggered:', err instanceof Error ? err.message : err);
      res.json({ fallback: true, faceFound: false });
    }
  });

  // Semantic Intent Orchestrator (English + Bengali + Banglish understanding, auto-routing, clarification & actions)
  app.post('/api/intent/analyze', mediaRateLimit, async (req: Request, res: Response) => {
    try {
      if (ctx.isIpBlocked(req)) {
        res.status(403).json({ error: 'Request rejected by platform WAF IP blacklist.' });
        return;
      }
      if (ctx.platformConfig.maintenanceMode) {
        res.status(503).json({
          error:
            ctx.platformConfig.maintenanceMessage || 'Platform is currently in maintenance mode.',
        });
        return;
      }

      const rawPrompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
      const hasAttachment = Boolean(req.body?.hasAttachment);
      const isAdmin = Boolean(req.body?.isAdmin);
      const recentContext = Array.isArray(req.body?.recentTurns)
        ? (req.body.recentTurns as unknown[])
            .slice(-4)
            .filter((t): t is { role?: string; content?: string } =>
              Boolean(t && typeof t === 'object')
            )
            .map((t) => `${t.role || 'user'}: ${String(t.content || '').slice(0, 220)}`)
            .join('\n')
        : '';
      const memorySummary =
        typeof req.body?.memorySummary === 'string' ? req.body.memorySummary.slice(0, 400) : '';

      if (!rawPrompt) {
        res.status(400).json({ error: 'prompt is required' });
        return;
      }

      const activeApiKey = process.env.GEMINI_API_KEY?.trim() || '';
      if (!activeApiKey || activeApiKey === 'MY_GEMINI_API_KEY') {
        res.json({ source: 'heuristic' });
        return;
      }

      const ai = new GoogleGenAI({
        apiKey: activeApiKey,
        httpOptions: {
          apiVersion: 'v1beta',
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });

      const response = await ai.models.generateContent({
        model: 'gemini-2.5-pro',
        contents: [
          memorySummary ? `User Profile Memory:\n${memorySummary}` : '',
          recentContext ? `Recent Conversation:\n${recentContext}` : '',
          `Has Attachment: ${hasAttachment ? 'yes' : 'no'}`,
          `User Is Admin: ${isAdmin ? 'yes' : 'no'}`,
          `Current User Request:\n${rawPrompt.slice(0, 1200)}`,
        ]
          .filter(Boolean)
          .join('\n\n'),
        config: {
          thinkingConfig: { thinkingBudget: 128 },
          responseMimeType: 'application/json',
          systemInstruction: `You are SupremeAI's zero-friction Intent Orchestrator. Understand English, Bengali (বাংলা), and Banglish seamlessly.
Decide what the user truly wants so they NEVER need to manually choose models, toggles, or dashboard tabs.

Rules:
1. dashboardAction: set ONLY when the user is explicitly asking to control the app UI/settings/view (e.g. "dark mode on koro" -> toggle_dark_mode, "light theme dao" -> toggle_light_mode, "show usage/plan" -> open_usage, "open settings" -> open_settings, "open knowledge/files" -> open_knowledge, "show chat history" -> open_history, "turn on voice mode" -> toggle_voice, or admin ops like "check server health" -> open_admin_health, "check ai gateway/models" -> open_admin_ai, "show customers/security" -> open_admin_security, "open github pipeline/releases" -> open_admin_releases). Otherwise "none".
2. needsClarification: set true ONLY when the user makes a very vague, underspecified build/planning request with zero concrete details (like "build an app", "ekta website banao", "make a dashboard", "ekta business plan dao") AND there is no recent context answering it AND hasAttachment is false. Keep clarificationQuestion to 1 short sentence and clarificationOptions to 3-4 crisp clickable options in the SAME language the user wrote in (Bangla/Banglish/English). For normal questions, specific requests, greetings, or dashboard actions, ALWAYS set needsClarification = false.
3. autoOpenDockTab: "preview" for UI/app/website creation, "code" for code/script tasks, "browser" for browsing a URL, "schedule" for recurring reminders/schedules, otherwise "none".
4. planSummary: short clean human phrase separated by " · " (e.g. "App Builder · Live Preview" or "Live Web Search · Fast Answer" or "Deep Reasoning · Analysis"). No emojis, no technical jargon.`,
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              primaryGoal: {
                type: Type.STRING,
                enum: [
                  'chat',
                  'build_app',
                  'deep_research',
                  'live_web',
                  'file_analysis',
                  'schedule_task',
                  'dashboard_action',
                ],
              },
              recommendedModelId: {
                type: Type.STRING,
                enum: [
                  'supreme-spark',
                  'supreme-core',
                  'supreme-deep',
                  'supreme-reason',
                  'supremeai-web',
                ],
              },
              recommendedThinkingLevel: {
                type: Type.STRING,
                enum: ['LOW', 'MEDIUM', 'HIGH', 'XHIGH'],
              },
              enableSearchGrounding: { type: Type.BOOLEAN },
              enableDeepResearch: { type: Type.BOOLEAN },
              enableProjectBuilder: { type: Type.BOOLEAN },
              autoOpenDockTab: {
                type: Type.STRING,
                enum: ['none', 'preview', 'code', 'browser', 'schedule'],
              },
              dashboardAction: {
                type: Type.STRING,
                enum: [
                  'none',
                  'toggle_dark_mode',
                  'toggle_light_mode',
                  'open_usage',
                  'open_settings',
                  'open_knowledge',
                  'open_history',
                  'open_admin_health',
                  'open_admin_ai',
                  'open_admin_security',
                  'open_admin_releases',
                  'toggle_voice',
                ],
              },
              needsClarification: { type: Type.BOOLEAN },
              clarificationQuestion: { type: Type.STRING },
              clarificationOptions: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              planSummary: { type: Type.STRING },
              inferredLanguage: {
                type: Type.STRING,
                enum: ['en', 'bn', 'banglish'],
              },
              inferredTopic: { type: Type.STRING },
            },
            required: [
              'primaryGoal',
              'recommendedModelId',
              'recommendedThinkingLevel',
              'enableSearchGrounding',
              'enableDeepResearch',
              'enableProjectBuilder',
              'autoOpenDockTab',
              'dashboardAction',
              'needsClarification',
              'planSummary',
              'inferredLanguage',
            ],
          },
        },
      });

      const parsed = JSON.parse((response.text || '{}').trim());
      res.json({ source: 'gemini', intent: parsed });
    } catch (err: unknown) {
      console.warn('Semantic intent analyze fallback:', err instanceof Error ? err.message : err);
      res.json({ source: 'heuristic' });
    }
  });

  registerAgentExecuteRoutes(app, {
    isIpBlocked: ctx.isIpBlocked,
    resolveAuthenticatedEmail: ctx.resolveAuthenticatedEmail,
    safeFetchWithRedirectCheck: ctx.safeFetchWithRedirectCheck,
  });
}
