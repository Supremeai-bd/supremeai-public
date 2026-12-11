import React, { useCallback } from 'react';
import { useBackdropCanvas, startBackdropFrames } from './useBackdropCanvas';
import type { CanvasSetup } from './useBackdropCanvas';
import type { LiveThemeId } from '../../../data/themePresets';
import { MIST_PRESETS } from './presets';

export const AtmosphericMistCanvas: React.FC<{
  themeId: LiveThemeId;
  isDark: boolean;
  animate: boolean;
  speedMul: number;
  densityMul?: number;
  puffCount?: number;
}> = ({ themeId, isDark, animate, speedMul, densityMul = 1, puffCount }) => {
  const preset = MIST_PRESETS[themeId];
  const setup = useCallback(
    ({ canvas, ctx, speedMulRef }: CanvasSetup) => {
      if (!preset) return;

      const W = 640;
      const H = 360;
      canvas.width = W;
      canvas.height = H;

      const activeCount = Math.max(6, puffCount || preset.count);
      const puffs = Array.from({ length: activeCount }, (_, i) => {
        const layer = i % 3;
        const yFrac = preset.yMin + ((i * 0.29) % 1) * (preset.yMax - preset.yMin);
        return {
          baseX: (i / activeCount) * (W + 280) - 140,
          baseY: yFrac * H,
          rx: (110 + ((i * 37) % 110)) * (layer === 2 ? 1.15 : 0.9),
          ry: 16 + ((i * 13) % 24),
          speed: (14 + layer * 9 + (i % 4) * 3) * preset.speedScale * (i % 5 === 0 ? -0.65 : 1),
          bobAmp: 4 + (i % 4) * 2,
          phase: i * 1.17,
          alphaMul: 0.55 + ((i * 19) % 45) / 100,
        };
      });

      const drawMist = (t: number) => {
        ctx.clearRect(0, 0, W, H);
        const rgb = isDark ? preset.rgbDark : preset.rgbLight;
        const baseAlpha = (isDark ? preset.opacityDark : preset.opacityLight) * densityMul;

        for (const p of puffs) {
          const span = W + p.rx * 2.4;
          const rawX = p.baseX + t * p.speed;
          const wrappedX = ((((rawX + p.rx * 1.2) % span) + span) % span) - p.rx * 1.2;
          const cy = p.baseY + Math.sin(t * 0.45 + p.phase) * p.bobAmp;
          const alpha = Math.min(
            0.9,
            baseAlpha * p.alphaMul * (0.78 + 0.22 * Math.sin(t * 0.6 + p.phase))
          );

          ctx.save();
          ctx.translate(wrappedX, cy);
          ctx.scale(1, p.ry / p.rx);
          const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, p.rx);
          grad.addColorStop(0, `rgba(${rgb}, ${alpha.toFixed(3)})`);
          grad.addColorStop(0.45, `rgba(${rgb}, ${(alpha * 0.52).toFixed(3)})`);
          grad.addColorStop(1, `rgba(${rgb}, 0)`);
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(0, 0, p.rx, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
      };

      drawMist(0);
      if (!animate) return;

      return startBackdropFrames(speedMulRef, drawMist, 33);
    },
    [preset, isDark, animate, densityMul, puffCount]
  );
  const canvasRef = useBackdropCanvas(speedMul, setup);

  if (!preset) return null;

  return <canvas ref={canvasRef} className="absolute inset-0 w-full h-full pointer-events-none" />;
};
