import { getWorkspaceAuthHeaders } from '../utils/workspaceAuth';

// বাংলা মন্তব্য: chat থেকে ছবি তৈরির tiered service —
//  1) নিজের server route (Gemini flash-image, key থাকলে সেরা মান)
//  2) code-to-image (issue #7): core-এর Tiny Brain SceneRecipe renderer —
//     key ছাড়াই deterministic কোড-আঁকা আসল ছবি (server 503 হলেও ভরসা)
//  3) free tier (Pollinations Flux) — বাইরের provider, ধীর/flaky হতে পারে
//  4) সব fail হলে সৎ error throw — caller (chat store) local SVG fallback নেয়।
// ভুয়া সাফল্য কখনো নয়: কোনো tier ছবি না দিলে error-ই ওপরে যায়।
export type ChatImageAspectRatio = '1:1' | '16:9' | '9:16';

export interface GeneratedChatImage {
  dataUrl: string;
  mimeType: string;
  model?: string;
}

const FREE_IMAGE_TIMEOUT_MS = 45_000;

async function postImageRoute(
  path: string,
  params: {
    prompt: string;
    aspectRatio?: ChatImageAspectRatio;
  }
): Promise<GeneratedChatImage> {
  const response = await fetch(path, {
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

function generateViaServer(params: {
  prompt: string;
  aspectRatio?: ChatImageAspectRatio;
}): Promise<GeneratedChatImage> {
  return postImageRoute('/api/media/generate-image', params);
}

/** বাংলা মন্তব্য: tier-2 — issue #7 code-to-image (keyless, deterministic)। */
function generateViaCodeToImage(params: {
  prompt: string;
  aspectRatio?: ChatImageAspectRatio;
}): Promise<GeneratedChatImage> {
  return postImageRoute('/api/media/code-to-image', params);
}

function freeTierSize(aspectRatio?: ChatImageAspectRatio): { width: number; height: number } {
  if (aspectRatio === '9:16') return { width: 720, height: 1280 };
  if (aspectRatio === '16:9') return { width: 1280, height: 720 };
  return { width: 1024, height: 1024 };
}

async function blobToDataUrl(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  const mimeType = blob.type.startsWith('image/') ? blob.type : 'image/jpeg';
  return `data:${mimeType};base64,${btoa(binary)}`;
}

async function generateViaFreeTier(params: {
  prompt: string;
  aspectRatio?: ChatImageAspectRatio;
}): Promise<GeneratedChatImage> {
  const { width, height } = freeTierSize(params.aspectRatio);
  const enhancedPrompt = `${params.prompt}, high quality, detailed, vivid colors`;
  const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(enhancedPrompt)}?width=${width}&height=${height}&nologo=true`;
  const response = await fetch(url, {
    signal: AbortSignal.timeout(FREE_IMAGE_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`Free image provider failed (${response.status}).`);
  }
  const blob = await response.blob();
  if (blob.size === 0) {
    throw new Error('Free image provider returned an empty image.');
  }
  return {
    dataUrl: await blobToDataUrl(blob),
    mimeType: blob.type.startsWith('image/') ? blob.type : 'image/jpeg',
    model: 'pollinations flux (free tier)',
  };
}

export async function generateChatImage(params: {
  prompt: string;
  aspectRatio?: ChatImageAspectRatio;
}): Promise<GeneratedChatImage> {
  let serverError: unknown;
  try {
    return await generateViaServer(params);
  } catch (error) {
    serverError = error;
  }
  try {
    return await generateViaCodeToImage(params);
  } catch {
    // code-to-image tier fail — নিচের free tier চেষ্টা করো (error চাপা থাক)।
  }
  try {
    return await generateViaFreeTier(params);
  } catch {
    // বাংলা মন্তব্য: আসল (server) error-টাই ওপরে রাখো — caller সৎ নোটসহ fallback নেবে।
    throw serverError instanceof Error ? serverError : new Error('Image generation failed.');
  }
}
