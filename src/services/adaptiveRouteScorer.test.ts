import { beforeEach, describe, expect, it } from 'vitest';
import {
  AdaptiveRouteTracker,
  parseFreeTierProviderLimits,
  rankAdaptiveRoutes,
  rankProviderPoolKeys,
  scoreAdaptiveRoute,
  selectRelayVsApiPool,
} from './adaptiveRouteScorer';
import {
  WEB_RELAY_FALLBACK_MODEL,
  WEB_RELAY_MODEL,
  configureAdaptiveLaneBudgets,
  markWebRelayDown,
  recordChatLaneOutcome,
  resetWebRelayHealth,
  selectAdaptiveChatLaneModel,
} from './webRelayHealth';

describe('adaptiveRouteScorer (#351 / supremeai#608)', () => {
  beforeEach(() => {
    resetWebRelayHealth();
  });

  it('skips exhausted, disabled, and cooled-down routes', () => {
    const nowMs = 500_000;
    const { best, eligible, all } = rankAdaptiveRoutes(
      [
        {
          id: 'exhausted-relay',
          lane: 'stealth-relay',
          observedLatencyMs: 250,
          remainingQuota: 0,
          quotaLimit: 1000,
        },
        {
          id: 'cooled-pool',
          lane: 'api-pool',
          observedLatencyMs: 300,
          cooldownUntilMs: nowMs + 30_000,
        },
        {
          id: 'disabled-pool',
          lane: 'api-pool',
          observedLatencyMs: 200,
          disabled: true,
        },
        {
          id: 'healthy-pool',
          lane: 'api-pool',
          observedLatencyMs: 850,
          remainingQuota: 400,
          quotaLimit: 500,
        },
      ],
      { nowMs }
    );

    expect(eligible.map((item) => item.candidate.id)).toEqual(['healthy-pool']);
    expect(best?.candidate.id).toBe('healthy-pool');
    expect(all.find((r) => r.candidate.id === 'exhausted-relay')?.skipReason).toBe('quota_exhausted');
    expect(all.find((r) => r.candidate.id === 'cooled-pool')?.skipReason).toBe('cooldown');
    expect(all.find((r) => r.candidate.id === 'disabled-pool')?.skipReason).toBe('disabled');
  });

  it('prevents a faster route from permanently winning when its remaining free-tier budget drops low', () => {
    const fastFullBudget = scoreAdaptiveRoute({
      id: 'fast-lane',
      lane: 'stealth-relay',
      observedLatencyMs: 350,
      remainingQuota: 950,
      quotaLimit: 1000,
    });
    const moderateFullBudget = scoreAdaptiveRoute({
      id: 'pool-lane',
      lane: 'api-pool',
      observedLatencyMs: 700,
      remainingQuota: 950,
      quotaLimit: 1000,
    });
    expect(fastFullBudget.score).toBeGreaterThan(moderateFullBudget.score);

    // Once fast-lane drains down to 3% remaining free budget, the healthy moderate lane wins.
    const fastLowBudget = scoreAdaptiveRoute({
      id: 'fast-lane',
      lane: 'stealth-relay',
      observedLatencyMs: 350,
      remainingQuota: 30,
      quotaLimit: 1000,
    });
    expect(moderateFullBudget.score).toBeGreaterThan(fastLowBudget.score);
  });

  it('parses per-provider free-tier limits from CSV and JSON and ranks pool keys accordingly', () => {
    const csvLimits = parseFreeTierProviderLimits('groq:14400, gemini:1500 , openrouter:200');
    expect(csvLimits).toEqual({ groq: 14400, gemini: 1500, openrouter: 200 });

    const jsonLimits = parseFreeTierProviderLimits('{"Groq": 5000, "mistral": 1000}');
    expect(jsonLimits).toEqual({ groq: 5000, mistral: 1000 });

    const ranked = rankProviderPoolKeys(
      [
        { keyId: 'k-exhausted', provider: 'openrouter', usedRequestsToday: 200, observedLatencyMs: 200 },
        { keyId: 'k-groq-low', provider: 'groq', usedRequestsToday: 14250, observedLatencyMs: 300 },
        { keyId: 'k-gemini-fresh', provider: 'gemini', usedRequestsToday: 50, observedLatencyMs: 550 },
        { keyId: 'k-invalid', provider: 'groq', status: 'invalid', observedLatencyMs: 100 },
      ],
      csvLimits
    );

    expect(ranked.map((r) => r.candidate.id)).toEqual(['k-gemini-fresh', 'k-groq-low']);
  });

  it('preserves explicit provider and model constraints while adapting in auto mode', () => {
    const relay = {
      id: 'relay',
      lane: 'stealth-relay' as const,
      model: WEB_RELAY_MODEL,
      observedLatencyMs: 1800,
      remainingQuota: 500,
      quotaLimit: 500,
    };
    const pool = {
      id: 'pool',
      lane: 'api-pool' as const,
      model: WEB_RELAY_FALLBACK_MODEL,
      observedLatencyMs: 350,
      remainingQuota: 500,
      quotaLimit: 500,
    };

    // Auto mode picks faster healthy pool
    const autoPick = selectRelayVsApiPool(relay, pool, { allowAdaptiveLaneSwap: true });
    expect(autoPick?.candidate.model).toBe(WEB_RELAY_FALLBACK_MODEL);

    // Explicit supremeai-web constraint keeps relay when relay is eligible
    const explicitRelay = selectRelayVsApiPool(relay, pool, {
      explicitModel: WEB_RELAY_MODEL,
      allowAdaptiveLaneSwap: false,
    });
    expect(explicitRelay?.candidate.model).toBe(WEB_RELAY_MODEL);

    // Explicit provider constraint binds to API pool
    const explicitProvider = selectRelayVsApiPool(
      { ...relay, observedLatencyMs: 150 },
      pool,
      { explicitProvider: 'groq' }
    );
    expect(explicitProvider?.candidate.lane).toBe('api-pool');
  });

  it('tracks live webRelayHealth outcomes and shifts auto lane selection when relay degrades or budget drains', () => {
    configureAdaptiveLaneBudgets(10, 100, 9, 5);
    recordChatLaneOutcome(WEB_RELAY_MODEL, { ok: true, latencyMs: 500 });
    recordChatLaneOutcome(WEB_RELAY_FALLBACK_MODEL, { ok: true, latencyMs: 650 });

    // Relay consumed 9 + 1 = 10/10 budget units -> exhausted -> shifts to API pool
    expect(selectAdaptiveChatLaneModel()).toBe(WEB_RELAY_FALLBACK_MODEL);

    resetWebRelayHealth();
    recordChatLaneOutcome(WEB_RELAY_MODEL, { ok: true, latencyMs: 320 });
    recordChatLaneOutcome(WEB_RELAY_FALLBACK_MODEL, { ok: true, latencyMs: 1400 });
    expect(selectAdaptiveChatLaneModel()).toBe(WEB_RELAY_MODEL);

    markWebRelayDown(10_000);
    expect(selectAdaptiveChatLaneModel({}, 11_000)).toBe(WEB_RELAY_FALLBACK_MODEL);

    const tracker = new AdaptiveRouteTracker();
    tracker.recordFailure('lane-a');
    tracker.recordFailure('lane-a');
    const snap = tracker.snapshotCandidate('lane-a', 'stealth-relay');
    expect(snap.recentFailures).toBe(2);
  });
});
