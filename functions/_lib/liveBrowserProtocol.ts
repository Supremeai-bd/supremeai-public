/**
 * Live Remote Browser frontend contract (#1997) — pure, dependency-free.
 *
 * The canvas component (Tauri app, other repo) and the edge token issuer
 * both consume this module, so the wire protocol and the spec's coordinate
 * formula live in ONE place:
 *
 *   realX = clickX × (frameWidth / canvasWidth)     [spec, item 3]
 *
 * Frame space is fixed by the server's screencast parameters
 * (browser/live_cast.py): jpeg, 1280×720, quality 65.
 */

export const FRAME_WIDTH = 1280;
export const FRAME_HEIGHT = 720;

export type InputAction =
  'click' | 'mousemove' | 'wheel' | 'keydown' | 'type' | 'navigate' | 'back' | 'forward';

export interface InputData {
  x?: number;
  y?: number;
  /** Canvas display width/height — enables server-side scaling when present. */
  vw?: number;
  vh?: number;
  button?: 'left' | 'right' | 'middle';
  click_count?: number;
  delay?: number;
  key?: string;
  text?: string;
  url?: string;
  delta_x?: number;
  delta_y?: number;
}

export interface InputMessage {
  type: 'input';
  action: InputAction;
  data: InputData;
}

export interface FrameMessage {
  type: 'frame';
  data: string;
  metadata: Record<string, unknown>;
  cdp_session_id?: unknown;
}

export interface ReadyMessage {
  type: 'ready';
  width: number;
  height: number;
  format: 'jpeg';
}

/** "Take Control / Hand back to AI" toggle (spec item 3). */
export type ControlMode = 'ai' | 'human';

export function nextControlMode(current: ControlMode): ControlMode {
  return current === 'ai' ? 'human' : 'ai';
}

/**
 * Canvas → frame coordinate mapping (server applies the same formula when
 * `vw`/`vh` accompany the input; without them coordinates are already
 * frame-space). Zero/negative extents never divide — they pass through.
 */
export function scaleToFrame(
  clickX: number,
  clickY: number,
  canvasWidth: number,
  canvasHeight: number
): { x: number; y: number } {
  const sx = canvasWidth > 0 ? FRAME_WIDTH / canvasWidth : 1;
  const sy = canvasHeight > 0 ? FRAME_HEIGHT / canvasHeight : 1;
  return { x: clickX * sx, y: clickY * sy };
}

export function inputMessage(action: InputAction, data: InputData = {}): InputMessage {
  return { type: 'input', action, data };
}

export function isFrameMessage(message: unknown): message is FrameMessage {
  if (typeof message !== 'object' || message === null) return false;
  const m = message as Record<string, unknown>;
  return m.type === 'frame' && typeof m.data === 'string';
}

export function isReadyMessage(message: unknown): message is ReadyMessage {
  if (typeof message !== 'object' || message === null) return false;
  const m = message as Record<string, unknown>;
  return m.type === 'ready' && m.width === FRAME_WIDTH && m.height === FRAME_HEIGHT;
}
