import React, { useEffect, useRef } from 'react';

/**
 * 3D Flying Starfield, Nebula Clouds & Shooting Stars Canvas for Nebula theme.
 */
export const NebulaCanvas: React.FC<{
  isDark: boolean;
  animate: boolean;
  speedMul: number;
  effect: 'warp-stars' | 'constellation' | 'drift';
  particleCount?: number;
  cloudCount?: number;
  glowIntensity?: number;
}> = ({
  isDark,
  animate,
  speedMul,
  effect,
  particleCount = 165,
  cloudCount = 3,
  glowIntensity = 1,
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

    const starCount = Math.max(40, particleCount);
    const stars = Array.from({ length: starCount }, (_, i) => ({
      x: (((i * 73) % 1000) / 1000 - 0.5) * 2,
      y: (((i * 137) % 1000) / 1000 - 0.5) * 2,
      z: 0.12 + ((i * 29) % 100) / 100,
      hue: i % 3 === 0 ? '192, 132, 252' : i % 3 === 1 ? '129, 140, 248' : '224, 231, 255',
      size: 0.9 + (i % 4) * 0.55,
      vx: (((i * 19) % 100) / 100 - 0.5) * 0.25,
      vy: (((i * 43) % 100) / 100 - 0.5) * 0.25,
    }));

    const baseClouds = [
      { cx: 0.28, cy: 0.34, r: 0.38, speed: 0.22, rgb: isDark ? '124, 58, 237' : '129, 140, 248' },
      { cx: 0.72, cy: 0.62, r: 0.42, speed: -0.18, rgb: isDark ? '168, 85, 247' : '167, 139, 250' },
      { cx: 0.5, cy: 0.45, r: 0.32, speed: 0.14, rgb: isDark ? '79, 70, 229' : '99, 102, 241' },
    ];
    const clouds = baseClouds.slice(0, Math.max(1, Math.min(baseClouds.length, cloudCount)));

    let shooter = { active: false, x: 0, y: 0, vx: 0, vy: 0, life: 0 };
    let nextShooterAt = 1.6;

    const draw = (simTime: number, scaledDt: number) => {
      ctx.clearRect(0, 0, W, H);
      const cx = W * 0.5;
      const cy = H * 0.46;

      // Swirling translucent nebula clouds scaled by theme + user speed
      for (let c = 0; c < clouds.length; c++) {
        const cl = clouds[c];
        const px = W * cl.cx + Math.cos(simTime * cl.speed + c * 2) * (W * 0.09);
        const py = H * cl.cy + Math.sin(simTime * (cl.speed * 1.3) + c) * (H * 0.08);
        const radius = Math.max(W, H) * cl.r;
        const grad = ctx.createRadialGradient(px, py, 0, px, py, radius);
        const alpha = (isDark ? 0.22 : 0.2) * glowIntensity;
        grad.addColorStop(0, `rgba(${cl.rgb}, ${alpha})`);
        grad.addColorStop(0.5, `rgba(${cl.rgb}, ${(alpha * 0.4).toFixed(2)})`);
        grad.addColorStop(1, `rgba(${cl.rgb}, 0)`);
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, W, H);
      }

      // Projected star coordinates
      const pts: { sx: number; sy: number; alpha: number; r: number; hue: string }[] = [];

      for (const s of stars) {
        if (animate) {
          if (effect === 'warp-stars') {
            s.z -= scaledDt * 0.24;
            if (s.z <= 0.04) s.z = 1.0;
          } else {
            s.x += s.vx * scaledDt * 0.18;
            s.y += s.vy * scaledDt * 0.18;
            if (s.x > 1.1) s.x = -1.1;
            if (s.x < -1.1) s.x = 1.1;
            if (s.y > 1.1) s.y = -1.1;
            if (s.y < -1.1) s.y = 1.1;
          }
        }

        const scale = effect === 'warp-stars' ? 1 / s.z : 1;
        const sx = effect === 'warp-stars' ? cx + s.x * (W * 0.45) * scale : cx + s.x * (W * 0.5);
        const sy = effect === 'warp-stars' ? cy + s.y * (H * 0.45) * scale : cy + s.y * (H * 0.5);
        if (sx < -20 || sx > W + 20 || sy < -20 || sy > H + 20) continue;

        const depthAlpha = effect === 'warp-stars' ? Math.min(1, (1.05 - s.z) * 1.15) : 0.72;
        const twinkle = 0.7 + 0.3 * Math.sin(simTime * 2.4 + s.x * 12);
        const alpha = depthAlpha * twinkle * (isDark ? 0.95 : 0.65);
        const r = s.size * (effect === 'warp-stars' ? Math.min(2.4, scale * 0.65) : 1);

        pts.push({ sx, sy, alpha, r, hue: isDark ? s.hue : '79, 70, 229' });

        if (effect === 'warp-stars' && animate) {
          const prevScale = 1 / Math.min(1, s.z + 0.045 * speedMulRef.current);
          const px = cx + s.x * (W * 0.45) * prevScale;
          const py = cy + s.y * (H * 0.45) * prevScale;
          ctx.strokeStyle = `rgba(${isDark ? s.hue : '99, 102, 241'}, ${(alpha * 0.55).toFixed(2)})`;
          ctx.lineWidth = r * 0.85;
          ctx.beginPath();
          ctx.moveTo(px, py);
          ctx.lineTo(sx, sy);
          ctx.stroke();
        }

        ctx.fillStyle = `rgba(${isDark ? s.hue : '79, 70, 229'}, ${alpha.toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(sx, sy, r, 0, Math.PI * 2);
        ctx.fill();
      }

      // Constellation links mode
      if (effect === 'constellation') {
        const limit = Math.min(pts.length, 75);
        for (let i = 0; i < limit; i++) {
          for (let j = i + 1; j < limit; j++) {
            const dx = pts[i].sx - pts[j].sx;
            const dy = pts[i].sy - pts[j].sy;
            const d2 = dx * dx + dy * dy;
            if (d2 < 14000) {
              const a = (1 - d2 / 14000) * (isDark ? 0.34 : 0.26);
              ctx.strokeStyle = `rgba(${isDark ? '167, 139, 250' : '99, 102, 241'}, ${a.toFixed(2)})`;
              ctx.lineWidth = 0.8;
              ctx.beginPath();
              ctx.moveTo(pts[i].sx, pts[i].sy);
              ctx.lineTo(pts[j].sx, pts[j].sy);
              ctx.stroke();
            }
          }
        }
      }

      // Occasional cosmic shooting star
      if (animate) {
        if (!shooter.active && simTime >= nextShooterAt) {
          shooter = {
            active: true,
            x: W * (0.2 + Math.random() * 0.6),
            y: H * (0.08 + Math.random() * 0.25),
            vx: (Math.random() > 0.5 ? 1 : -1) * (420 + Math.random() * 220),
            vy: 180 + Math.random() * 140,
            life: 0,
          };
          nextShooterAt = simTime + 3.5 + Math.random() * 3.5;
        }
        if (shooter.active) {
          shooter.x += shooter.vx * scaledDt;
          shooter.y += shooter.vy * scaledDt;
          shooter.life += scaledDt;
          const tailX = shooter.x - shooter.vx * 0.14;
          const tailY = shooter.y - shooter.vy * 0.14;
          const grad = ctx.createLinearGradient(tailX, tailY, shooter.x, shooter.y);
          grad.addColorStop(0, 'rgba(255,255,255,0)');
          grad.addColorStop(1, isDark ? 'rgba(233, 213, 255, 0.95)' : 'rgba(99, 102, 241, 0.8)');
          ctx.strokeStyle = grad;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(tailX, tailY);
          ctx.lineTo(shooter.x, shooter.y);
          ctx.stroke();
          if (shooter.life > 0.85) shooter.active = false;
        }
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
  }, [isDark, animate, effect, particleCount, cloudCount, glowIntensity]);

  return <canvas ref={canvasRef} className="absolute inset-0 w-full h-full pointer-events-none" />;
};
