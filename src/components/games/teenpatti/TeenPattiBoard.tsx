import React, { useEffect, useMemo, useState } from 'react';
import { Coins, Eye, EyeOff, Play, Trophy } from 'lucide-react';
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
  applyTeenPattiAction,
  chooseTeenPattiBotAction,
  createTeenPattiHand,
  evaluateTeenPattiHand,
  type TeenPattiAction,
  type TeenPattiPlayer,
  type TeenPattiState,
} from './teenPattiEngine';

const SEAT_COLORS = ['#e11d48', '#2563eb', '#f59e0b', '#16a34a'];

function SeatCards({
  player,
  faceUp,
  size,
  dimmed,
}: {
  player: TeenPattiPlayer;
  faceUp: boolean;
  size: 'sm' | 'md' | 'lg';
  dimmed: boolean;
}) {
  return (
    <div className={`flex gap-1.5 justify-center transition-opacity ${dimmed ? 'opacity-40' : ''}`}>
      {player.cards.map((card, i) => (
        <PlayingCard key={i} card={card} faceDown={!faceUp} size={size} />
      ))}
    </div>
  );
}

export const TeenPattiBoard: React.FC<BoardBaseProps> = ({
  difficulty,
  playerNames,
  onGameEnd,
  onStateSummary,
}) => {
  const configs = useMemo(() => buildSoloConfigs(playerNames), [playerNames]);
  const [state, setState] = useState<TeenPattiState>(() =>
    createTeenPattiHand({ configs, dealerIndex: 3, handNumber: 1 })
  );
  const activePlayer = state.players[state.activeIndex];
  const isBotTurn = state.phase === 'betting' && Boolean(activePlayer?.isBot);
  const you = state.players[0];
  const humanTurn = state.phase === 'betting' && !activePlayer?.isBot;
  const activeCount = state.players.filter((p) => !p.folded).length;

  const act = (action: TeenPattiAction) => {
    if (action.type === 'chaal' || action.type === 'blind') gameAudio.coinClack(0.7);
    else if (action.type === 'pack') gameAudio.click();
    else if (action.type === 'show') gameAudio.turnAlert();
    setState((prev) => applyTeenPattiAction(prev, action));
  };

  useBotTurnTimer({
    turnKey: `${state.handNumber}-${state.activeIndex}-${state.actionCount}-${state.players[state.activeIndex]?.seen}`,
    enabled: isBotTurn,
    delayMs: difficulty === 'hard' ? 550 : 800,
    run: () =>
      setState((prev) => applyTeenPattiAction(prev, chooseTeenPattiBotAction(prev, difficulty))),
  });

  useCardHandResult({
    done: state.phase === 'showdown',
    handNumber: state.handNumber,
    won: state.winnerIds.includes(0),
    folded: you.folded,
    onGameEnd,
  });

  useEffect(() => {
    onStateSummary?.({
      turnLabel:
        state.phase === 'showdown'
          ? `Hand #${state.handNumber} done — pot ${state.lastPot}`
          : `${activePlayer?.name}'s turn — pot ${state.pot} · stake ${state.stake}`,
      log: state.log.map((text, i) => ({ id: i, label: '', text })),
      players: state.players.map((p, idx) => ({
        name: p.name,
        color: SEAT_COLORS[idx],
        detail: p.folded ? 'Packed' : `${p.chips} chips`,
        active: idx === state.activeIndex && state.phase === 'betting',
        isBot: p.isBot,
      })),
    });
  }, [activePlayer?.name, onStateSummary, state]);

  const startNextHand = () => {
    gameAudio.click();
    setState((prev) =>
      createTeenPattiHand({
        configs,
        chips: prev.players.map((p) => p.chips),
        dealerIndex: (prev.dealerIndex + 1) % prev.players.length,
        handNumber: prev.handNumber + 1,
      })
    );
  };

  const blindCost = Math.min(state.stake, you.chips);
  const chaalCost = Math.min(state.stake * 2, you.chips);
  const bots = state.players.slice(1);

  return (
    <div
      data-testid="teen-patti-board"
      className="w-full max-w-2xl rounded-3xl border border-emerald-900/60 bg-gradient-to-b from-emerald-800 via-emerald-900 to-emerald-950 shadow-xl p-4 sm:p-6 text-white"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-sm font-extrabold tracking-wide">♠ Teen Patti</div>
        <div className="flex items-center gap-1.5 text-xs font-bold">
          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-black/35">
            <Coins className="w-3.5 h-3.5 text-amber-300" /> Pot {state.pot}
          </span>
          <span className="px-2.5 py-1 rounded-full bg-black/35">Stake {state.stake}</span>
          <span className="px-2.5 py-1 rounded-full bg-black/35">Hand #{state.handNumber}</span>
        </div>
      </div>

      {/* Bots */}
      <div className="grid grid-cols-3 gap-2 mt-5">
        {bots.map((bot, i) => {
          const idx = i + 1;
          const isActive = state.activeIndex === idx && state.phase === 'betting';
          return (
            <div
              key={bot.name}
              className={`rounded-2xl p-2 text-center transition-all ${
                isActive ? 'bg-white/15 ring-2 ring-amber-300' : 'bg-black/20'
              }`}
            >
              <SeatCards
                player={bot}
                faceUp={state.phase === 'showdown' && !bot.folded}
                size="sm"
                dimmed={bot.folded}
              />
              <div className="mt-1.5 text-[11px] font-bold truncate">{bot.name}</div>
              <div className="text-[10px] text-emerald-200/80">
                {bot.folded ? 'Packed' : `${bot.chips} chips`}
              </div>
              {state.phase === 'showdown' && !bot.folded && (
                <div className="text-[10px] font-semibold text-amber-200">
                  {evaluateTeenPattiHand(bot.cards).categoryLabel}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Pot / result */}
      <div className="my-4 flex h-14 items-center justify-center">
        {state.phase === 'showdown' ? (
          <div className="inline-flex items-center gap-2 rounded-full bg-amber-400 px-4 py-1.5 text-sm font-extrabold text-amber-950 shadow">
            <Trophy className="w-4 h-4" />
            {state.winnerIds.map((id) => state.players[id].name).join(' & ')} win {state.lastPot}
          </div>
        ) : (
          <div className="rounded-full border border-dashed border-emerald-200/40 px-4 py-1.5 text-xs font-semibold text-emerald-100/80">
            {activePlayer?.isBot ? `${activePlayer.name} is thinking…` : 'Your turn'}
          </div>
        )}
      </div>

      {/* You */}
      <div
        className={`rounded-2xl p-3 text-center transition-all ${
          humanTurn ? 'bg-white/15 ring-2 ring-amber-300' : 'bg-black/20'
        } ${you.folded ? 'opacity-60' : ''}`}
      >
        <SeatCards
          player={you}
          faceUp={you.seen || state.phase === 'showdown'}
          size="lg"
          dimmed={you.folded}
        />
        <div className="mt-1.5 flex items-center justify-center gap-2 text-xs font-bold">
          <span>{you.name}</span>
          <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-200">
            {you.seen ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
            {you.seen ? 'Seen' : 'Blind'}
          </span>
          <span className="text-emerald-200/80">{you.chips} chips</span>
        </div>
        {state.phase === 'showdown' && !you.folded && (
          <div className="text-[11px] font-semibold text-amber-200">
            {evaluateTeenPattiHand(you.cards).categoryLabel}
          </div>
        )}
      </div>

      {/* Actions */}
      {humanTurn && !you.folded && (
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          {!you.seen ? (
            <>
              <button
                type="button"
                data-testid="tp-blind-btn"
                onClick={() => act({ type: 'blind' })}
                className="px-4 py-2 rounded-xl bg-amber-400 text-amber-950 text-xs font-extrabold shadow hover:bg-amber-300 cursor-pointer"
              >
                Blind chaal · {blindCost}
              </button>
              <button
                type="button"
                data-testid="tp-see-btn"
                onClick={() => act({ type: 'see' })}
                className="px-4 py-2 rounded-xl bg-white/15 text-xs font-extrabold hover:bg-white/25 cursor-pointer"
              >
                See cards
              </button>
            </>
          ) : (
            <button
              type="button"
              data-testid="tp-chaal-btn"
              onClick={() => act({ type: 'chaal' })}
              className="px-4 py-2 rounded-xl bg-amber-400 text-amber-950 text-xs font-extrabold shadow hover:bg-amber-300 cursor-pointer"
            >
              Chaal · {chaalCost}
            </button>
          )}
          <button
            type="button"
            data-testid="tp-pack-btn"
            onClick={() => act({ type: 'pack' })}
            className="px-4 py-2 rounded-xl bg-white/10 text-xs font-extrabold hover:bg-white/20 cursor-pointer"
          >
            Pack
          </button>
          {you.seen && activeCount === 2 && (
            <button
              type="button"
              data-testid="tp-show-btn"
              onClick={() => act({ type: 'show' })}
              className="px-4 py-2 rounded-xl bg-rose-500 text-white text-xs font-extrabold shadow hover:bg-rose-400 cursor-pointer"
            >
              Show
            </button>
          )}
        </div>
      )}

      {state.phase === 'showdown' && (
        <div className="mt-4 flex justify-center">
          <button
            type="button"
            data-testid="tp-next-btn"
            onClick={startNextHand}
            className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-amber-400 text-amber-950 text-xs font-extrabold shadow hover:bg-amber-300 cursor-pointer"
          >
            <Play className="w-3.5 h-3.5 fill-current" /> Next hand
          </button>
        </div>
      )}

      {/* Log */}
      <HandLogList
        log={state.log}
        handNumber={state.handNumber}
        textClassName="text-emerald-100/75"
      />
    </div>
  );
};
