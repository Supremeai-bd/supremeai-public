import React, { useCallback } from 'react';
import { useBackdropCanvas } from './useBackdropCanvas';
import { MATRIX_GLYPHS, MATRIX_PALETTES } from './scenes';

export const MatrixRainCanvas: React.FC<{
  isDark: boolean;
  animate: boolean;
  speedMul: number;
  palette: keyof typeof MATRIX_PALETTES;
  density: 'sparse' | 'normal' | 'overdrive';
  particleCount?: number;
  glowIntensity?: number;
}> = ({ isDark, animate, speedMul, palette, density, particleCount = 96, glowIntensity = 1 }) => {
  const canvasRef = useBackdropCanvas(
    speedMul,
    useCallback(
      ({ canvas, ctx, speedMulRef }) => {
        const colors = MATRIX_PALETTES[palette] || MATRIX_PALETTES['neon-emerald'];
        let rafId = 0;
        const densityScale = Math.max(0.75, Math.min(1.3, particleCount / 96));
        const baseSize = density === 'overdrive' ? 13 : density === 'sparse' ? 19 : 15;
        const fontSize = Math.max(11, Math.round(baseSize / densityScale));
        const clampedGlow = Math.max(0.5, Math.min(1.2, glowIntensity));
        let columns = 0;
        let drops: number[] = [];
        let speeds: number[] = [];
        let isSecondaryCol: boolean[] = [];

        const resize = () => {
          const dpr = Math.min(window.devicePixelRatio || 1, 2);
          const width = window.innerWidth;
          const height = window.innerHeight;
          canvas.width = Math.floor(width * dpr);
          canvas.height = Math.floor(height * dpr);
          canvas.style.width = `${width}px`;
          canvas.style.height = `${height}px`;
          ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

          columns = Math.max(12, Math.floor(width / fontSize));
          drops = Array.from({ length: columns }, (_, i) => ((i * 7) % 45) - 10);
          speeds = Array.from({ length: columns }, (_, i) => 0.45 + ((i * 13) % 7) * 0.09);
          isSecondaryCol = Array.from({ length: columns }, (_, i) => i % 6 === 0);
        };

        resize();
        window.addEventListener('resize', resize);

        const drawStaticFrame = () => {
          const width = window.innerWidth;
          const height = window.innerHeight;
          ctx.clearRect(0, 0, width, height);
          ctx.font = `600 ${fontSize}px "JetBrains Mono", monospace`;

          for (let i = 0; i < columns; i++) {
            const x = i * fontSize;
            const maxRows = Math.floor(height / fontSize);
            const tailLen = 9;
            const headRow = ((i * 5) % Math.max(12, maxRows - 4)) + 4;
            const sec = isSecondaryCol[i];

            for (let t = 0; t < tailLen; t++) {
              const row = headRow - t;
              if (row < 0) continue;
              const glyph = MATRIX_GLYPHS[(i * 11 + row * 3) % MATRIX_GLYPHS.length];
              const alpha = Math.max(0.1, (1 - t / tailLen) * (isDark ? 0.68 : 0.42));
              const rgb = sec
                ? isDark
                  ? colors.darkSecondary
                  : colors.lightSecondary
                : isDark
                  ? colors.darkPrimary
                  : colors.lightPrimary;
              ctx.fillStyle = `rgba(${rgb}, ${alpha})`;
              ctx.fillText(glyph, x, row * fontSize);
            }
          }
        };

        if (!animate) {
          drawStaticFrame();
          return () => window.removeEventListener('resize', resize);
        }

        let lastTime = 0;
        const step = (time: number) => {
          const frameInterval = Math.max(16, Math.round(38 / Math.max(0.25, speedMulRef.current)));
          if (time - lastTime >= frameInterval) {
            lastTime = time;
            const width = window.innerWidth;
            const height = window.innerHeight;

            ctx.fillStyle = isDark ? colors.darkFade : colors.lightFade;
            ctx.fillRect(0, 0, width, height);

            ctx.font = `600 ${fontSize}px "JetBrains Mono", monospace`;

            for (let i = 0; i < columns; i++) {
              const glyph = MATRIX_GLYPHS[Math.floor(Math.random() * MATRIX_GLYPHS.length)];
              const x = i * fontSize;
              const y = Math.floor(drops[i]) * fontSize;
              const sec = isSecondaryCol[i] || Math.random() > 0.93;
              const rgb = sec
                ? isDark
                  ? colors.darkSecondary
                  : colors.lightSecondary
                : isDark
                  ? colors.darkPrimary
                  : colors.lightPrimary;

              ctx.fillStyle = `rgba(${rgb}, ${Math.min(0.98, (isDark ? 0.92 : 0.72) * clampedGlow).toFixed(2)})`;

              if (y > 0 && y < height + fontSize) {
                ctx.fillText(glyph, x, y);
              }

              if (y > height && Math.random() > 0.97) {
                drops[i] = 0;
              } else {
                drops[i] += speeds[i] * (density === 'overdrive' ? 1.15 : 0.95);
              }
            }
          }
          rafId = window.requestAnimationFrame(step);
        };

        rafId = window.requestAnimationFrame(step);
        return () => {
          window.removeEventListener('resize', resize);
          window.cancelAnimationFrame(rafId);
        };
      },
      [isDark, animate, palette, density, particleCount, glowIntensity]
    )
  );

  return <canvas ref={canvasRef} className="absolute inset-0 w-full h-full pointer-events-none" />;
};
