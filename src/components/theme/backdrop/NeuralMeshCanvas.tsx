import React, { useCallback, useRef } from 'react';
import { useBackdropCanvas, fitBackdropCanvas, runBackdropAnimation } from './useBackdropCanvas';

/**
 * Autonomous Neural Network Constellation with travelling signal pulses for Studio Neural.
 */
export const NeuralMeshCanvas: React.FC<{
  isDark: boolean;
  animate: boolean;
  speedMul: number;
  mouseRef: React.MutableRefObject<{ nx: number; ny: number }>;
  keyPulse: number;
  nodeCount?: number;
  glowIntensity?: number;
}> = ({ isDark, animate, speedMul, mouseRef, keyPulse, nodeCount = 46, glowIntensity = 0.88 }) => {
  const pulseRef = useRef(keyPulse);
  pulseRef.current = keyPulse;

  const canvasRef = useBackdropCanvas(
    speedMul,
    useCallback(
      ({ canvas, ctx, speedMulRef }) => {
        const { size, release } = fitBackdropCanvas(canvas, ctx);

        const nodes = Array.from({ length: Math.max(18, nodeCount) }, (_, i) => ({
          x: ((i * 79) % 1000) / 1000,
          y: ((i * 131) % 1000) / 1000,
          vx: (((i * 37) % 100) / 100 - 0.5) * 0.036,
          vy: (((i * 61) % 100) / 100 - 0.5) * 0.036,
          r: 2 + (i % 3) * 0.9,
          isViolet: i % 3 === 0,
        }));

        const draw = (t: number, scaledDt: number) => {
          ctx.clearRect(0, 0, size.width, size.height);
          const mx = mouseRef.current.nx * size.width;
          const my = mouseRef.current.ny * size.height;
          const boost = pulseRef.current > 0 ? 1.45 : 1;

          if (animate) {
            for (const n of nodes) {
              n.x += n.vx * scaledDt * boost;
              n.y += n.vy * scaledDt * boost;
              if (n.x < 0.02 || n.x > 0.98) n.vx *= -1;
              if (n.y < 0.02 || n.y > 0.98) n.vy *= -1;
            }
          }

          const maxDist = Math.min(210, Math.max(130, size.width * 0.16));
          const maxDist2 = maxDist * maxDist;

          // Connect nearby nodes + animate travelling signal packets
          for (let i = 0; i < nodes.length; i++) {
            const x1 = nodes[i].x * size.width;
            const y1 = nodes[i].y * size.height;

            for (let j = i + 1; j < nodes.length; j++) {
              const x2 = nodes[j].x * size.width;
              const y2 = nodes[j].y * size.height;
              const dx = x2 - x1;
              const dy = y2 - y1;
              const d2 = dx * dx + dy * dy;

              if (d2 < maxDist2) {
                const strength = 1 - Math.sqrt(d2) / maxDist;
                const alpha = strength * (isDark ? 0.34 : 0.24);
                ctx.strokeStyle = nodes[i].isViolet
                  ? `rgba(139, 92, 246, ${alpha.toFixed(2)})`
                  : `rgba(6, 182, 212, ${alpha.toFixed(2)})`;
                ctx.lineWidth = 1;
                ctx.beginPath();
                ctx.moveTo(x1, y1);
                ctx.lineTo(x2, y2);
                ctx.stroke();

                // Travelling synapse pulse along selected edges
                if (animate && (i + j) % 5 === 0) {
                  const frac = (t * 0.55 + (i * 0.23 + j * 0.17)) % 1;
                  const px = x1 + dx * frac;
                  const py = y1 + dy * frac;
                  ctx.fillStyle = isDark
                    ? `rgba(34, 211, 238, ${(strength * 0.9).toFixed(2)})`
                    : `rgba(8, 145, 178, ${(strength * 0.75).toFixed(2)})`;
                  ctx.beginPath();
                  ctx.arc(px, py, 2.1, 0, Math.PI * 2);
                  ctx.fill();
                }
              }
            }

            // Interactive link toward cursor
            const mdx = mx - x1;
            const mdy = my - y1;
            const md2 = mdx * mdx + mdy * mdy;
            if (md2 < maxDist2 * 1.2) {
              const mAlpha = (1 - Math.sqrt(md2) / (maxDist * 1.1)) * (isDark ? 0.42 : 0.3);
              ctx.strokeStyle = `rgba(34, 211, 238, ${mAlpha.toFixed(2)})`;
              ctx.lineWidth = 1.1;
              ctx.beginPath();
              ctx.moveTo(x1, y1);
              ctx.lineTo(mx, my);
              ctx.stroke();
            }
          }

          // Draw glowing neural nodes
          for (let i = 0; i < nodes.length; i++) {
            const n = nodes[i];
            const x = n.x * size.width;
            const y = n.y * size.height;
            const pulse = (0.65 + 0.35 * Math.sin(t * 2.2 + i)) * glowIntensity;
            ctx.fillStyle = n.isViolet
              ? isDark
                ? `rgba(167, 139, 250, ${Math.min(0.95, 0.82 * pulse).toFixed(2)})`
                : `rgba(109, 40, 217, ${Math.min(0.85, 0.58 * pulse).toFixed(2)})`
              : isDark
                ? `rgba(34, 211, 238, ${Math.min(0.95, 0.85 * pulse).toFixed(2)})`
                : `rgba(8, 145, 178, ${Math.min(0.85, 0.62 * pulse).toFixed(2)})`;
            ctx.beginPath();
            ctx.arc(x, y, n.r, 0, Math.PI * 2);
            ctx.fill();
          }
        };

        return runBackdropAnimation(animate, speedMulRef, draw, release);
      },
      [isDark, animate, mouseRef, nodeCount, glowIntensity]
    )
  );

  return <canvas ref={canvasRef} className="absolute inset-0 w-full h-full pointer-events-none" />;
};
