import React, { useEffect, useRef } from 'react';
import { AURORA_PALETTES } from './scenes';

/**
 * Real-time undulating Aurora Borealis vertical light curtains & polar starfield.
 */
export const AuroraCurtainCanvas: React.FC<{
  isDark: boolean;
  animate: boolean;
  speedMul: number;
  palette: keyof typeof AURORA_PALETTES;
  starCount?: number;
  ribbonCount?: number;
  glowIntensity?: number;
}> = ({
  isDark,
  animate,
  speedMul,
  palette,
  starCount = 70,
  ribbonCount = 3,
  glowIntensity = 0.9,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const speedMulRef = useRef(speedMul);
  speedMulRef.current = speedMul;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let W = window.innerWidth;
    let H = window.innerHeight;
    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      W = window.innerWidth;
      H = window.innerHeight;
      canvas.width = Math.floor(W * dpr);
      canvas.height = Math.floor(H * dpr);
      canvas.style.width = `${W}px`;
      canvas.style.height = `${H}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize);

    const colors = AURORA_PALETTES[palette] || AURORA_PALETTES['polar-emerald'];
    const stars = Array.from({ length: Math.max(20, starCount) }, (_, i) => ({
      x: ((i * 97) % 1000) / 1000,
      y: ((i * 53) % 620) / 1000,
      r: 0.8 + (i % 3) * 0.55,
      phase: i * 0.7,
    }));

    const draw = (t: number) => {
      ctx.clearRect(0, 0, W, H);

      // Polar starfield (visible subtly in light mode too!)
      for (const s of stars) {
        const twinkle = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * 1.8 + s.phase));
        const alpha = twinkle * (isDark ? 0.85 : 0.38);
        ctx.fillStyle = isDark
          ? `rgba(224, 252, 245, ${alpha.toFixed(2)})`
          : `rgba(15, 118, 110, ${alpha.toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(s.x * W, s.y * H, s.r, 0, Math.PI * 2);
        ctx.fill();
      }

      // Sweeping vertical curtain ribbons
      const activeRibbons = Math.max(1, Math.min(5, ribbonCount));
      const stepX = Math.max(10, Math.floor(W / 95));
      for (let r = 0; r < activeRibbons; r++) {
        const rgb = colors[r % colors.length];
        const baseY = H * (0.28 + r * 0.08);
        const curtainH = H * (0.26 + r * 0.05);

        for (let x = 0; x <= W; x += stepX) {
          const nx = x / Math.max(W, 1);
          const wave =
            Math.sin(nx * 5.2 + t * (0.65 + r * 0.18) + r * 1.7) * (H * 0.07) +
            Math.cos(nx * 9.5 - t * 0.45 + r) * (H * 0.035);
          const shimmer = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(nx * 18 + t * 1.4 + r * 2.3));
          const topY = baseY + wave - curtainH * (0.55 + shimmer * 0.45);
          const botY = baseY + wave + curtainH * 0.28;
          const alpha = shimmer * (isDark ? 0.34 : 0.22) * glowIntensity;

          const grad = ctx.createLinearGradient(x, botY, x, topY);
          grad.addColorStop(0, `rgba(${rgb}, 0)`);
          grad.addColorStop(0.25, `rgba(${rgb}, ${alpha.toFixed(3)})`);
          grad.addColorStop(0.6, `rgba(${rgb}, ${(alpha * 0.55).toFixed(3)})`);
          grad.addColorStop(1, `rgba(${rgb}, 0)`);

          ctx.fillStyle = grad;
          ctx.fillRect(x, topY, stepX + 1.5, botY - topY);
        }
      }
    };

    draw(0);
    if (!animate) return () => window.removeEventListener('resize', resize);

    let rafId = 0;
    let prev = performance.now();
    let simTime = 0;
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - prev) / 1000);
      prev = now;
      simTime += dt * speedMulRef.current;
      draw(simTime);
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.removeEventListener('resize', resize);
      window.cancelAnimationFrame(rafId);
    };
  }, [isDark, animate, palette, starCount, ribbonCount, glowIntensity]);

  return <canvas ref={canvasRef} className="absolute inset-0 w-full h-full pointer-events-none" />;
};
