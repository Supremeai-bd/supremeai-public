import React, { useEffect, useRef } from 'react';

/**
 * Volumetric rotating sunbeams + rising golden motes for Golden Dawn.
 */
export const GoldenDawnCanvas: React.FC<{
  isDark: boolean;
  animate: boolean;
  speedMul: number;
  sunbeams: boolean;
  moteCount?: number;
  rayCount?: number;
  glowIntensity?: number;
}> = ({
  isDark,
  animate,
  speedMul,
  sunbeams,
  moteCount = 54,
  rayCount = 7,
  glowIntensity = 0.86,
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

    const motes = Array.from({ length: Math.max(16, moteCount) }, (_, i) => ({
      x: ((i * 89) % 1000) / 1000,
      y: ((i * 53) % 1000) / 1000,
      r: 1.4 + (i % 4) * 0.9,
      speedY: 0.025 + (i % 5) * 0.009,
      drift: 0.6 + (i % 3) * 0.4,
      phase: i * 0.9,
    }));

    const draw = (t: number, scaledDt: number) => {
      ctx.clearRect(0, 0, W, H);
      const sunX = W * 0.56 + Math.sin(t * 0.25) * 18;
      const sunY = H * 0.34;

      // Volumetric sweeping sunbeams
      if (sunbeams) {
        const activeRays = Math.max(3, Math.min(12, rayCount));
        for (let i = 0; i < activeRays; i++) {
          const angle = -0.3 + i * 0.28 + Math.sin(t * 0.35 + i * 1.1) * 0.08;
          const spread = 0.09 + (i % 2) * 0.04;
          const len = Math.max(W, H) * 1.1;
          const x1 = sunX + Math.cos(angle - spread) * len;
          const y1 = sunY + Math.sin(angle - spread) * len;
          const x2 = sunX + Math.cos(angle + spread) * len;
          const y2 = sunY + Math.sin(angle + spread) * len;
          const pulse = 0.5 + 0.5 * Math.sin(t * 0.9 + i * 1.5);
          const alpha = (isDark ? 0.08 : 0.14) * (0.55 + 0.45 * pulse) * glowIntensity;

          const grad = ctx.createLinearGradient(sunX, sunY, (x1 + x2) / 2, (y1 + y2) / 2);
          grad.addColorStop(
            0,
            isDark ? `rgba(251, 191, 36, ${alpha * 1.4})` : `rgba(254, 240, 138, ${alpha * 1.6})`
          );
          grad.addColorStop(
            0.55,
            isDark ? `rgba(251, 113, 133, ${alpha * 0.45})` : `rgba(253, 186, 116, ${alpha * 0.5})`
          );
          grad.addColorStop(1, 'rgba(255, 255, 255, 0)');

          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.moveTo(sunX, sunY);
          ctx.lineTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.closePath();
          ctx.fill();
        }
      }

      // Rising warm pollen / light motes
      for (const m of motes) {
        if (animate) {
          m.y -= m.speedY * scaledDt;
          if (m.y < -0.05) m.y = 1.05;
        }
        const mx = m.x * W + Math.sin(t * m.drift + m.phase) * 24;
        const my = m.y * H;
        const glow = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * 2 + m.phase));
        ctx.fillStyle = isDark
          ? `rgba(251, 191, 36, ${(glow * 0.65).toFixed(2)})`
          : `rgba(217, 119, 6, ${(glow * 0.45).toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(mx, my, m.r, 0, Math.PI * 2);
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
  }, [isDark, animate, sunbeams, moteCount, rayCount, glowIntensity]);

  return <canvas ref={canvasRef} className="absolute inset-0 w-full h-full pointer-events-none" />;
};
