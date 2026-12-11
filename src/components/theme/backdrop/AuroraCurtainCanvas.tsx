import React, { useCallback } from 'react';
import { useBackdropCanvas, fitBackdropCanvas, runBackdropAnimation } from './useBackdropCanvas';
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
  const canvasRef = useBackdropCanvas(
    speedMul,
    useCallback(
      ({ canvas, ctx, speedMulRef }) => {
        const { size, release } = fitBackdropCanvas(canvas, ctx);

        const colors = AURORA_PALETTES[palette] || AURORA_PALETTES['polar-emerald'];
        const stars = Array.from({ length: Math.max(20, starCount) }, (_, i) => ({
          x: ((i * 97) % 1000) / 1000,
          y: ((i * 53) % 620) / 1000,
          r: 0.8 + (i % 3) * 0.55,
          phase: i * 0.7,
        }));

        const draw = (t: number) => {
          ctx.clearRect(0, 0, size.width, size.height);

          // Polar starfield (visible subtly in light mode too!)
          for (const s of stars) {
            const twinkle = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * 1.8 + s.phase));
            const alpha = twinkle * (isDark ? 0.85 : 0.38);
            ctx.fillStyle = isDark
              ? `rgba(224, 252, 245, ${alpha.toFixed(2)})`
              : `rgba(15, 118, 110, ${alpha.toFixed(2)})`;
            ctx.beginPath();
            ctx.arc(s.x * size.width, s.y * size.height, s.r, 0, Math.PI * 2);
            ctx.fill();
          }

          // Sweeping vertical curtain ribbons
          const activeRibbons = Math.max(1, Math.min(5, ribbonCount));
          const stepX = Math.max(10, Math.floor(size.width / 95));
          for (let r = 0; r < activeRibbons; r++) {
            const rgb = colors[r % colors.length];
            const baseY = size.height * (0.28 + r * 0.08);
            const curtainH = size.height * (0.26 + r * 0.05);

            for (let x = 0; x <= size.width; x += stepX) {
              const nx = x / Math.max(size.width, 1);
              const wave =
                Math.sin(nx * 5.2 + t * (0.65 + r * 0.18) + r * 1.7) * (size.height * 0.07) +
                Math.cos(nx * 9.5 - t * 0.45 + r) * (size.height * 0.035);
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

        return runBackdropAnimation(animate, speedMulRef, draw, release);
      },
      [isDark, animate, palette, starCount, ribbonCount, glowIntensity]
    )
  );

  return <canvas ref={canvasRef} className="absolute inset-0 w-full h-full pointer-events-none" />;
};
