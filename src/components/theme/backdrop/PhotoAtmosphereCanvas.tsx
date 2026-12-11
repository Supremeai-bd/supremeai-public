import React, { useCallback } from 'react';
import { useBackdropCanvas, fitBackdropCanvas, runBackdropAnimation } from './useBackdropCanvas';
import type { CanvasSetup } from './useBackdropCanvas';
import type { LiveThemeId } from '../../../data/themePresets';

export const PhotoAtmosphereCanvas: React.FC<{
  themeId: LiveThemeId;
  isDark: boolean;
  animate: boolean;
  speedMul: number;
  snowIntensity: 'gentle' | 'brisk' | 'off';
  forestEffect: 'fireflies' | 'rain' | 'mist';
  canyonEffect: 'heat-dust' | 'sunbeams' | 'mist';
  midnightSky: 'shooting-stars' | 'polar-glow' | 'starfield';
  particleCount?: number;
  glowIntensity?: number;
}> = ({
  themeId,
  isDark,
  animate,
  speedMul,
  snowIntensity,
  forestEffect,
  canyonEffect,
  midnightSky,
  particleCount = 65,
  glowIntensity = 0.85,
}) => {
  const setup = useCallback(
    ({ canvas, ctx, speedMulRef }: CanvasSetup) => {
      const { size, release } = fitBackdropCanvas(canvas, ctx);

      const count =
        themeId === 'alpine-dunes' && snowIntensity === 'brisk'
          ? Math.round(particleCount * 1.65)
          : themeId === 'emerald-highlands' && forestEffect === 'rain'
            ? Math.round(particleCount * 1.65)
            : Math.max(16, particleCount);

      const particles = Array.from({ length: count }, (_, i) => ({
        x: ((i * 97) % 1000) / 1000,
        y: ((i * 59) % 1000) / 1000,
        r: 1.4 + (i % 4) * 0.9,
        speed: 0.1 + ((i * 17) % 10) * 0.028,
        sway: 0.55 + (i % 5) * 0.35,
        phase: i * 0.83,
      }));

      let meteor = { active: false, x: 0, y: 0, vx: 0, vy: 0, life: 0 };
      let nextMeteor = 0.9;

      const draw = (t: number, scaledDt: number) => {
        ctx.clearRect(0, 0, size.width, size.height);

        if (themeId === 'alpine-dunes' && snowIntensity !== 'off') {
          const wind = snowIntensity === 'brisk' ? 0.18 : 0.075;
          for (const p of particles) {
            if (animate) {
              p.y += p.speed * scaledDt * (snowIntensity === 'brisk' ? 1.7 : 1.05);
              p.x += wind * scaledDt;
              if (p.y > 1.04) p.y = -0.04;
              if (p.x > 1.04) p.x = -0.04;
            }
            const px = p.x * size.width + Math.sin(t * p.sway + p.phase) * 16;
            const py = p.y * size.height;
            ctx.fillStyle = isDark ? 'rgba(224, 242, 254, 0.84)' : 'rgba(255, 255, 255, 0.92)';
            ctx.beginPath();
            ctx.arc(px, py, p.r, 0, Math.PI * 2);
            ctx.fill();
          }
        } else if (themeId === 'misty-fjords') {
          for (const p of particles) {
            if (animate) {
              p.x += p.speed * 0.22 * scaledDt;
              p.y += Math.sin(t * 0.6 + p.phase) * 0.014 * scaledDt;
              if (p.x > 1.05) p.x = -0.05;
            }
            const px = p.x * size.width;
            const py = (0.18 + p.y * 0.68) * size.height;
            const pulse = (0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * 1.9 + p.phase))) * glowIntensity;
            ctx.fillStyle = isDark
              ? `rgba(186, 230, 253, ${Math.min(0.8, pulse * 0.65).toFixed(2)})`
              : `rgba(255, 255, 255, ${Math.min(0.9, pulse * 0.78).toFixed(2)})`;
            ctx.beginPath();
            ctx.arc(px, py, p.r * 1.15, 0, Math.PI * 2);
            ctx.fill();
          }
        } else if (themeId === 'emerald-highlands') {
          if (forestEffect === 'fireflies') {
            for (const p of particles) {
              if (animate) {
                p.y -= p.speed * 0.34 * scaledDt;
                p.x += Math.sin(t * 0.5 + p.phase) * 0.022 * scaledDt;
                if (p.y < -0.05) p.y = 1.05;
                if (p.x > 1.05) p.x = -0.05;
                if (p.x < -0.05) p.x = 1.05;
              }
              const px = p.x * size.width + Math.cos(t * 0.9 + p.phase) * 22;
              const py = p.y * size.height;
              const pulse =
                (0.25 + 0.75 * (0.5 + 0.5 * Math.sin(t * 2.4 + p.phase))) * glowIntensity;
              const grad = ctx.createRadialGradient(px, py, 0, px, py, p.r * 5.2);
              grad.addColorStop(
                0,
                `rgba(167, 243, 208, ${Math.min(0.95, pulse * 0.92).toFixed(2)})`
              );
              grad.addColorStop(
                0.4,
                `rgba(52, 211, 153, ${Math.min(0.75, pulse * 0.48).toFixed(2)})`
              );
              grad.addColorStop(1, 'rgba(52, 211, 153, 0)');
              ctx.fillStyle = grad;
              ctx.beginPath();
              ctx.arc(px, py, p.r * 5.2, 0, Math.PI * 2);
              ctx.fill();
            }
          } else if (forestEffect === 'rain') {
            ctx.strokeStyle = isDark ? 'rgba(167, 243, 208, 0.34)' : 'rgba(240, 253, 244, 0.48)';
            ctx.lineWidth = 1.1;
            for (const p of particles) {
              if (animate) {
                p.y += p.speed * 5.2 * scaledDt;
                p.x += 0.12 * scaledDt;
                if (p.y > 1.05) p.y = -0.05;
                if (p.x > 1.05) p.x = -0.05;
              }
              const px = p.x * size.width;
              const py = p.y * size.height;
              ctx.beginPath();
              ctx.moveTo(px, py);
              ctx.lineTo(px + 4, py + 16);
              ctx.stroke();
            }
          }
        } else if (themeId === 'amber-canyon') {
          if (canyonEffect === 'sunbeams') {
            for (let i = 0; i < 4; i++) {
              const x0 = size.width * (0.2 + i * 0.22) + Math.sin(t * 0.3 + i) * 32;
              const grad = ctx.createLinearGradient(x0, 0, x0 + size.width * 0.14, size.height);
              const a = (0.09 + 0.05 * Math.sin(t * 0.8 + i)) * glowIntensity;
              grad.addColorStop(0, `rgba(253, 224, 71, ${a.toFixed(2)})`);
              grad.addColorStop(0.6, `rgba(251, 146, 60, ${(a * 0.45).toFixed(2)})`);
              grad.addColorStop(1, 'rgba(251, 146, 60, 0)');
              ctx.fillStyle = grad;
              ctx.beginPath();
              ctx.moveTo(x0, 0);
              ctx.lineTo(x0 + 80, 0);
              ctx.lineTo(x0 + size.width * 0.22, size.height);
              ctx.lineTo(x0 + size.width * 0.08, size.height);
              ctx.closePath();
              ctx.fill();
            }
          }
          if (canyonEffect === 'heat-dust' || canyonEffect === 'sunbeams') {
            for (const p of particles) {
              if (animate) {
                p.x += p.speed * 0.4 * scaledDt;
                p.y -= p.speed * 0.15 * scaledDt;
                if (p.x > 1.05) p.x = -0.05;
                if (p.y < -0.05) p.y = 1.05;
              }
              const px = p.x * size.width;
              const py = p.y * size.height + Math.sin(t * p.sway + p.phase) * 12;
              const glow =
                (0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * 1.6 + p.phase))) * glowIntensity;
              ctx.fillStyle = isDark
                ? `rgba(253, 186, 116, ${Math.min(0.85, glow * 0.6).toFixed(2)})`
                : `rgba(255, 237, 213, ${Math.min(0.9, glow * 0.75).toFixed(2)})`;
              ctx.beginPath();
              ctx.arc(px, py, p.r, 0, Math.PI * 2);
              ctx.fill();
            }
          }
        } else if (themeId === 'midnight-peaks') {
          for (const p of particles) {
            if (p.y > 0.62) continue;
            if (animate) {
              p.x += 0.008 * p.speed * scaledDt * 3;
              if (p.x > 1.02) p.x = -0.02;
            }
            const twinkle = 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(t * 2.3 + p.phase));
            const alpha = twinkle * (isDark ? 0.92 : 0.48) * glowIntensity;
            ctx.fillStyle = isDark
              ? `rgba(224, 231, 255, ${Math.min(0.98, alpha).toFixed(2)})`
              : `rgba(67, 56, 202, ${Math.min(0.8, alpha).toFixed(2)})`;
            ctx.beginPath();
            ctx.arc(p.x * size.width, p.y * size.height, p.r * 0.75, 0, Math.PI * 2);
            ctx.fill();
          }

          if (midnightSky === 'polar-glow') {
            const gx = size.width * 0.5 + Math.sin(t * 0.38) * (size.width * 0.14);
            const gy = size.height * 0.22;
            const grad = ctx.createRadialGradient(gx, gy, 0, gx, gy, size.width * 0.45);
            grad.addColorStop(0, isDark ? 'rgba(99, 102, 241, 0.26)' : 'rgba(99, 102, 241, 0.15)');
            grad.addColorStop(
              0.5,
              isDark ? 'rgba(56, 189, 248, 0.14)' : 'rgba(56, 189, 248, 0.09)'
            );
            grad.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.fillStyle = grad;
            ctx.fillRect(0, 0, size.width, size.height * 0.65);
          }

          if (animate && midnightSky === 'shooting-stars') {
            if (!meteor.active && t >= nextMeteor) {
              meteor = {
                active: true,
                x: size.width * (0.15 + Math.random() * 0.65),
                y: size.height * (0.06 + Math.random() * 0.2),
                vx: (Math.random() > 0.4 ? 1 : -1) * (480 + Math.random() * 200),
                vy: 170 + Math.random() * 140,
                life: 0,
              };
              nextMeteor = t + 2.2 + Math.random() * 2.8;
            }
            if (meteor.active) {
              meteor.x += meteor.vx * scaledDt;
              meteor.y += meteor.vy * scaledDt;
              meteor.life += scaledDt;
              const tx = meteor.x - meteor.vx * 0.15;
              const ty = meteor.y - meteor.vy * 0.15;
              const grad = ctx.createLinearGradient(tx, ty, meteor.x, meteor.y);
              grad.addColorStop(0, 'rgba(255,255,255,0)');
              grad.addColorStop(
                1,
                isDark ? 'rgba(199, 210, 254, 0.95)' : 'rgba(67, 56, 202, 0.78)'
              );
              ctx.strokeStyle = grad;
              ctx.lineWidth = 2.2;
              ctx.beginPath();
              ctx.moveTo(tx, ty);
              ctx.lineTo(meteor.x, meteor.y);
              ctx.stroke();
              if (meteor.life > 0.85) meteor.active = false;
            }
          }
        }
      };

      return runBackdropAnimation(animate, speedMulRef, draw, release);
    },
    [
      themeId,
      isDark,
      animate,
      snowIntensity,
      forestEffect,
      canyonEffect,
      midnightSky,
      particleCount,
      glowIntensity,
    ]
  );
  const canvasRef = useBackdropCanvas(speedMul, setup);

  return <canvas ref={canvasRef} className="absolute inset-0 w-full h-full pointer-events-none" />;
};
