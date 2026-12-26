import { safeStorage } from '../../utils/safeStorage';
import type { AllGameStats, GameId, GameRecordStats } from './types';

const STORAGE_KEY = 'supremeai_games_stats_v1';

const EMPTY_STAT = (): GameRecordStats => ({
  played: 0,
  wins: 0,
  losses: 0,
  draws: 0,
  streak: 0,
  bestStreak: 0,
  lastPlayedAt: null,
});

export function getEmptyStats(): AllGameStats {
  return {
    ludo: EMPTY_STAT(),
    carrom: EMPTY_STAT(),
    chess: EMPTY_STAT(),
    'teen-patti': EMPTY_STAT(),
    poker: EMPTY_STAT(),
  };
}

export function loadGameStats(): AllGameStats {
  const parsed = safeStorage.getJson<Partial<AllGameStats> | null>(STORAGE_KEY, null);
  if (!parsed) return getEmptyStats();
  return {
    ludo: { ...EMPTY_STAT(), ...(parsed.ludo || {}) },
    carrom: { ...EMPTY_STAT(), ...(parsed.carrom || {}) },
    chess: { ...EMPTY_STAT(), ...(parsed.chess || {}) },
    'teen-patti': { ...EMPTY_STAT(), ...(parsed['teen-patti'] || {}) },
    poker: { ...EMPTY_STAT(), ...(parsed.poker || {}) },
  };
}

export function recordGameResult(game: GameId, outcome: 'win' | 'loss' | 'draw'): AllGameStats {
  const current = loadGameStats();
  const s = { ...current[game] };
  s.played += 1;
  s.lastPlayedAt = Date.now();
  if (outcome === 'win') {
    s.wins += 1;
    s.streak += 1;
    s.bestStreak = Math.max(s.bestStreak, s.streak);
  } else if (outcome === 'loss') {
    s.losses += 1;
    s.streak = 0;
  } else {
    s.draws += 1;
  }
  const updated: AllGameStats = { ...current, [game]: s };
  safeStorage.setJson(STORAGE_KEY, updated);
  return updated;
}

export function resetGameStats(): AllGameStats {
  const fresh = getEmptyStats();
  safeStorage.removeItem(STORAGE_KEY);
  return fresh;
}
