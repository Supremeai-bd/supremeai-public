import React, { useEffect, useMemo, useState } from 'react';
import { Coins, Play, Trophy } from 'lucide-react';
import { gameAudio } from '../gameAudio';
import {
  buildSoloConfigs,
  useBotTurnTimer,
  useCardHandResult,
  type BoardBaseProps,
} from '../boardShared';
import { PlayingCard } from '../PlayingCard';
import { HandLogList } from '../HandLogList';
import {
  applyPokerAction,
  choosePokerBotAction,
  createPokerHand,
  pokerHandLabel,
  pokerPotTotal,
  type PokerAction,
  type PokerPlayer,
  type PokerState,
} from './pokerEngine';

const SEAT_COLORS = ['#e11d48', '#2563eb', '#f59e0b', '#16a34a'];
const STREET_LABEL: Record<PokerState['street'], string> = {
  preflop: 'Pre-flop',
  flop: 'Flop',
  turn: 'Turn',
  river: 'River',
  showdown: 'Showdown',
};

function HoleCards({
  player,
  faceUp,
  size,
}: {
  player: PokerPlayer;
  faceUp: boolean;
  size: 'sm' | 'md' | 'lg';
}) {
  return (
    <div className={`flex gap-1.5 justify-center ${player.folded ? 'opacity-40' : ''}`}>
      {player.cards.map((card, i) => (
        <PlayingCard
          key={i}
          card={card}
          faceDown={!faceUp}
          size={size}
          highlighted={player.allIn}
        />
      ))}
    </div>
  );
}

export const PokerBoard: React.FC<BoardBaseProps> = ({
  difficulty,
  playerNames,
  onGameEnd,
  onStateSummary,
}) => {
  const configs = useMemo(() => buildSoloConfigs(playerNames), [playerNames]);
  const [state, setState] = useState<PokerState>(() =>
    createPokerHand({ configs, dealerIndex: 1, handNumber: 1 })
  );
  const activePlayer = state.players[state.activeIndex];
  const isBotTurn = state.street !== 'showdown' && Boolean(activePlayer?.isBot);
  const you = state.players[0];
  const humanTurn =
    state.street !== 'showdown' && !activePlayer?.isBot && !you.folded && !you.allIn;
  const toCall = Math.max(0, state.currentBet - you.bet);
  const minRaiseTo = Math.min(you.bet + you.chips, state.currentBet + state.minRaise);
  const potTotal = pokerPotTotal(state);

  const act = (action: PokerAction) => {
    if (action.type === 'raise' || action.type === 'allin') gameAudio.coinClack(0.9);
    else if (action.type === 'call') gameAudio.coinClack(0.5);
    else gameAudio.click();
    setState((prev) => applyPokerAction(prev, action));
  };

  useBotTurnTimer({
    turnKey: `${state.handNumber}-${state.street}-${state.activeIndex}-${state.currentBet}-${state.players[state.activeIndex]?.bet}`,
    enabled: isBotTurn,
    delayMs: difficulty === 'hard' ? 600 : 850,
    run: () => setState((prev) => applyPokerAction(prev, choosePokerBotAction(prev, difficulty))),
  });

  useCardHandResult({
    done: state.street === 'showdown',
    handNumber: state.handNumber,
    won: state.winnerIds.includes(0),
    folded: you.folded,
    onGameEnd,
  });

  useEffect(() => {
    onStateSummary?.({
      turnLabel:
        state.street === 'showdown'
          ? `Hand #${state.handNumber} done — pot ${state.lastPot}`
          : `${STREET_LABEL[state.street]} · ${activePlayer?.name}'s turn — pot ${potTotal}`,
      log: state.log.map((text, i) => ({ id: i, label: '', text })),
      players: state.players.map((p, idx) => ({
        name: p.name,
        color: SEAT_COLORS[idx],
        detail: p.folded ? 'Folded' : p.allIn ? `All-in · ${p.chips}` : `${p.chips} chips`,
        active: idx === state.activeIndex && state.street !== 'showdown',
        isBot: p.isBot,
      })),
    });
  }, [activePlayer?.name, onStateSummary, potTotal, state]);

  const startNextHand = () => {
    gameAudio.click();
    setState((prev) =>
      createPokerHand({
        configs,
        stacks: prev.players.map((p) => p.chips),
        dealerIndex: (prev.dealerIndex + 1) % prev.players.length,
        handNumber: prev.handNumber + 1,
      })
    );
  };

  return (
    <div
      data-testid="poker-board"
      className="w-full max-w-2xl rounded-3xl border border-teal-900/60 bg-gradient-to-b from-teal-800 via-emerald-900 to-teal-950 shadow-xl p-4 sm:p-6 text-white"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-sm font-extrabold tracking-wide">♠ Texas Poker</div>
        <div className="flex items-center gap-1.5 text-xs font-bold">
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-black/35">
            <Coins className="w-3.5 h-3.5 text-amber-300" /> Pot {potTotal}
          </span>
          <span className="px-2.5 py-1 rounded-full bg-black/35">{STREET_LABEL[state.street]}</span>
          <span className="px-2.5 py-1 rounded-full bg-black/35">Hand #{state.handNumber}</span>
        </div>
      </div>

      {/* Bots */}
      <div className="grid grid-cols-3 gap-2 mt-5">
        {state.players.slice(1).map((bot, i) => {
          const idx = i + 1;
          const isActive = state.activeIndex === idx && state.street !== 'showdown';
          return (
            <div
              key={bot.name}
              className={`rounded-2xl p-2 text-center transition-all ${
                isActive ? 'bg-white/15 ring-2 ring-amber-300' : 'bg-black/20'
              }`}
            >
              <HoleCards
                player={bot}
                faceUp={state.street === 'showdown' && !bot.folded}
                size="sm"
              />
              <div className="mt-1.5 text-[11px] font-bold truncate">{bot.name}</div>
              <div className="text-[10px] text-teal-100/80">
                {bot.folded ? 'Folded' : bot.allIn ? 'All-in' : `${bot.chips} chips`}
                {bot.bet > 0 && !bot.folded ? ` · bet ${bot.bet}` : ''}
              </div>
              {state.street === 'showdown' && !bot.folded && (
                <div className="text-[10px] font-semibold text-amber-200">
                  {pokerHandLabel([...bot.cards, ...state.community])}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Community */}
      <div className="my-4 flex items-center justify-center gap-1.5">
        {[0, 1, 2, 3, 4].map((slot) => {
          const card = state.community[slot];
          return card ? (
            <PlayingCard
              key={slot}
              card={card}
              size="md"
              highlighted={state.street === 'showdown'}
            />
          ) : (
            <div
              key={slot}
              className="w-12 h-[4.25rem] rounded-md border-2 border-dashed border-white/25 bg-white/5 shrink-0"
            />
          );
        })}
      </div>

      {state.street === 'showdown' && (
        <div className="mb-3 flex justify-center">
          <div className="inline-flex items-center gap-2 rounded-full bg-amber-400 px-4 py-1.5 text-sm font-extrabold text-amber-950 shadow">
            <Trophy className="w-4 h-4" />
            {state.winnerIds.map((id) => state.players[id].name).join(' & ')} win {state.lastPot}
          </div>
        </div>
      )}

      {/* You */}
      <div
        className={`rounded-2xl p-3 text-center transition-all ${
          humanTurn ? 'bg-white/15 ring-2 ring-amber-300' : 'bg-black/20'
        } ${you.folded ? 'opacity-60' : ''}`}
      >
        <HoleCards player={you} faceUp size="lg" />
        <div className="mt-1.5 flex items-center justify-center gap-2 text-xs font-bold">
          <span>{you.name}</span>
          <span className="text-teal-100/80">{you.chips} chips</span>
          {you.bet > 0 && <span className="text-amber-200">bet {you.bet}</span>}
          {you.allIn && !you.folded && <span className="text-rose-300">All-in</span>}
        </div>
        {state.street === 'showdown' && !you.folded && (
          <div className="text-[11px] font-semibold text-amber-200">
            {pokerHandLabel([...you.cards, ...state.community])}
          </div>
        )}
      </div>

      {/* Actions */}
      {humanTurn && (
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          <button
            type="button"
            data-testid="poker-fold-btn"
            onClick={() => act({ type: 'fold' })}
            className="px-4 py-2 rounded-xl bg-white/10 text-xs font-extrabold hover:bg-white/20 cursor-pointer"
          >
            Fold
          </button>
          {toCall === 0 ? (
            <button
              type="button"
              data-testid="poker-call-btn"
              onClick={() => act({ type: 'check' })}
              className="px-4 py-2 rounded-xl bg-teal-400 text-teal-950 text-xs font-extrabold shadow hover:bg-teal-300 cursor-pointer"
            >
              Check
            </button>
          ) : (
            <button
              type="button"
              data-testid="poker-call-btn"
              onClick={() => act({ type: 'call' })}
              className="px-4 py-2 rounded-xl bg-teal-400 text-teal-950 text-xs font-extrabold shadow hover:bg-teal-300 cursor-pointer"
            >
              Call {Math.min(toCall, you.chips)}
            </button>
          )}
          {minRaiseTo > state.currentBet && (
            <button
              type="button"
              data-testid="poker-raise-btn"
              onClick={() => act({ type: 'raise', to: minRaiseTo })}
              className="px-4 py-2 rounded-xl bg-amber-400 text-amber-950 text-xs font-extrabold shadow hover:bg-amber-300 cursor-pointer"
            >
              Raise to {minRaiseTo}
            </button>
          )}
          {you.chips > toCall && (
            <button
              type="button"
              data-testid="poker-allin-btn"
              onClick={() => act({ type: 'allin' })}
              className="px-4 py-2 rounded-xl bg-rose-500 text-white text-xs font-extrabold shadow hover:bg-rose-400 cursor-pointer"
            >
              All-in {you.bet + you.chips}
            </button>
          )}
        </div>
      )}

      {state.street === 'showdown' && (
        <div className="mt-4 flex justify-center">
          <button
            type="button"
            data-testid="poker-next-btn"
            onClick={startNextHand}
            className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-amber-400 text-amber-950 text-xs font-extrabold shadow hover:bg-amber-300 cursor-pointer"
          >
            <Play className="w-3.5 h-3.5 fill-current" /> Next hand
          </button>
        </div>
      )}

      <HandLogList log={state.log} handNumber={state.handNumber} textClassName="text-teal-100/75" />
    </div>
  );
};
