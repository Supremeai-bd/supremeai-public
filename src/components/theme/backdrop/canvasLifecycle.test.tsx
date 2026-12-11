import React from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuroraCurtainCanvas } from './AuroraCurtainCanvas';
import { GoldenDawnCanvas } from './GoldenDawnCanvas';
import { MatrixRainCanvas } from './MatrixRainCanvas';
import { NebulaCanvas } from './NebulaCanvas';
import { NeuralMeshCanvas } from './NeuralMeshCanvas';
import { OceanWavesCanvas } from './OceanWavesCanvas';

// বাংলা মন্তব্য: production useRef-এর মতো identity স্থির; শুধু speed বদলে পরীক্ষা।
const mouseRef = { current: { nx: 0.5, ny: 0.5 } };

const renderers = [
  [
    'matrix',
    (animate: boolean, speedMul = 1) => (
      <MatrixRainCanvas
        isDark
        animate={animate}
        speedMul={speedMul}
        palette="neon-emerald"
        density="normal"
      />
    ),
  ],
  [
    'nebula',
    (animate: boolean, speedMul = 1) => (
      <NebulaCanvas isDark animate={animate} speedMul={speedMul} effect="warp-stars" />
    ),
  ],
  [
    'aurora',
    (animate: boolean, speedMul = 1) => (
      <AuroraCurtainCanvas isDark animate={animate} speedMul={speedMul} palette="polar-emerald" />
    ),
  ],
  [
    'ocean',
    (animate: boolean, speedMul = 1) => (
      <OceanWavesCanvas isDark animate={animate} speedMul={speedMul} energy="rolling" />
    ),
  ],
  [
    'dawn',
    (animate: boolean, speedMul = 1) => (
      <GoldenDawnCanvas isDark animate={animate} speedMul={speedMul} sunbeams />
    ),
  ],
  [
    'neural',
    (animate: boolean, speedMul = 1) => (
      <NeuralMeshCanvas
        isDark
        animate={animate}
        speedMul={speedMul}
        mouseRef={mouseRef}
        keyPulse={0}
      />
    ),
  ],
] as const;

describe.each(renderers)('%s canvas lifecycle', (_name, element) => {
  const frames = new Map<number, FrameRequestCallback>();
  let nextId = 0;

  beforeEach(() => {
    frames.clear();
    nextId = 0;
    // বাংলা মন্তব্য: draw চালানো হবে; শুধু browser canvas API ও frame clock mock।
    const gradient = { addColorStop: vi.fn() };
    const context = Object.fromEntries(
      [
        'setTransform',
        'clearRect',
        'fillRect',
        'fillText',
        'beginPath',
        'arc',
        'fill',
        'moveTo',
        'lineTo',
        'closePath',
        'stroke',
      ].map((method) => [method, vi.fn()])
    );
    Object.assign(context, {
      createLinearGradient: vi.fn(() => gradient),
      createRadialGradient: vi.fn(() => gradient),
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      context as unknown as CanvasRenderingContext2D
    );
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      const id = ++nextId;
      frames.set(id, callback);
      return id;
    });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
      frames.delete(id);
    });
    vi.spyOn(window, 'addEventListener');
    vi.spyOn(window, 'removeEventListener');
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('animation frame আঁকে এবং unmount-এ RAF ও resize listener সরায়', () => {
    const view = render(element(true));
    expect(view.container.querySelector('canvas')).toHaveClass('pointer-events-none');
    expect(frames.size).toBe(1);
    const [id, callback] = [...frames][0];
    frames.delete(id);
    act(() => callback(performance.now() + 100));
    expect(frames.size).toBe(1);
    const resizeListener = vi
      .mocked(window.addEventListener)
      .mock.calls.find(([event]) => event === 'resize')?.[1];
    expect(resizeListener).toBeTypeOf('function');
    view.unmount();
    expect(frames.size).toBe(0);
    expect(window.removeEventListener).toHaveBeenCalledWith('resize', resizeListener);
  });

  it('speed পরিবর্তনে loop restart নয়, pause-এ loop বন্ধ ও static canvas থাকে', () => {
    const view = render(element(true));
    const initialFrame = [...frames.keys()][0];
    view.rerender(element(true, 1.6));
    expect([...frames.keys()]).toEqual([initialFrame]);
    view.rerender(element(false));
    expect(frames.size).toBe(0);
    expect(view.container.querySelector('canvas')).not.toBeNull();
    view.rerender(element(true));
    expect(frames.size).toBe(1);
    view.unmount();
    expect(frames.size).toBe(0);
  });

  it('2D context না থাকলে safely canvas রেখে RAF চালায় না', () => {
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValue(null);
    const view = render(element(true));
    expect(view.container.querySelector('canvas')).not.toBeNull();
    expect(frames.size).toBe(0);
  });
});
