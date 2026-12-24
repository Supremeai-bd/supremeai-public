import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Crosshair, Flame, RotateCcw, Trophy } from 'lucide-react';
import { gameAudio } from '../gameAudio';
import type { AiDifficulty, GameActionEnvelope, PlayMode, RoomSnapshot } from '../types';
import {
  BOARD_SIZE,
  CARROM_POCKETS,
  CENTER,
  FRAME_WIDTH,
  PLAY_MAX,
  PLAY_MIN,
  chooseCarromAiShot,
  computeAimPreview,
  createInitialCarromState,
  fireStriker,
  getStrikerBaselinePoint,
  setStrikerPosition,
  stepCarromPhysics,
  type CarromState,
} from './carromEngine';

export interface CarromBoardProps {
  mode: PlayMode;
  difficulty: AiDifficulty;
  playerNames: string[];
  fourPlayer?: boolean;
  room?: RoomSnapshot | null;
  selfSeat?: number;
  incomingAction?: GameActionEnvelope | null;
  onSendAction?: (actionType: string, payload: unknown, seatOverride?: number) => void;
  onGameEnd?: (outcome: 'win' | 'loss' | 'draw') => void;
  onStateSummary?: (summary: {
    turnLabel: string;
    log: Array<{ id: string | number; label: string; text: string; color?: string }>;
    players: Array<{ name: string; color: string; detail: string; active: boolean; isBot?: boolean; team?: number }>;
  }) => void;
}

function drawCarromBoardBackground(ctx: CanvasRenderingContext2D): void {
  // Outer rosewood frame
  const frameGrad = ctx.createLinearGradient(0, 0, BOARD_SIZE, BOARD_SIZE);
  frameGrad.addColorStop(0, '#5a2815');
  frameGrad.addColorStop(0.5, '#3b190d');
  frameGrad.addColorStop(1, '#4c2010');
  ctx.fillStyle = frameGrad;
  ctx.fillRect(0, 0, BOARD_SIZE, BOARD_SIZE);

  // Inner brass bezel trim
  ctx.strokeStyle = 'rgba(251, 191, 36, 0.35)';
  ctx.lineWidth = 2;
  ctx.strokeRect(FRAME_WIDTH - 2, FRAME_WIDTH - 2, PLAY_MAX - PLAY_MIN + 4, PLAY_MAX - PLAY_MIN + 4);

  // Playing surface (warm powdered birch/maple)
  const surfGrad = ctx.createRadialGradient(CENTER, CENTER, 40, CENTER, CENTER, 380);
  surfGrad.addColorStop(0, '#faecd0');
  surfGrad.addColorStop(0.68, '#edd5ad');
  surfGrad.addColorStop(1, '#dfc08e');
  ctx.fillStyle = surfGrad;
  ctx.fillRect(PLAY_MIN, PLAY_MIN, PLAY_MAX - PLAY_MIN, PLAY_MAX - PLAY_MIN);

  // Subtle horizontal wood grain lines
  ctx.save();
  ctx.strokeStyle = 'rgba(139, 90, 43, 0.045)';
  ctx.lineWidth = 1;
  for (let y = PLAY_MIN + 8; y < PLAY_MAX; y += 9) {
    ctx.beginPath();
    ctx.moveTo(PLAY_MIN, y);
    ctx.lineTo(PLAY_MAX, y);
    ctx.stroke();
  }
  ctx.restore();

  // Four corner pockets
  for (const p of CARROM_POCKETS) {
    ctx.save();
    // Pocket rim
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r + 3, 0, Math.PI * 2);
    ctx.fillStyle = '#291008';
    ctx.fill();
    // Deep pocket hole
    const hole = ctx.createRadialGradient(p.x, p.y, 4, p.x, p.y, p.r);
    hole.addColorStop(0, '#09090b');
    hole.addColorStop(0.85, '#18181b');
    hole.addColorStop(1, '#451a03');
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
    ctx.fillStyle = hole;
    ctx.fill();
    ctx.restore();
  }

  // Diagonal arrows pointing to corner pockets
  ctx.save();
  ctx.strokeStyle = '#3b1c12';
  ctx.lineWidth = 1.6;
  const diagDirs = [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ];
  for (const [dx, dy] of diagDirs) {
    const startX = CENTER + dx * 68;
    const startY = CENTER + dy * 68;
    const endX = CENTER + dx * 204;
    const endY = CENTER + dy * 204;
    ctx.beginPath();
    ctx.moveTo(startX, startY);
    ctx.lineTo(endX, endY);
    ctx.stroke();

    // Small decorative crescent near inner tail
    ctx.beginPath();
    ctx.arc(startX, startY, 12, 0, Math.PI * 2);
    ctx.stroke();

    // Arrowhead
    const angle = Math.atan2(dy, dx);
    ctx.beginPath();
    ctx.moveTo(endX, endY);
    ctx.lineTo(endX - Math.cos(angle - 0.5) * 11, endY - Math.sin(angle - 0.5) * 11);
    ctx.lineTo(endX - Math.cos(angle + 0.5) * 11, endY - Math.sin(angle + 0.5) * 11);
    ctx.closePath();
    ctx.fillStyle = '#3b1c12';
    ctx.fill();
  }
  ctx.restore();

  // Center compass rose artwork
  ctx.save();
  ctx.beginPath();
  ctx.arc(CENTER, CENTER, 62, 0, Math.PI * 2);
  ctx.strokeStyle = '#7f1d1d';
  ctx.lineWidth = 2.4;
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(CENTER, CENTER, 55, 0, Math.PI * 2);
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 1;
  ctx.stroke();

  // 8-point rosette star
  for (let i = 0; i < 8; i++) {
    const a = (Math.PI * i) / 4;
    ctx.beginPath();
    ctx.moveTo(CENTER, CENTER);
    ctx.lineTo(CENTER + Math.cos(a - 0.16) * 20, CENTER + Math.sin(a - 0.16) * 20);
    ctx.lineTo(CENTER + Math.cos(a) * 52, CENTER + Math.sin(a) * 52);
    ctx.lineTo(CENTER + Math.cos(a + 0.16) * 20, CENTER + Math.sin(a + 0.16) * 20);
    ctx.closePath();
    ctx.fillStyle = i % 2 === 0 ? 'rgba(185, 28, 28, 0.72)' : 'rgba(30, 41, 59, 0.72)';
    ctx.fill();
  }

  // Center red dot
  ctx.beginPath();
  ctx.arc(CENTER, CENTER, 15, 0, Math.PI * 2);
  ctx.fillStyle = '#b91c1c';
  ctx.fill();
  ctx.strokeStyle = '#fde68a';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.restore();

  // Four baseline tracks with classic red end circles
  const bases = [
    { x1: PLAY_MIN + 112, y1: PLAY_MAX - 86, x2: PLAY_MAX - 112, y2: PLAY_MAX - 86, horiz: true },
    { x1: PLAY_MIN + 112, y1: PLAY_MIN + 86, x2: PLAY_MAX - 112, y2: PLAY_MIN + 86, horiz: true },
    { x1: PLAY_MIN + 86, y1: PLAY_MIN + 112, x2: PLAY_MIN + 86, y2: PLAY_MAX - 112, horiz: false },
    { x1: PLAY_MAX - 86, y1: PLAY_MIN + 112, x2: PLAY_MAX - 86, y2: PLAY_MAX - 112, horiz: false },
  ];

  for (const b of bases) {
    ctx.save();
    ctx.strokeStyle = '#29150c';
    ctx.lineWidth = 1.6;
    if (b.horiz) {
      ctx.beginPath();
      ctx.moveTo(b.x1, b.y1 - 14);
      ctx.lineTo(b.x2, b.y2 - 14);
      ctx.moveTo(b.x1, b.y1 + 14);
      ctx.lineTo(b.x2, b.y2 + 14);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.moveTo(b.x1 - 14, b.y1);
      ctx.lineTo(b.x2 - 14, b.y2);
      ctx.moveTo(b.x1 + 14, b.y1);
      ctx.lineTo(b.x2 + 14, b.y2);
      ctx.stroke();
    }
    for (const [ex, ey] of [
      [b.x1, b.y1],
      [b.x2, b.y2],
    ]) {
      ctx.beginPath();
      ctx.arc(ex, ey, 14, 0, Math.PI * 2);
      ctx.fillStyle = '#dc2626';
      ctx.fill();
      ctx.strokeStyle = '#1c1917';
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(ex, ey, 9.5, 0, Math.PI * 2);
      ctx.strokeStyle = '#fef2f2';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.restore();
  }
}

export const CarromBoard: React.FC<CarromBoardProps> = ({
  mode,
  difficulty,
  playerNames,
  fourPlayer = false,
  room,
  selfSeat = 0,
  incomingAction,
  onSendAction,
  onGameEnd,
  onStateSummary,
}) => {
  const buildState = useCallback((): CarromState => {
    if (room && room.players.length >= 2) {
      const four = room.maxPlayers === 4;
      const configs = Array.from({ length: four ? 4 : 2 }, (_, idx) => {
        const p = room.players.find((pl) => pl.seat === idx);
        return {
          name: p ? p.name : `Bot ${idx + 1}`,
          isBot: p ? p.isBot : true,
          team: p?.team ?? idx % 2,
          seat: idx,
        };
      });
      return createInitialCarromState({ playerConfigs: configs, fourPlayer: four });
    }
    const count = fourPlayer ? 4 : 2;
    const configs = Array.from({ length: count }, (_, idx) => ({
      name:
        playerNames[idx] ||
        (idx === 0
          ? 'You'
          : mode === 'solo'
            ? `${['Astra', 'Nova', 'Atlas', 'Vega'][idx]} AI`
            : `Player ${idx + 1}`),
      isBot: mode === 'solo' ? idx !== 0 : false,
      team: idx % 2,
      seat: idx,
    }));
    return createInitialCarromState({ playerConfigs: configs, fourPlayer });
  }, [fourPlayer, mode, playerNames, room]);

  const [state, setState] = useState<CarromState>(() => buildState());
  const stateRef = useRef(state);
  stateRef.current = state;

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const bgCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragRef = useRef<{ active: boolean; pullX: number; pullY: number; cancel: boolean }>({
    active: false,
    pullX: 0,
    pullY: 0,
    cancel: false,
  });
  const [isDraggingAim, setIsDraggingAim] = useState(false);
  const lastSeqRef = useRef(-1);
  const recordedWinRef = useRef(false);

  const isOnline = Boolean(room && (mode === 'universal' || mode === 'team') && onSendAction);
  const activeSeat = state.seats[state.activeSeatIdx];
  const isMyTurn = useMemo(() => {
    if (state.phase !== 'aim') return false;
    if (activeSeat.isBot) return false;
    if (isOnline && room) return activeSeat.seat === selfSeat;
    return true;
  }, [activeSeat, isOnline, room, selfSeat, state.phase]);

  const launchShot = useCallback(
    (angle: number, power: number, posT?: number, fromRemote = false) => {
      const cur = stateRef.current;
      if (cur.phase !== 'aim') return;
      if (!fromRemote && isOnline) {
        onSendAction?.(
          'carrom_shot',
          { angle, power, posT: posT ?? cur.strikerPosT },
          cur.seats[cur.activeSeatIdx].seat
        );
      }
      gameAudio.woodStrike(power);
      setState((prev) => fireStriker(prev, angle, power, posT));
    },
    [isOnline, onSendAction]
  );

  const handleRestart = useCallback(
    (fromRemote = false) => {
      recordedWinRef.current = false;
      setState(buildState());
      if (!fromRemote && isOnline) {
        onSendAction?.('carrom_restart', {});
      }
      gameAudio.click();
    },
    [buildState, isOnline, onSendAction]
  );

  // Sync incoming remote actions
  useEffect(() => {
    if (!incomingAction || incomingAction.seq <= lastSeqRef.current) return;
    lastSeqRef.current = incomingAction.seq;
    const payload = (incomingAction.payload || {}) as Record<string, unknown>;
    if (
      incomingAction.type === 'carrom_shot' &&
      typeof payload.angle === 'number' &&
      typeof payload.power === 'number'
    ) {
      launchShot(
        payload.angle,
        payload.power,
        typeof payload.posT === 'number' ? payload.posT : undefined,
        true
      );
    } else if (incomingAction.type === 'carrom_restart') {
      handleRestart(true);
    }
  }, [handleRestart, incomingAction, launchShot]);

  useEffect(() => {
    recordedWinRef.current = false;
    setState(buildState());
  }, [mode, fourPlayer, room?.code, room?.seed]);

  // Record finished match
  useEffect(() => {
    if (state.phase !== 'finished' || recordedWinRef.current) return;
    recordedWinRef.current = true;
    const mySeat = isOnline
      ? state.seats.find((s) => s.seat === selfSeat)
      : state.seats[0];
    if (!mySeat || state.winnerTeam === null) return;
    onGameEnd?.(state.winnerTeam === mySeat.team ? 'win' : 'loss');
  }, [isOnline, onGameEnd, selfSeat, state.phase, state.seats, state.winnerTeam]);

  // Push HUD summary
  useEffect(() => {
    onStateSummary?.({
      turnLabel:
        state.phase === 'finished'
          ? state.statusText
          : `${activeSeat.name} (${activeSeat.color === 'white' ? 'White' : 'Black'})`,
      log: state.log,
      players: state.seats.map((s, idx) => ({
        name: s.name,
        color: s.color === 'white' ? '#f59e0b' : '#334155',
        detail: `${s.color === 'white' ? 'White' : 'Black'} · ${state.scores[s.team]} pts`,
        active: idx === state.activeSeatIdx && state.phase !== 'finished',
        isBot: s.isBot,
        team: state.fourPlayer ? s.team : undefined,
      })),
    });
  }, [activeSeat.color, activeSeat.name, onStateSummary, state]);

  // Smart AI shot
  useEffect(() => {
    if (state.phase !== 'aim' || !activeSeat.isBot) return;
    if (isOnline && room && selfSeat !== 0) return;
    const shot = chooseCarromAiShot(state, difficulty);
    const t1 = window.setTimeout(() => {
      setState((prev) => ({
        ...setStrikerPosition(prev, shot.posT),
        aimAngle: shot.angle,
        power: shot.power,
      }));
    }, 350);
    const t2 = window.setTimeout(() => {
      launchShot(shot.angle, shot.power, shot.posT);
    }, 950);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [state.activeSeatIdx, state.phase, state.turnCount, activeSeat.isBot, difficulty, isOnline, room, selfSeat]);

  // Pre-render static wood board once for crisp 60fps
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const off = document.createElement('canvas');
    off.width = BOARD_SIZE;
    off.height = BOARD_SIZE;
    const ctx = off.getContext('2d');
    if (ctx) drawCarromBoardBackground(ctx);
    bgCanvasRef.current = off;
  }, []);

  // Main physics + canvas render loop
  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();

    const frame = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      let cur = stateRef.current;
      if (cur.phase === 'moving') {
        const res = stepCarromPhysics(cur, dt);
        cur = res.state;
        stateRef.current = cur;
        // Audio events
        for (const ev of res.events) {
          if (ev.kind === 'collision') gameAudio.coinClack(ev.intensity);
          else if (ev.kind === 'wall') gameAudio.coinClack((ev.intensity ?? 0.4) * 0.65);
          else if (ev.kind === 'pocket') gameAudio.pocket();
          else if (ev.kind === 'queen') gameAudio.homeReach();
          else if (ev.kind === 'foul') gameAudio.foul();
          else if (ev.kind === 'win') gameAudio.victory();
        }
        // Only push React state update on turn finish or every frame minimally for live UI
        if (cur.phase !== 'moving') {
          setState(cur);
        }
      }

      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d');
      if (ctx) {
        if (bgCanvasRef.current) {
          ctx.drawImage(bgCanvasRef.current, 0, 0);
        } else {
          drawCarromBoardBackground(ctx);
        }

        // Active seat baseline subtle highlight
        if (cur.phase === 'aim') {
          const seat = cur.seats[cur.activeSeatIdx];
          ctx.save();
          ctx.strokeStyle = seat.color === 'white' ? 'rgba(245, 158, 11, 0.7)' : 'rgba(56, 189, 248, 0.7)';
          ctx.lineWidth = 4;
          ctx.beginPath();
          ctx.moveTo(seat.baseStart.x, seat.baseStart.y);
          ctx.lineTo(seat.baseEnd.x, seat.baseEnd.y);
          ctx.stroke();
          ctx.restore();
        }

        // Draw coins
        for (const c of cur.coins) {
          if (c.pocketed) continue;
          ctx.save();
          // Ground shadow
          ctx.beginPath();
          ctx.arc(c.x + 2, c.y + 3, c.r, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(28, 25, 23, 0.34)';
          ctx.fill();

          if (c.kind === 'white') {
            const g = ctx.createRadialGradient(c.x - 4, c.y - 4, 2, c.x, c.y, c.r);
            g.addColorStop(0, '#ffffff');
            g.addColorStop(0.7, '#f5e6c8');
            g.addColorStop(1, '#d4b483');
            ctx.fillStyle = g;
            ctx.beginPath();
            ctx.arc(c.x, c.y, c.r, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = '#92400e';
            ctx.lineWidth = 1.6;
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(c.x, c.y, c.r * 0.56, 0, Math.PI * 2);
            ctx.strokeStyle = 'rgba(146, 64, 14, 0.45)';
            ctx.lineWidth = 1.2;
            ctx.stroke();
          } else if (c.kind === 'black') {
            const g = ctx.createRadialGradient(c.x - 4, c.y - 4, 2, c.x, c.y, c.r);
            g.addColorStop(0, '#475569');
            g.addColorStop(0.55, '#1e293b');
            g.addColorStop(1, '#020617');
            ctx.fillStyle = g;
            ctx.beginPath();
            ctx.arc(c.x, c.y, c.r, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = '#0f172a';
            ctx.lineWidth = 1.5;
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(c.x, c.y, c.r * 0.56, 0, Math.PI * 2);
            ctx.strokeStyle = 'rgba(226, 232, 240, 0.25)';
            ctx.lineWidth = 1.2;
            ctx.stroke();
          } else if (c.kind === 'queen') {
            const g = ctx.createRadialGradient(c.x - 4, c.y - 4, 2, c.x, c.y, c.r);
            g.addColorStop(0, '#fda4af');
            g.addColorStop(0.45, '#e11d48');
            g.addColorStop(1, '#881337');
            ctx.fillStyle = g;
            ctx.beginPath();
            ctx.arc(c.x, c.y, c.r, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = '#fef08a';
            ctx.lineWidth = 2;
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(c.x, c.y, c.r * 0.45, 0, Math.PI * 2);
            ctx.strokeStyle = '#fef08a';
            ctx.lineWidth = 1.2;
            ctx.stroke();
          } else {
            // Striker
            const g = ctx.createRadialGradient(c.x - 5, c.y - 5, 2, c.x, c.y, c.r);
            g.addColorStop(0, '#fffbeb');
            g.addColorStop(0.6, '#fde68a');
            g.addColorStop(1, '#d97706');
            ctx.fillStyle = g;
            ctx.beginPath();
            ctx.arc(c.x, c.y, c.r, 0, Math.PI * 2);
            ctx.fill();
            ctx.strokeStyle = '#78350f';
            ctx.lineWidth = 2.2;
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(c.x, c.y, c.r * 0.52, 0, Math.PI * 2);
            ctx.strokeStyle = '#0ea5e9';
            ctx.lineWidth = 2.2;
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(c.x, c.y, 3.2, 0, Math.PI * 2);
            ctx.fillStyle = '#0f172a';
            ctx.fill();
          }
          ctx.restore();
        }

        // Aim guide & ghost ball preview when aiming
        if (cur.phase === 'aim' && !cur.seats[cur.activeSeatIdx].isBot) {
          const striker = cur.coins.find((c) => c.kind === 'striker');
          if (striker && !striker.pocketed) {
            const preview = computeAimPreview(cur.coins, striker.x, striker.y, cur.aimAngle);
            ctx.save();
            // Aim line
            ctx.setLineDash([7, 6]);
            ctx.strokeStyle = dragRef.current.cancel
              ? 'rgba(239, 68, 68, 0.55)'
              : 'rgba(15, 23, 42, 0.72)';
            ctx.lineWidth = 2.2;
            ctx.beginPath();
            ctx.moveTo(striker.x, striker.y);
            ctx.lineTo(preview.hitX, preview.hitY);
            ctx.stroke();

            // Ghost striker circle at impact
            ctx.setLineDash([]);
            ctx.beginPath();
            ctx.arc(preview.hitX, preview.hitY, striker.r * 0.85, 0, Math.PI * 2);
            ctx.strokeStyle = preview.targetCoin ? 'rgba(14, 165, 233, 0.8)' : 'rgba(15, 23, 42, 0.35)';
            ctx.lineWidth = 2;
            ctx.stroke();

            // Target deflection line
            if (preview.targetCoin && preview.targetDirX !== undefined && preview.targetDirY !== undefined) {
              ctx.strokeStyle = 'rgba(245, 158, 11, 0.9)';
              ctx.lineWidth = 2.5;
              ctx.beginPath();
              ctx.moveTo(preview.targetCoin.x, preview.targetCoin.y);
              ctx.lineTo(
                preview.targetCoin.x + preview.targetDirX * 85,
                preview.targetCoin.y + preview.targetDirY * 85
              );
              ctx.stroke();
            }

            // Pullback elastic sling indicator
            if (dragRef.current.active && !dragRef.current.cancel) {
              ctx.strokeStyle = 'rgba(225, 29, 72, 0.8)';
              ctx.lineWidth = 3;
              ctx.beginPath();
              ctx.moveTo(striker.x, striker.y);
              ctx.lineTo(dragRef.current.pullX, dragRef.current.pullY);
              ctx.stroke();
              ctx.beginPath();
              ctx.arc(dragRef.current.pullX, dragRef.current.pullY, 7, 0, Math.PI * 2);
              ctx.fillStyle = '#e11d48';
              ctx.fill();
            }

            // Power ring around striker
            const ringColor = cur.power > 0.78 ? '#ef4444' : cur.power > 0.45 ? '#f59e0b' : '#10b981';
            ctx.beginPath();
            ctx.arc(
              striker.x,
              striker.y,
              striker.r + 6,
              -Math.PI / 2,
              -Math.PI / 2 + Math.PI * 2 * cur.power
            );
            ctx.strokeStyle = ringColor;
            ctx.lineWidth = 3.5;
            ctx.stroke();
            ctx.restore();
          }
        }
      }

      rafId = window.requestAnimationFrame(frame);
    };

    rafId = window.requestAnimationFrame(frame);
    return () => window.cancelAnimationFrame(rafId);
  }, []);

  // Full keyboard controls
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const key = e.key.toLowerCase();
      if (key === 'r') { e.preventDefault(); handleRestart(); return; }
      if (!isMyTurn) return;

      const fine = e.shiftKey ? 0.3 : 1;
      if (e.key === 'ArrowLeft' || key === 'a') {
        e.preventDefault();
        setState((prev) => setStrikerPosition(prev, prev.strikerPosT - 0.05 * fine));
      } else if (e.key === 'ArrowRight' || key === 'd') {
        e.preventDefault();
        setState((prev) => setStrikerPosition(prev, prev.strikerPosT + 0.05 * fine));
      } else if (e.key === 'ArrowUp' || key === 'w') {
        e.preventDefault();
        setState((prev) => ({ ...prev, aimAngle: prev.aimAngle - 0.055 * fine }));
      } else if (e.key === 'ArrowDown' || key === 's') {
        e.preventDefault();
        setState((prev) => ({ ...prev, aimAngle: prev.aimAngle + 0.055 * fine }));
      } else if (key === 'q' || key === '-') {
        e.preventDefault();
        setState((prev) => ({ ...prev, power: Math.max(0.12, prev.power - 0.06) }));
      } else if (key === 'e' || key === '=' || key === '+') {
        e.preventDefault();
        setState((prev) => ({ ...prev, power: Math.min(1, prev.power + 0.06) }));
      } else if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        const cur = stateRef.current;
        launchShot(cur.aimAngle, cur.power, cur.strikerPosT);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleRestart, isMyTurn, launchShot]);

  // Convert pointer event into board 600×600 coords
  const toBoardCoord = (e: React.PointerEvent<HTMLCanvasElement>): { x: number; y: number } => {
    const rect = e.currentTarget.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * BOARD_SIZE,
      y: ((e.clientY - rect.top) / rect.height) * BOARD_SIZE,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isMyTurn) return;
    const pt = toBoardCoord(e);
    const cur = stateRef.current;
    const striker = cur.coins.find((c) => c.kind === 'striker');
    if (!striker) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const dist = Math.hypot(pt.x - striker.x, pt.y - striker.y);
    if (dist <= 44) {
      dragRef.current = { active: true, pullX: pt.x, pullY: pt.y, cancel: true };
      setIsDraggingAim(true);
    } else {
      // Tap anywhere on board aims striker toward tap!
      const angle = Math.atan2(pt.y - striker.y, pt.x - striker.x);
      setState((prev) => ({ ...prev, aimAngle: angle }));
      dragRef.current = { active: true, pullX: pt.x, pullY: pt.y, cancel: false };
      setIsDraggingAim(true);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragRef.current.active || !isMyTurn) return;
    const pt = toBoardCoord(e);
    const striker = stateRef.current.coins.find((c) => c.kind === 'striker');
    if (!striker) return;
    const dx = striker.x - pt.x;
    const dy = striker.y - pt.y;
    const pullDist = Math.hypot(dx, dy);
    dragRef.current.pullX = pt.x;
    dragRef.current.pullY = pt.y;
    dragRef.current.cancel = pullDist < 22;

    if (pullDist >= 22) {
      const angle = Math.atan2(dy, dx);
      const power = Math.min(1, Math.max(0.12, (pullDist - 20) / 145));
      setState((prev) => ({ ...prev, aimAngle: angle, power }));
    }
  };

  const handlePointerUp = () => {
    if (!dragRef.current.active) return;
    const shouldFire = !dragRef.current.cancel && isMyTurn;
    dragRef.current.active = false;
    setIsDraggingAim(false);
    if (shouldFire) {
      const cur = stateRef.current;
      launchShot(cur.aimAngle, cur.power, cur.strikerPosT);
    }
  };

  const strikerPosLabel = getStrikerBaselinePoint(activeSeat, state.strikerPosT);
  void strikerPosLabel;

  return (
    <div className="flex flex-col items-center gap-3 w-full max-w-[660px] mx-auto select-none">
      {/* Score & Status Header */}
      <div className="w-full flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-2xl border border-slate-200/70 dark:border-slate-800 bg-white/85 dark:bg-slate-900/75 backdrop-blur-sm shadow-sm">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-amber-50 dark:bg-amber-500/15 border border-amber-200/70 dark:border-amber-500/30">
            <span className="w-3 h-3 rounded-full bg-[#f5e6c8] border border-amber-800" />
            <span className="text-xs font-extrabold text-slate-900 dark:text-white tabular-nums">
              {state.scores[0]}
            </span>
          </div>
          <div className="text-xs font-bold text-slate-400">vs</div>
          <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-300/70 dark:border-slate-700">
            <span className="w-3 h-3 rounded-full bg-slate-900 border border-slate-500" />
            <span className="text-xs font-extrabold text-slate-900 dark:text-white tabular-nums">
              {state.scores[1]}
            </span>
          </div>
          {state.queenState !== 'board' && (
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-600 dark:text-rose-400">
              {state.queenState === 'pending'
                ? 'Cover Queen!'
                : `Queen: T${(state.queenCoveredByTeam ?? 0) + 1}`}
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={() => handleRestart()}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-medium border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
          title="Restart match (R)"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">New</span>
        </button>
      </div>

      {/* Turn text */}
      <p className="text-xs font-medium text-slate-600 dark:text-slate-300 text-center px-2">
        {state.statusText}
      </p>

      {/* Canvas Board */}
      <div className="relative w-full aspect-square max-w-[540px] rounded-2xl overflow-hidden shadow-2xl border-2 border-amber-900/40 touch-none">
        <canvas
          ref={canvasRef}
          width={BOARD_SIZE}
          height={BOARD_SIZE}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          className={`w-full h-full block ${isMyTurn ? (isDraggingAim ? 'cursor-grabbing' : 'cursor-crosshair') : 'cursor-default'}`}
          data-testid="carrom-canvas"
        />

        {state.phase === 'finished' && (
          <div className="absolute inset-0 bg-slate-950/60 backdrop-blur-[2px] flex items-center justify-center p-4">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl p-5 shadow-2xl text-center max-w-xs w-full space-y-3">
              <div className="w-12 h-12 mx-auto rounded-full bg-amber-100 dark:bg-amber-500/20 flex items-center justify-center">
                <Trophy className="w-6 h-6 text-amber-500" />
              </div>
              <h3 className="text-lg font-extrabold text-slate-900 dark:text-white">
                Team {state.winnerTeam === 0 ? 'White' : 'Black'} Wins!
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Final Score: White {state.scores[0]} — Black {state.scores[1]}
              </p>
              <button
                type="button"
                onClick={() => handleRestart()}
                className="w-full py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-orange-600 text-white text-sm font-bold cursor-pointer hover:opacity-95"
              >
                Play Again
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Striker Baseline Slider + Power + Fire Controls (works beautifully on mobile & keyboard!) */}
      <div className="w-full max-w-[540px] flex flex-col gap-2.5 px-4 py-3 rounded-2xl border border-slate-200/70 dark:border-slate-800 bg-white/90 dark:bg-slate-900/80 shadow-sm">
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={!isMyTurn}
            onClick={() => setState((prev) => setStrikerPosition(prev, prev.strikerPosT - 0.08))}
            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
            aria-label="Slide striker left"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <div className="flex-1 flex flex-col gap-0.5">
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              disabled={!isMyTurn}
              value={state.strikerPosT}
              onChange={(e) => {
                const v = Number(e.target.value);
                setState((prev) => setStrikerPosition(prev, v));
              }}
              aria-label="Striker position"
              className="w-full accent-amber-500 cursor-pointer disabled:opacity-40"
            />
          </div>
          <button
            type="button"
            disabled={!isMyTurn}
            onClick={() => setState((prev) => setStrikerPosition(prev, prev.strikerPosT + 0.08))}
            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
            aria-label="Slide striker right"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 flex-1 min-w-[160px]">
            <Flame className="w-4 h-4 text-orange-500 shrink-0" />
            <input
              type="range"
              min={0.12}
              max={1}
              step={0.02}
              disabled={!isMyTurn}
              value={state.power}
              onChange={(e) => setState((prev) => ({ ...prev, power: Number(e.target.value) }))}
              aria-label="Shot power"
              className="flex-1 accent-orange-500 cursor-pointer disabled:opacity-40"
            />
            <span className="text-[11px] font-bold font-mono text-slate-600 dark:text-slate-300 w-9 text-right tabular-nums">
              {Math.round(state.power * 100)}%
            </span>
          </div>

          <button
            type="button"
            disabled={!isMyTurn}
            onClick={() => launchShot(state.aimAngle, state.power, state.strikerPosT)}
            data-testid="carrom-fire-btn"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-amber-500 to-rose-500 text-white text-xs font-bold shadow-md hover:opacity-95 disabled:opacity-40 cursor-pointer transition-opacity"
          >
            <Crosshair className="w-3.5 h-3.5" />
            <span>{isMyTurn ? 'Strike (Space)' : state.phase === 'moving' ? 'Moving...' : 'AI Turn'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
