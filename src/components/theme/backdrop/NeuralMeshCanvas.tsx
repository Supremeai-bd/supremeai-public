import React, { useEffect, useRef } from 'react';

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
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const speedMulRef = useRef(speedMul);
  speedMulRef.current = speedMul;
  const pulseRef = useRef(keyPulse);
  pulseRef.current = keyPulse;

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

    const nodes = Array.from({ length: Math.max(18, nodeCount) }, (_, i) => ({
      x: ((i * 79) % 1000) / 1000,
      y: ((i * 131) % 1000) / 1000,
      vx: (((i * 37) % 100) / 100 - 0.5) * 0.036,
      vy: (((i * 61) % 100) / 100 - 0.5) * 0.036,
      r: 2 + (i % 3) * 0.9,
      isViolet: i % 3 === 0,
    }));

    const draw = (t: number, scaledDt: number) => {
      ctx.clearRect(0, 0, W, H);
      const mx = mouseRef.current.nx * W;
      const my = mouseRef.current.ny * H;
      const boost = pulseRef.current > 0 ? 1.45 : 1;

      if (animate) {
        for (const n of nodes) {
          n.x += n.vx * scaledDt * boost;
          n.y += n.vy * scaledDt * boost;
          if (n.x < 0.02 || n.x > 0.98) n.vx *= -1;
          if (n.y < 0.02 || n.y > 0.98) n.vy *= -1;
        }
      }

      const maxDist = Math.min(210, Math.max(130, W * 0.16));
      const maxDist2 = maxDist * maxDist;

      // Connect nearby nodes + animate travelling signal packets
      for (let i = 0; i < nodes.length; i++) {
        const x1 = nodes[i].x * W;
        const y1 = nodes[i].y * H;

        for (let j = i + 1; j < nodes.length; j++) {
          const x2 = nodes[j].x * W;
          const y2 = nodes[j].y * H;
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
        const x = n.x * W;
        const y = n.y * H;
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

    draw(0, 0.016);
    if (!animate) return () => window.removeEventListener('resize', resize);

    let rafId = 0;
    let prev = performance.now();
    let simTime = 0;
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - prev) / 1000);
      prev = now;
      const scaledDt = dt * speedMulRef.current;
      simTime += scaledDt;
      draw(simTime, scaledDt);
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.removeEventListener('resize', resize);
      window.cancelAnimationFrame(rafId);
    };
  }, [isDark, animate, mouseRef, nodeCount, glowIntensity]);

  return <canvas ref={canvasRef} className="absolute inset-0 w-full h-full pointer-events-none" />;
};
