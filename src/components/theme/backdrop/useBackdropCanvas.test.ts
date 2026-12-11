import { afterEach, describe, expect, it, vi } from 'vitest';
import { fitBackdropCanvas, runBackdropAnimation } from './useBackdropCanvas';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('shared canvas runtime', () => {
  it('initial dt, 50ms cap ও live speed একইভাবে প্রয়োগ করে এবং loop বন্ধ করে', () => {
    const draw = vi.fn();
    const release = vi.fn();
    const speed = { current: 2 };
    let tick: FrameRequestCallback = () => {};
    vi.spyOn(performance, 'now').mockReturnValue(1000);
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      tick = callback;
      return 42;
    });
    const cancel = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
    const stop = runBackdropAnimation(true, speed, draw, release);
    expect(draw).toHaveBeenLastCalledWith(0, 0.016);
    tick(1200);
    expect(draw).toHaveBeenLastCalledWith(0.1, 0.1);
    speed.current = 0.5;
    tick(1220);
    expect(draw).toHaveBeenLastCalledWith(0.11, 0.01);
    stop();
    expect(release).toHaveBeenCalledOnce();
    expect(cancel).toHaveBeenCalledWith(42);
  });

  it('paused অবস্থায় শুধু initial frame আঁকে', () => {
    const raf = vi.spyOn(window, 'requestAnimationFrame');
    const release = vi.fn();
    const draw = vi.fn();
    const stop = runBackdropAnimation(false, { current: 1 }, draw, release);
    expect(draw).toHaveBeenCalledExactlyOnceWith(0, 0.016);
    expect(raf).not.toHaveBeenCalled();
    stop();
    expect(release).toHaveBeenCalledOnce();
  });

  it('viewport resize অনুসরণ করে, DPR 2-তে সীমিত রাখে ও listener সরায়', () => {
    const canvas = document.createElement('canvas');
    const ctx = { setTransform: vi.fn() };
    vi.stubGlobal('devicePixelRatio', 3);
    const { size, release } = fitBackdropCanvas(canvas, ctx as unknown as CanvasRenderingContext2D);
    expect(canvas.width).toBe(Math.floor(window.innerWidth * 2));
    expect(canvas.style.width).toBe(`${window.innerWidth}px`);
    expect(ctx.setTransform).toHaveBeenLastCalledWith(2, 0, 0, 2, 0, 0);
    const oldWidth = window.innerWidth;
    vi.stubGlobal('innerWidth', oldWidth + 50);
    window.dispatchEvent(new Event('resize'));
    expect(size.width).toBe(oldWidth + 50);
    expect(canvas.width).toBe((oldWidth + 50) * 2);
    release();
    ctx.setTransform.mockClear();
    window.dispatchEvent(new Event('resize'));
    expect(ctx.setTransform).not.toHaveBeenCalled();
  });
});
