import {
  PagesContext,
  handleCorsPreflight,
  jsonEdgeResponse,
  resolveUpstreamOrigin,
  fetchWithTimeout,
} from '../../_lib/edgeHelpers';

export async function onRequest(
  context: PagesContext,
  fetchImpl: typeof fetch = fetch
): Promise<Response> {
  const { request, env } = context;
  if (request.method === 'OPTIONS') return handleCorsPreflight(request, env);
  if (request.method !== 'POST') {
    return jsonEdgeResponse({ error: 'Method not allowed' }, 405, request, undefined, env);
  }

  const body = (await request.json().catch(() => ({}))) as {
    imageData?: string;
    mimeType?: string;
  };
  const rawData = typeof body.imageData === 'string' ? body.imageData.trim() : '';
  const rawMimeType =
    typeof body.mimeType === 'string' && body.mimeType.trim() ? body.mimeType.trim() : 'image/jpeg';

  if (!rawData) {
    return jsonEdgeResponse({ error: 'imageData is required.' }, 400, request, undefined, env);
  }

  // 1. Try upstream gateway only if it returns the canonical { faceFound: boolean } contract
  const upstreamOrigin = resolveUpstreamOrigin(env);
  try {
    const authHeader = request.headers.get('Authorization');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    let upstreamRes: Response;
    try {
      upstreamRes = await fetchImpl(`${upstreamOrigin}/api/avatar/analyze-face`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authHeader ? { Authorization: authHeader } : {}),
        },
        body: JSON.stringify({ imageData: rawData, mimeType: rawMimeType }),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
    if (upstreamRes.ok) {
      const upstreamData = (await upstreamRes.json().catch(() => null)) as Record<
        string,
        unknown
      > | null;
      if (upstreamData && typeof upstreamData.faceFound === 'boolean') {
        return jsonEdgeResponse(upstreamData, 200, request, undefined, env);
      }
    }
  } catch {
    // Fall through to Gemini Vision on Edge
  }

  // 2. Analyze via Gemini Vision when GEMINI_API_KEY is bound on Cloudflare Pages
  const geminiKey = env?.GEMINI_API_KEY?.trim();
  if (!geminiKey || geminiKey === 'MY_GEMINI_API_KEY') {
    return jsonEdgeResponse({ fallback: true, faceFound: false }, 200, request, undefined, env);
  }

  const base64Image = rawData.includes(',') ? rawData.split(',')[1] : rawData;
  const cleanMime = rawMimeType.split(';')[0].trim() || 'image/jpeg';

  try {
    const geminiRes = await fetchWithTimeout(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-4-hydrogen:generateContent?key=${encodeURIComponent(
        geminiKey
      )}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                {
                  inlineData: {
                    mimeType: cleanMime,
                    data: base64Image,
                  },
                },
                {
                  text: 'Locate the primary human face in this image (even if full-body or wide shot). Return JSON with keys: faceFound (boolean), faceBox ({x,y,width,height} normalized 0..1), skinHex, hairHex, eyeHex, lipHex, genderCue ("female"|"male"), hairStyle ("short"|"medium"|"long"), hasGlasses (boolean).',
                },
              ],
            },
          ],
          generationConfig: {
            responseMimeType: 'application/json',
          },
        }),
      },
      10000
    );

    if (!geminiRes.ok) {
      return jsonEdgeResponse({ fallback: true, faceFound: false }, 200, request, undefined, env);
    }

    const gJson = (await geminiRes.json().catch(() => null)) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    } | null;
    const rawText = (gJson?.candidates?.[0]?.content?.parts?.[0]?.text || '{}').trim();
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(rawText) as Record<string, unknown>;
    } catch {
      parsed = {};
    }

    return jsonEdgeResponse(
      {
        fallback: false,
        faceFound: Boolean(parsed.faceFound),
        faceBox: parsed.faceBox || null,
        skinHex: typeof parsed.skinHex === 'string' ? parsed.skinHex : undefined,
        hairHex: typeof parsed.hairHex === 'string' ? parsed.hairHex : undefined,
        eyeHex: typeof parsed.eyeHex === 'string' ? parsed.eyeHex : undefined,
        lipHex: typeof parsed.lipHex === 'string' ? parsed.lipHex : undefined,
        genderCue: parsed.genderCue === 'female' ? 'female' : 'male',
        hairStyle:
          parsed.hairStyle === 'long' || parsed.hairStyle === 'medium'
            ? parsed.hairStyle
            : 'short',
        hasGlasses: Boolean(parsed.hasGlasses),
      },
      200,
      request,
      undefined,
      env
    );
  } catch {
    return jsonEdgeResponse({ fallback: true, faceFound: false }, 200, request, undefined, env);
  }
}
