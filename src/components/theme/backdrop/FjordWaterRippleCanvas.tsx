import React, { useEffect, useRef } from 'react';
import { startBackdropFrames } from './useBackdropCanvas';

export const FjordWaterRippleCanvas: React.FC<{
  photoSrc: string;
  isDark: boolean;
  animate: boolean;
  speedMul: number;
  intensity: 'calm' | 'lively' | 'off';
  /** ছবির কোন উচ্চতা (0–1) থেকে পানি শুরু — Celestial Lake-এ দিগন্ত একটু নিচে। */
  waterStart?: number;
  /** রাতের ছবিতে (Celestial Lake) ব্যাকড্রপের nocturnal ফিল্টারের সাথে মিলিয়ে উজ্জ্বলতা। */
  nocturnal?: boolean;
}> = ({ photoSrc, isDark, animate, speedMul, intensity, waterStart = 0.56, nocturnal = false }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const speedMulRef = useRef(speedMul);
  speedMulRef.current = speedMul;

  useEffect(() => {
    if (intensity === 'off') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let isCancelled = false;
    const img = new Image();
    img.src = photoSrc;

    const W = 720;
    const H = 260;
    canvas.width = W;
    canvas.height = H;

    const ampMul = intensity === 'calm' ? 0.55 : 1.15;

    const glints = Array.from({ length: 18 }, (_, i) => ({
      x: (i * 137) % W,
      y: 16 + ((i * 41) % (H - 32)),
      len: 42 + ((i * 23) % 85),
      speed: (i % 2 === 0 ? 1 : -1) * (10 + (i % 5) * 4),
      phase: i * 0.9,
      thickness: 1.2 + (i % 3) * 0.7,
    }));

    const renderFrame = (t: number) => {
      if (!img.complete || img.naturalWidth === 0) return;

      const vw = Math.max(window.innerWidth, 1);
      const vh = Math.max(window.innerHeight, 1);
      const imgAspect = img.naturalWidth / img.naturalHeight;
      const viewAspect = vw / vh;

      let cropW = img.naturalWidth;
      let cropH = img.naturalHeight;
      let cropX = 0;
      let cropY = 0;
      if (viewAspect > imgAspect) {
        cropH = img.naturalWidth / viewAspect;
        cropY = (img.naturalHeight - cropH) * 0.5;
      } else {
        cropW = img.naturalHeight * viewAspect;
        cropX = (img.naturalWidth - cropW) * 0.5;
      }

      const waterStartSrcY = cropY + cropH * waterStart;
      const waterSrcH = cropH * (1 - waterStart);

      ctx.clearRect(0, 0, W, H);

      const stripH = 2;
      for (let dy = 0; dy < H; dy += stripH) {
        const ny = dy / H;
        const wavePrimary = Math.sin(ny * 42 - t * 2.2) * (0.9 + ny * 6.5) * ampMul;
        const waveSecondary = Math.cos(ny * 23 + t * 1.4) * (0.5 + ny * 2.8) * ampMul;
        const dx = wavePrimary + waveSecondary;

        const sy = waterStartSrcY + ny * waterSrcH;
        const sh = Math.max(1, (stripH / H) * waterSrcH);

        ctx.drawImage(img, cropX, sy, cropW, sh, dx - 10, dy, W + 20, stripH + 0.5);
      }

      ctx.save();
      for (const g of glints) {
        const ny = g.y / H;
        const gx = ((g.x + t * g.speed) % (W + g.len * 2)) - g.len;
        const pulse = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * 1.5 + g.phase));
        const alpha = (isDark ? 0.18 : 0.3) * pulse * (0.4 + ny * 0.6);

        const grad = ctx.createLinearGradient(gx, g.y, gx + g.len, g.y);
        const color = isDark ? `rgba(125, 211, 252, ${alpha})` : `rgba(255, 255, 255, ${alpha})`;
        grad.addColorStop(0, 'rgba(255,255,255,0)');
        grad.addColorStop(0.5, color);
        grad.addColorStop(1, 'rgba(255,255,255,0)');

        ctx.fillStyle = grad;
        ctx.fillRect(gx, g.y, g.len, g.thickness * (0.7 + ny * 0.8));
      }
      ctx.restore();
    };

    const onLoad = () => {
      if (!isCancelled) renderFrame(0);
    };
    img.addEventListener('load', onLoad);
    if (img.complete) renderFrame(0);

    if (!animate) {
      return () => {
        isCancelled = true;
        img.removeEventListener('load', onLoad);
      };
    }

    const stop = startBackdropFrames(speedMulRef, renderFrame, 33, () => isCancelled);
    return () => {
      isCancelled = true;
      img.removeEventListener('load', onLoad);
      stop();
    };
  }, [photoSrc, isDark, animate, intensity, waterStart]);

  if (intensity === 'off') return null;

  return (
    <canvas
      ref={canvasRef}
      className="block w-full h-full pointer-events-none"
      style={{
        filter: nocturnal
          ? 'brightness(0.88) contrast(1.08) saturate(1.04)'
          : isDark
            ? 'brightness(0.56) contrast(1.14) saturate(0.85)'
            : 'brightness(1.02) contrast(1.03) saturate(1.04)',
      }}
    />
  );
};
