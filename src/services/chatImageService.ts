import { getWorkspaceAuthHeaders } from '../utils/workspaceAuth';

// বাংলা মন্তব্য: chat থেকে ছবি তৈরি — server-এর `/api/media/generate-image`
// (Gemini flash-image) কল করে data URL ফেরত। Server key না থাকলে সৎ error
// ছুঁড়ে দেয়; caller (chat store) তখন local SVG fallback নেয় — ভুয়া সাফল্য নয়।
export type ChatImageAspectRatio = '1:1' | '16:9' | '9:16';

export interface GeneratedChatImage {
  dataUrl: string;
  mimeType: string;
  model?: string;
}

export async function generateChatImage(params: {
  prompt: string;
  aspectRatio?: ChatImageAspectRatio;
}): Promise<GeneratedChatImage> {
  const response = await fetch('/api/media/generate-image', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...getWorkspaceAuthHeaders(),
    },
    body: JSON.stringify({
      prompt: params.prompt,
      ...(params.aspectRatio ? { aspectRatio: params.aspectRatio } : {}),
    }),
  });
  const payload = (await response.json().catch(() => null)) as {
    dataUrl?: unknown;
    mimeType?: unknown;
    model?: unknown;
    error?: unknown;
  } | null;
  if (!response.ok || typeof payload?.dataUrl !== 'string' || !payload.dataUrl) {
    throw new Error(
      typeof payload?.error === 'string' && payload.error
        ? payload.error
        : `Image generation failed (${response.status}).`
    );
  }
  return {
    dataUrl: payload.dataUrl,
    mimeType: typeof payload.mimeType === 'string' ? payload.mimeType : 'image/png',
    ...(typeof payload.model === 'string' ? { model: payload.model } : {}),
  };
}
