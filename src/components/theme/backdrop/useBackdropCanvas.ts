import { useEffect, useRef, type MutableRefObject } from 'react';

export interface CanvasSetup {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  speedMulRef: MutableRefObject<number>;
}

// বাংলা মন্তব্য: memoized setup বদলালে effect restart; speed ref বদলালে loop অক্ষত।
export function useBackdropCanvas(
  speedMul: number,
  setup: (context: CanvasSetup) => void | (() => void)
) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const speedMulRef = useRef(speedMul);
  speedMulRef.current = speedMul;
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    return setup({ canvas, ctx, speedMulRef });
  }, [setup]);
  return canvasRef;
}

// বাংলা মন্তব্য: একই DPR cap ও resize lifecycle সব viewport canvas ব্যবহার করে।
export function fitBackdropCanvas(canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D) {
  const size = { width: window.innerWidth, height: window.innerHeight };
  const resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    size.width = window.innerWidth;
    size.height = window.innerHeight;
    canvas.width = Math.floor(size.width * dpr);
    canvas.height = Math.floor(size.height * dpr);
    canvas.style.width = `${size.width}px`;
    canvas.style.height = `${size.height}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  resize();
  window.addEventListener('resize', resize);
  return { size, release: () => window.removeEventListener('resize', resize) };
}

// বাংলা মন্তব্য: পুরোনো initial dt, 50ms cap, speed scaling ও cleanup order অক্ষত।
export function runBackdropAnimation(
  animate: boolean,
  speed: MutableRefObject<number>,
  draw: (time: number, scaledDt: number) => void,
  release: () => void
) {
  draw(0, 0.016);
  if (!animate) return release;
  const stop = startBackdropFrames(speed, draw);
  return () => {
    release();
    stop();
  };
}

// বাংলা মন্তব্য: fixed-resolution photo canvas-ও একই clock, speed ও RAF cleanup ব্যবহার করে।
export function startBackdropFrames(
  speed: MutableRefObject<number>,
  draw: (time: number, scaledDt: number) => void,
  frameInterval = 0,
  isCancelled: () => boolean = () => false
) {
  let rafId = 0;
  let prev = performance.now();
  let simTime = 0;
  let lastFrame = 0;
  const tick = (now: number) => {
    if (isCancelled()) return;
    const dt = Math.min(0.05, (now - prev) / 1000);
    prev = now;
    const scaledDt = dt * speed.current;
    simTime += scaledDt;
    if (frameInterval === 0 || now - lastFrame >= frameInterval) {
      lastFrame = now;
      draw(simTime, scaledDt);
    }
    rafId = window.requestAnimationFrame(tick);
  };
  rafId = window.requestAnimationFrame(tick);
  return () => window.cancelAnimationFrame(rafId);
}
