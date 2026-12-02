/**
 * বাংলা মন্তব্য: ইস্যু #351 (পিয়ার: supremeai#608) — Stealth Relay এবং API Key Pool-এর মধ্যে
 * স্থির (fixed) অগ্রাধিকার সরিয়ে পর্যবেক্ষিত লেটেন্সি, সাম্প্রতিক ব্যর্থতা এবং অবশিষ্ট ফ্রি-টিয়ার
 * বাজেট/কোটার ভিত্তিতে অ্যাডাপ্টিভ রাউট স্কোরিং ও নির্বাচন।
 */

export type RouteLaneKind = 'stealth-relay' | 'api-pool';

export interface AdaptiveRouteCandidate {
  id: string;
  lane: RouteLaneKind;
  provider?: string;
  model?: string;
  /** Observed rolling latency in milliseconds (defaults to neutral baseline). */
  observedLatencyMs?: number;
  /** Remaining free-tier requests/tokens for the current window, when known. */
  remainingQuota?: number | null;
  /** Total free-tier limit for the current window, when known. */
  quotaLimit?: number | null;
  /** Consecutive or recent failures within the active window. */
  recentFailures?: number;
  /** Timestamp (ms) until which this route is hard-cooled down. */
  cooldownUntilMs?: number;
  /** Explicit administrative disable flag. */
  disabled?: boolean;
}

export interface AdaptiveScoringOptions {
  nowMs?: number;
  /** Latency (ms) at which latency factor equals 0.5 (default 1500ms). */
  referenceLatencyMs?: number;
  /** Default latency assumed for untested routes so new routes get explored fairly. */
  untestedLatencyMs?: number;
  /** Minimum budget floor weight for healthy routes with non-zero quota (0..1, default 0.2). */
  budgetFloorWeight?: number;
  /** Multiplicative decay per recent failure (0..1, default 0.55). */
  failureDecay?: number;
}

export interface ScoredAdaptiveRoute {
  candidate: AdaptiveRouteCandidate;
  score: number;
  eligible: boolean;
  skipReason?: 'disabled' | 'cooldown' | 'quota_exhausted';
  latencyFactor: number;
  budgetFactor: number;
  reliabilityFactor: number;
}

export interface ProviderPoolKeyCandidate {
  keyId: string;
  provider: string;
  observedLatencyMs?: number;
  usedRequestsToday?: number;
  remainingQuota?: number | null;
  quotaLimit?: number | null;
  recentFailures?: number;
  cooldownUntilMs?: number;
  status?: 'valid' | 'healthy' | 'degraded' | 'invalid' | 'unhealthy' | string;
}

export interface ExplicitRouteConstraint {
  /** Explicit model selected by caller (e.g. 'supremeai-web', 'supremeai-api', 'gemini-2.5-pro'). */
  explicitModel?: string | null;
  /** Explicit provider pinned by caller (e.g. 'groq', 'gemini', 'openrouter'). */
  explicitProvider?: string | null;
  /** True when auto-router wants adaptive selection between stealth relay and API pool. */
  allowAdaptiveLaneSwap?: boolean;
}

const DEFAULT_REFERENCE_LATENCY_MS = 1500;
const DEFAULT_UNTESTED_LATENCY_MS = 900;
const DEFAULT_BUDGET_FLOOR_WEIGHT = 0.2;
const DEFAULT_FAILURE_DECAY = 0.55;

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

/**
 * Parse optional per-provider free-tier limits from JSON or comma-separated `provider:limit` pairs.
 * Example: `"groq:14400,gemini:1500,openrouter:200"` or `'{"groq":14400,"gemini":1500}'`.
 */
export function parseFreeTierProviderLimits(raw: string | null | undefined): Record<string, number> {
  const trimmed = (raw || '').trim();
  if (!trimmed) return {};

  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      const out: Record<string, number> = {};
      for (const [k, v] of Object.entries(parsed)) {
        const num = Number(v);
        if (k.trim() && Number.isFinite(num) && num >= 0) {
          out[k.trim().toLowerCase()] = Math.floor(num);
        }
      }
      return out;
    } catch {
      return {};
    }
  }

  const out: Record<string, number> = {};
  for (const part of trimmed.split(',')) {
    const [rawProvider, rawLimit] = part.split(':');
    const provider = (rawProvider || '').trim().toLowerCase();
    const num = Number((rawLimit || '').trim());
    if (provider && Number.isFinite(num) && num >= 0) {
      out[provider] = Math.floor(num);
    }
  }
  return out;
}

/**
 * Score a single route candidate from observed latency, remaining free-tier budget, and recent failures.
 * Exhausted or cooled-down routes receive `eligible: false` and `score: 0`.
 */
export function scoreAdaptiveRoute(
  candidate: AdaptiveRouteCandidate,
  options: AdaptiveScoringOptions = {}
): ScoredAdaptiveRoute {
  const nowMs = options.nowMs ?? Date.now();
  const refLatency = Math.max(50, options.referenceLatencyMs ?? DEFAULT_REFERENCE_LATENCY_MS);
  const untestedLatency = Math.max(50, options.untestedLatencyMs ?? DEFAULT_UNTESTED_LATENCY_MS);
  const budgetFloor = clamp01(options.budgetFloorWeight ?? DEFAULT_BUDGET_FLOOR_WEIGHT);
  const failureDecay = clamp01(options.failureDecay ?? DEFAULT_FAILURE_DECAY);

  if (candidate.disabled) {
    return {
      candidate,
      score: 0,
      eligible: false,
      skipReason: 'disabled',
      latencyFactor: 0,
      budgetFactor: 0,
      reliabilityFactor: 0,
    };
  }

  if (typeof candidate.cooldownUntilMs === 'number' && candidate.cooldownUntilMs > nowMs) {
    return {
      candidate,
      score: 0,
      eligible: false,
      skipReason: 'cooldown',
      latencyFactor: 0,
      budgetFactor: 0,
      reliabilityFactor: 0,
    };
  }

  const hasRemaining =
    typeof candidate.remainingQuota === 'number' && Number.isFinite(candidate.remainingQuota);
  const hasLimit =
    typeof candidate.quotaLimit === 'number' &&
    Number.isFinite(candidate.quotaLimit) &&
    candidate.quotaLimit > 0;

  if (hasRemaining && (candidate.remainingQuota as number) <= 0) {
    return {
      candidate,
      score: 0,
      eligible: false,
      skipReason: 'quota_exhausted',
      latencyFactor: 0,
      budgetFactor: 0,
      reliabilityFactor: 0,
    };
  }

  const rawLatency =
    typeof candidate.observedLatencyMs === 'number' &&
    Number.isFinite(candidate.observedLatencyMs) &&
    candidate.observedLatencyMs > 0
      ? candidate.observedLatencyMs
      : untestedLatency;
  const latencyFactor = 1 / (1 + rawLatency / refLatency);

  let budgetFactor = 0.75;
  if (hasRemaining && hasLimit) {
    const ratio = clamp01((candidate.remainingQuota as number) / (candidate.quotaLimit as number));
    // Faster routes do not permanently dominate when their remaining free-tier budget shrinks.
    budgetFactor = budgetFloor + (1 - budgetFloor) * ratio;
  } else if (hasRemaining) {
    // Remaining count known without explicit cap: saturate smoothly over 100 units.
    const ratio = clamp01((candidate.remainingQuota as number) / 100);
    budgetFactor = budgetFloor + (1 - budgetFloor) * ratio;
  }

  const failures = Math.max(0, Math.floor(candidate.recentFailures ?? 0));
  const reliabilityFactor = Math.pow(failureDecay, failures);

  const score = Number((latencyFactor * budgetFactor * reliabilityFactor).toFixed(6));
  return {
    candidate,
    score,
    eligible: true,
    latencyFactor,
    budgetFactor,
    reliabilityFactor,
  };
}

/**
 * Rank route candidates highest-score-first while filtering out exhausted/ineligible routes
 * from the `eligible` list (returned alongside `all` for diagnostics).
 */
export function rankAdaptiveRoutes(
  candidates: AdaptiveRouteCandidate[],
  options: AdaptiveScoringOptions = {}
): { best: ScoredAdaptiveRoute | null; eligible: ScoredAdaptiveRoute[]; all: ScoredAdaptiveRoute[] } {
  const scored = candidates.map((c) => scoreAdaptiveRoute(c, options));
  const eligible = scored
    .filter((s) => s.eligible)
    .sort((a, b) => b.score - a.score);
  return {
    best: eligible[0] ?? null,
    eligible,
    all: scored,
  };
}

/**
 * Rank API key pool entries with optional per-provider free-tier limits, skipping invalid/exhausted keys.
 */
export function rankProviderPoolKeys(
  keys: ProviderPoolKeyCandidate[],
  providerFreeTierLimits: Record<string, number> = {},
  explicitProvider?: string | null,
  options: AdaptiveScoringOptions = {}
): ScoredAdaptiveRoute[] {
  const normalizedExplicit = (explicitProvider || '').trim().toLowerCase();
  const candidates: AdaptiveRouteCandidate[] = keys
    .filter((k) => {
      if (!normalizedExplicit) return true;
      return k.provider.trim().toLowerCase() === normalizedExplicit;
    })
    .map((k) => {
      const providerKey = k.provider.trim().toLowerCase();
      const configuredLimit =
        typeof k.quotaLimit === 'number' && k.quotaLimit > 0
          ? k.quotaLimit
          : providerFreeTierLimits[providerKey] ?? null;
      const derivedRemaining =
        typeof k.remainingQuota === 'number'
          ? k.remainingQuota
          : configuredLimit !== null && typeof k.usedRequestsToday === 'number'
            ? Math.max(0, configuredLimit - k.usedRequestsToday)
            : null;
      const isInvalid = k.status === 'invalid' || k.status === 'unhealthy';
      return {
        id: k.keyId,
        lane: 'api-pool' as const,
        provider: k.provider,
        observedLatencyMs: k.observedLatencyMs,
        remainingQuota: derivedRemaining,
        quotaLimit: configuredLimit,
        recentFailures:
          (k.recentFailures ?? 0) + (k.status === 'degraded' ? 1 : 0),
        cooldownUntilMs: k.cooldownUntilMs,
        disabled: isInvalid,
      };
    });

  return rankAdaptiveRoutes(candidates, options).eligible;
}

/**
 * Select between Stealth Relay and API Pool while preserving explicit model/provider constraints.
 */
export function selectRelayVsApiPool(
  relayCandidate: AdaptiveRouteCandidate,
  apiPoolCandidate: AdaptiveRouteCandidate,
  constraint: ExplicitRouteConstraint = {},
  options: AdaptiveScoringOptions = {}
): ScoredAdaptiveRoute | null {
  const explicitProvider = (constraint.explicitProvider || '').trim();
  const explicitModel = (constraint.explicitModel || '').trim();

  // Explicit provider constraint always binds to the API pool unless caller explicitly asked for supremeai-web.
  if (explicitProvider && explicitModel !== 'supremeai-web') {
    const poolScored = scoreAdaptiveRoute(apiPoolCandidate, options);
    return poolScored.eligible ? poolScored : null;
  }

  // Explicit non-adaptive model selection preserves caller intent unless that exact lane is ineligible.
  if (explicitModel && !constraint.allowAdaptiveLaneSwap) {
    if (explicitModel === 'supremeai-web') {
      const relayScored = scoreAdaptiveRoute(relayCandidate, options);
      if (relayScored.eligible) return relayScored;
      const fallbackScored = scoreAdaptiveRoute(apiPoolCandidate, options);
      return fallbackScored.eligible ? fallbackScored : null;
    }
    if (explicitModel === 'supremeai-api') {
      const poolScored = scoreAdaptiveRoute(apiPoolCandidate, options);
      if (poolScored.eligible) return poolScored;
      const fallbackRelay = scoreAdaptiveRoute(relayCandidate, options);
      return fallbackRelay.eligible ? fallbackRelay : null;
    }
    const poolScored = scoreAdaptiveRoute(apiPoolCandidate, options);
    return poolScored.eligible ? poolScored : null;
  }

  return rankAdaptiveRoutes([relayCandidate, apiPoolCandidate], options).best;
}

interface MutableLaneTelemetry {
  ewmaLatencyMs: number | null;
  recentFailures: number;
  usedBudgetUnits: number;
  quotaLimit: number | null;
  cooldownUntilMs: number;
}

/**
 * Lightweight rolling telemetry tracker for adaptive lane selection.
 */
export class AdaptiveRouteTracker {
  private readonly lanes = new Map<string, MutableLaneTelemetry>();

  configureBudget(id: string, quotaLimit: number | null, usedBudgetUnits = 0): void {
    const entry = this.ensure(id);
    entry.quotaLimit = quotaLimit !== null && quotaLimit > 0 ? quotaLimit : null;
    entry.usedBudgetUnits = Math.max(0, usedBudgetUnits);
  }

  recordSuccess(id: string, latencyMs: number, budgetUnitsConsumed = 1): void {
    const entry = this.ensure(id);
    const cleanLatency = Math.max(1, Math.round(latencyMs));
    entry.ewmaLatencyMs =
      entry.ewmaLatencyMs === null
        ? cleanLatency
        : Math.round(entry.ewmaLatencyMs * 0.65 + cleanLatency * 0.35);
    entry.recentFailures = 0;
    entry.usedBudgetUnits += Math.max(0, budgetUnitsConsumed);
  }

  recordFailure(id: string, cooldownMs = 0, nowMs = Date.now()): void {
    const entry = this.ensure(id);
    entry.recentFailures += 1;
    if (cooldownMs > 0) {
      entry.cooldownUntilMs = Math.max(entry.cooldownUntilMs, nowMs + cooldownMs);
    }
  }

  snapshotCandidate(id: string, lane: RouteLaneKind, model?: string): AdaptiveRouteCandidate {
    const entry = this.ensure(id);
    const remainingQuota =
      entry.quotaLimit !== null ? Math.max(0, entry.quotaLimit - entry.usedBudgetUnits) : null;
    return {
      id,
      lane,
      model,
      observedLatencyMs: entry.ewmaLatencyMs ?? undefined,
      remainingQuota,
      quotaLimit: entry.quotaLimit,
      recentFailures: entry.recentFailures,
      cooldownUntilMs: entry.cooldownUntilMs || undefined,
    };
  }

  reset(): void {
    this.lanes.clear();
  }

  private ensure(id: string): MutableLaneTelemetry {
    let existing = this.lanes.get(id);
    if (!existing) {
      existing = {
        ewmaLatencyMs: null,
        recentFailures: 0,
        usedBudgetUnits: 0,
        quotaLimit: null,
        cooldownUntilMs: 0,
      };
      this.lanes.set(id, existing);
    }
    return existing;
  }
}
