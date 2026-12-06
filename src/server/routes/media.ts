import type { Express, Request, Response } from 'express';
import { GoogleGenAI, Type } from '@google/genai';
import { routeRateLimit } from '../routeRateLimit';
import { registerAgentExecuteRoutes } from './agentExecute';

/**
 * AI Media — `POST /api/avatar/analyze-face`
 *
 * (`POST /api/chat/title`, `POST /api/transcribe` ও `POST /api/intent/analyze` এখন unified
 *  Hono route — `src/api/routes/{chatTitle,media}.ts`; Node ও Edge দুই রানটাইমে একই কপি।
 *  docs/HONO_MIGRATION.md দেখো।)
 *
 * WHY THIS FILE EXISTS
 *   AI-powered endpoints (transcribe, face-trait extraction, intent
 *   orchestration) lived inline in `server.ts` (~400 lines).
 *   Cohesive (all are stateless Gemini calls with similar auth/WAF guards)
 *   and have no other consumer. Moving them keeps the monolith shrinking.
 *
 * CONTRACT WITH server.ts
 *   - The remaining POST handler is OWNED here (no other route reads their state).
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

  registerAgentExecuteRoutes(app, {
    isIpBlocked: ctx.isIpBlocked,
    resolveAuthenticatedEmail: ctx.resolveAuthenticatedEmail,
    safeFetchWithRedirectCheck: ctx.safeFetchWithRedirectCheck,
  });
}
