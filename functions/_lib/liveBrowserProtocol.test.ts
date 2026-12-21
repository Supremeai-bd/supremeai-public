// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  FRAME_HEIGHT,
  FRAME_WIDTH,
  inputMessage,
  isFrameMessage,
  isReadyMessage,
  nextControlMode,
  scaleToFrame,
} from './liveBrowserProtocol';

describe('liveBrowserProtocol — coordinate scaling (spec item 3)', () => {
  it('maps canvas pixels into the fixed 1280x720 frame space', () => {
    // realX = clickX * (1280 / canvasWidth) → 100 * 2 = 200
    expect(scaleToFrame(100, 50, 640, 360)).toEqual({ x: 200, y: 100 });
    expect(scaleToFrame(0, 0, 1280, 720)).toEqual({ x: 0, y: 0 });
    expect(scaleToFrame(320, 180, 1280, 720)).toEqual({ x: 320, y: 180 });
  });

  it('never divides by zero or negative extents (passthrough)', () => {
    expect(scaleToFrame(10, 10, 0, 0)).toEqual({ x: 10, y: 10 });
    expect(scaleToFrame(10, 10, -640, -360)).toEqual({ x: 10, y: 10 });
  });

  it('frame constants match the server screencast parameters', () => {
    expect(FRAME_WIDTH).toBe(1280);
    expect(FRAME_HEIGHT).toBe(720);
  });
});

describe('liveBrowserProtocol — wire messages', () => {
  it('builds input messages in the documented shape', () => {
    expect(inputMessage('click', { x: 1, y: 2, vw: 640, vh: 360 })).toEqual({
      type: 'input',
      action: 'click',
      data: { x: 1, y: 2, vw: 640, vh: 360 },
    });
    expect(inputMessage('back')).toEqual({ type: 'input', action: 'back', data: {} });
  });

  it('type-narrows frame and ready messages', () => {
    expect(isFrameMessage({ type: 'frame', data: 'Zm9v' })).toBe(true);
    expect(isFrameMessage({ type: 'frame', data: 7 })).toBe(false);
    expect(isFrameMessage(null)).toBe(false);
    expect(isReadyMessage({ type: 'ready', width: 1280, height: 720, format: 'jpeg' })).toBe(true);
    expect(isReadyMessage({ type: 'ready', width: 800, height: 600 })).toBe(false);
  });

  it('toggles Take Control / Hand back to AI', () => {
    expect(nextControlMode('ai')).toBe('human');
    expect(nextControlMode('human')).toBe('ai');
  });
});
