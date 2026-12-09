/**
 * বাংলা মন্তব্য: **টেক্সট-চ্যাট provider-এর সৎ error শ্রেণিবিন্যাস ও cooldown (G4)।**
 *
 * WHY (capability audit)
 *   Vision path-এ আগে থেকেই ছিল `classifyVisionHttpError()` + `VisionCooldownRegistry` —
 *   rate-limit/auth/timeout আলাদা করে চেনা যায়, আর খারাপ provider কিছুক্ষণ এড়িয়ে যাওয়া যায়।
 *   **Text chat-এ কিছুই ছিল না।** ফলে:
 *     - 429 আর 500 দুটোই ব্যবহারকারীর কাছে একই রকম "inference failed" (status 500) হয়ে যেত;
 *     - `retryAfter` হারিয়ে যেত, তাই client ঠিক কতক্ষণ পর চেষ্টা করবে জানত না;
 *     - auth ভুল হলে (key expired) প্রতিটা request একই ভুল করত, প্রতিবার খরচ করে।
 *
 * এখানে শ্রেণিবিন্যাস + cooldown — দুটোই pure, deterministic ও আলাদা করে টেস্টযোগ্য।
 * দাবি না করা: এটি provider সুস্থ কি না প্রমাণ করে না; এটা শুধু *আমরা কী দেখলাম* তার রেকর্ড।
 */

export type ChatErrorCategory =
  | 'quota_rate_limit'
  | 'auth_forbidden'
  | 'model_not_found'
  | 'bad_request'
  | 'timeout'
  | 'provider_unavailable'
  | 'content_blocked'
  | 'unknown';

export interface ClassifiedChatError {
  category: ChatErrorCategory;
  /** ব্যবহারকারীকে দেখানোর মতো নিরাপদ, সংক্ষিপ্ত বার্তা (secret/HTML নয়)। */
  safeSummary: string;
  /** server-এর দেওয়া retry hint (থাকলে)। */
  retryAfterSeconds?: number;
  /** HTTP status যা caller ফেরত দেবে — 500-এ সব ঢেকে ফেলা হয় না। */
  httpStatus: number;
  /** ঠিক এই মুহূর্তে retry করা অর্থহীন (auth/config সমস্যা)। */
  retryable: boolean;
  /** cooldown সেকেন্ড; 0 = cooldown দরকার নেই। */
  cooldownSeconds: number;
}

/** বাংলা মন্তব্য: log/error থেকে data-URL ও key-সদৃশ স্ট্রিং মুছে ফেলা — লিক যেন না হয়। */
export function sanitizeChatErrorMessage(raw: unknown): string {
  return String(raw ?? '')
    .replace(/data:[a-z0-9.+-]+\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]+/gi, '[data-redacted]')
    .replace(/\bAIza[0-9A-Za-z_-]{20,}/g, '[key-redacted]')
    .replace(/\b(sk|gsk|hf|or)-[A-Za-z0-9_-]{16,}/gi, '[key-redacted]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 400);
}

/**
 * বাংলা মন্তব্য: `Retry-After` হেডার দুই ফরম্যাটে আসতে পারে — সেকেন্ড বা HTTP date।
 * ভুল/অসম্ভব মান clamp করা হয় (negative, 24h-এর বেশি) যাতে cooldown কখনো চিরস্থায়ী না হয়।
 */
export function parseRetryAfter(
  headerValue: string | null | undefined,
  nowMs: number = Date.now()
): number | undefined {
  const raw = String(headerValue ?? '').trim();
  if (!raw) return undefined;
  const asSeconds = Number(raw);
  if (Number.isFinite(asSeconds) && asSeconds >= 0) {
    return Math.min(Math.ceil(asSeconds), 86_400);
  }
  const asDate = Date.parse(raw);
  if (Number.isFinite(asDate)) {
    const seconds = Math.ceil((asDate - nowMs) / 1000);
    return Math.min(Math.max(0, seconds), 86_400);
  }
  return undefined;
}

/**
 * বাংলা মন্তব্য: provider/gateway error → সৎ শ্রেণি।
 * HTTP status ও message দিয়ে শ্রেণিবিন্যাস, কিন্তু **অজানা কিছুকে "rate limit" বলে
 * ঢেকে ফেলা হয় না** — অজানা থাকলে `unknown` ও `retryable:false`।
 */
export function classifyChatError(input: {
  status?: number;
  message?: unknown;
  retryAfterHeader?: string | null;
  nowMs?: number;
}): ClassifiedChatError {
  const status = Number(input.status);
  const message = sanitizeChatErrorMessage(input.message);
  const lower = message.toLowerCase();
  const retryAfterSeconds = parseRetryAfter(input.retryAfterHeader, input.nowMs);

  const quota = (cooldown: number): ClassifiedChatError => ({
    category: 'quota_rate_limit',
    safeSummary:
      'The AI provider temporarily rate-limited this account. Nothing was generated; retry shortly.',
    ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
    httpStatus: 429,
    retryable: true,
    cooldownSeconds: retryAfterSeconds ?? cooldown,
  });
  const auth = (): ClassifiedChatError => ({
    category: 'auth_forbidden',
    safeSummary:
      'The AI provider rejected our credentials. This needs a server configuration fix, not a retry.',
    httpStatus: 502,
    retryable: false,
    cooldownSeconds: 600,
  });
  const notFound = (): ClassifiedChatError => ({
    category: 'model_not_found',
    safeSummary:
      'The configured engine is not available from the provider. A different engine mapping is required.',
    httpStatus: 502,
    retryable: false,
    cooldownSeconds: 300,
  });
  const unavailable = (): ClassifiedChatError => ({
    category: 'provider_unavailable',
    safeSummary: 'The AI provider is unavailable right now. Nothing was generated; retry shortly.',
    httpStatus: 503,
    retryable: true,
    cooldownSeconds: retryAfterSeconds ?? 30,
  });
  const blocked = (): ClassifiedChatError => ({
    category: 'content_blocked',
    safeSummary: 'The request was refused by the provider safety filter. Try rephrasing.',
    httpStatus: 422,
    retryable: false,
    cooldownSeconds: 0,
  });

  if (status === 429 || /rate.?limit|quota|too many requests|resource.?exhausted/.test(lower)) {
    return quota(60);
  }
  if (
    status === 401 ||
    status === 403 ||
    /api.?key|unauthori[sz]ed|permission denied|invalid key|forbidden/.test(lower)
  ) {
    return auth();
  }
  if (status === 404 || /model.*not found|no such model|not supported for/.test(lower)) {
    return notFound();
  }
  if (status === 422 || /safety|blocked|recitation|content.?filter/.test(lower)) {
    return blocked();
  }
  if (
    status === 408 ||
    status === 504 ||
    /timed? ?out|deadline exceeded|aborted/.test(lower) ||
    lower.includes('timeout')
  ) {
    return {
      category: 'timeout',
      safeSummary: 'The AI provider did not answer in time. Nothing was generated; retry.',
      httpStatus: 504,
      retryable: true,
      cooldownSeconds: 0,
    };
  }
  if (
    status === 500 ||
    status === 502 ||
    status === 503 ||
    /overload|unavailable|demand/.test(lower)
  ) {
    return unavailable();
  }
  if (status === 400 || /invalid argument|invalid request|bad request/.test(lower)) {
    return {
      category: 'bad_request',
      safeSummary: 'The provider rejected the request shape. This needs a fix, not a retry.',
      httpStatus: 502,
      retryable: false,
      cooldownSeconds: 0,
    };
  }
  return {
    category: 'unknown',
    safeSummary: 'The AI provider returned an unexpected error. Nothing was generated.',
    httpStatus: 502,
    retryable: false,
    cooldownSeconds: 0,
  };
}

/**
 * বাংলা মন্তব্য: vision-এর `VisionCooldownRegistry`-এর সমতুল্য, কিন্তু text engine-এর জন্য।
 * key = brand বা engine id। **fail closed নয়, fail informative**: cooldown মানে "এখনই আবার
 * চেষ্টা করবেন না, X সেকেন্ড পর করুন" — ব্যবহারকারীকে অন্ধ ভাবে আটকে রাখা নয়।
 */
export class ChatEngineCooldownRegistry {
  private readonly entries = new Map<string, { untilMs: number; category: ChatErrorCategory }>();

  /** @returns cooldown সেকেন্ড (0 = cooldown নেই) */
  markFailure(
    engineKey: string,
    classified: ClassifiedChatError,
    nowMs: number = Date.now()
  ): number {
    if (classified.cooldownSeconds <= 0) {
      this.entries.delete(engineKey);
      return 0;
    }
    this.entries.set(engineKey, {
      untilMs: nowMs + classified.cooldownSeconds * 1000,
      category: classified.category,
    });
    return classified.cooldownSeconds;
  }

  isCoolingDown(engineKey: string, nowMs: number = Date.now()): boolean {
    const entry = this.entries.get(engineKey);
    if (!entry) return false;
    if (nowMs >= entry.untilMs) {
      this.entries.delete(engineKey);
      return false;
    }
    return true;
  }

  remainingSeconds(engineKey: string, nowMs: number = Date.now()): number {
    const entry = this.entries.get(engineKey);
    if (!entry) return 0;
    return Math.max(0, Math.ceil((entry.untilMs - nowMs) / 1000));
  }

  /** সফল response-এ cooldown মুছে ফেলা হয় — একবার কাজ করলে আর আটকে রাখার কারণ নেই। */
  markSuccess(engineKey: string): void {
    this.entries.delete(engineKey);
  }

  clear(): void {
    this.entries.clear();
  }
}

/** প্রসেস-লেভেলে একটাই registry (per-runtime) — vision registry-এর মতোই। */
export const chatEngineCooldowns = new ChatEngineCooldownRegistry();
