import { MatrixRainCanvas } from './backdrop/MatrixRainCanvas';
import { NebulaCanvas } from './backdrop/NebulaCanvas';
import { AuroraCurtainCanvas } from './backdrop/AuroraCurtainCanvas';
import { OceanWavesCanvas } from './backdrop/OceanWavesCanvas';
import { GoldenDawnCanvas } from './backdrop/GoldenDawnCanvas';
import { NeuralMeshCanvas } from './backdrop/NeuralMeshCanvas';
import { STAR_POSITIONS, SCRIM_OPACITY_MAP } from './backdrop/scenes';
import { MIST_PRESETS } from './backdrop/presets';
import React, { useEffect, useId, useRef, useState } from 'react';
import {
  useThemeStore,
  selectThemeMotionEnabled,
  LIVE_THEMES,
  LiveThemeId,
  MOTION_SPEED_MULTIPLIER,
  getThemeBackdropConfig,
} from '../../stores/useThemeStore';
import {
  isPhotoPackTheme,
  PhotoPackEffectsCanvas,
  photoPackEffectFor,
} from './PhotoPackEffectsCanvas';

interface LiveScreenBackdropProps {
  isEmpty?: boolean;
  isChatView?: boolean;
}

/**
 * Atmospheric Particles Canvas for Photo Themes:
 * Snowfall (Alpine Dunes), Fireflies/Rain (Emerald Highlands),
 * Dust/Sunbeams (Amber Canyon), Shooting Stars/Polar Glow (Midnight Peaks).
 */
const PhotoAtmosphereCanvas: React.FC<{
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
      ctx.clearRect(0, 0, W, H);

      if (themeId === 'alpine-dunes' && snowIntensity !== 'off') {
        const wind = snowIntensity === 'brisk' ? 0.18 : 0.075;
        for (const p of particles) {
          if (animate) {
            p.y += p.speed * scaledDt * (snowIntensity === 'brisk' ? 1.7 : 1.05);
            p.x += wind * scaledDt;
            if (p.y > 1.04) p.y = -0.04;
            if (p.x > 1.04) p.x = -0.04;
          }
          const px = p.x * W + Math.sin(t * p.sway + p.phase) * 16;
          const py = p.y * H;
          ctx.fillStyle = isDark ? 'rgba(224, 242, 254, 0.84)' : 'rgba(255, 255, 255, 0.92)';
          ctx.beginPath();
          ctx.arc(px, py, p.r, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (themeId === 'misty-fjords') {
        // Drifting fjord sea-spray / luminous valley droplets above water & cliffs
        for (const p of particles) {
          if (animate) {
            p.x += p.speed * 0.22 * scaledDt;
            p.y += Math.sin(t * 0.6 + p.phase) * 0.014 * scaledDt;
            if (p.x > 1.05) p.x = -0.05;
          }
          const px = p.x * W;
          const py = (0.18 + p.y * 0.68) * H;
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
            const px = p.x * W + Math.cos(t * 0.9 + p.phase) * 22;
            const py = p.y * H;
            const pulse = (0.25 + 0.75 * (0.5 + 0.5 * Math.sin(t * 2.4 + p.phase))) * glowIntensity;
            const grad = ctx.createRadialGradient(px, py, 0, px, py, p.r * 5.2);
            grad.addColorStop(0, `rgba(167, 243, 208, ${Math.min(0.95, pulse * 0.92).toFixed(2)})`);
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
            const px = p.x * W;
            const py = p.y * H;
            ctx.beginPath();
            ctx.moveTo(px, py);
            ctx.lineTo(px + 4, py + 16);
            ctx.stroke();
          }
        }
      } else if (themeId === 'amber-canyon') {
        if (canyonEffect === 'sunbeams') {
          for (let i = 0; i < 4; i++) {
            const x0 = W * (0.2 + i * 0.22) + Math.sin(t * 0.3 + i) * 32;
            const grad = ctx.createLinearGradient(x0, 0, x0 + W * 0.14, H);
            const a = (0.09 + 0.05 * Math.sin(t * 0.8 + i)) * glowIntensity;
            grad.addColorStop(0, `rgba(253, 224, 71, ${a.toFixed(2)})`);
            grad.addColorStop(0.6, `rgba(251, 146, 60, ${(a * 0.45).toFixed(2)})`);
            grad.addColorStop(1, 'rgba(251, 146, 60, 0)');
            ctx.fillStyle = grad;
            ctx.beginPath();
            ctx.moveTo(x0, 0);
            ctx.lineTo(x0 + 80, 0);
            ctx.lineTo(x0 + W * 0.22, H);
            ctx.lineTo(x0 + W * 0.08, H);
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
            const px = p.x * W;
            const py = p.y * H + Math.sin(t * p.sway + p.phase) * 12;
            const glow = (0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * 1.6 + p.phase))) * glowIntensity;
            ctx.fillStyle = isDark
              ? `rgba(253, 186, 116, ${Math.min(0.85, glow * 0.6).toFixed(2)})`
              : `rgba(255, 237, 213, ${Math.min(0.9, glow * 0.75).toFixed(2)})`;
            ctx.beginPath();
            ctx.arc(px, py, p.r, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      } else if (themeId === 'midnight-peaks') {
        // Slowly drifting + twinkling upper-sky stars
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
          ctx.arc(p.x * W, p.y * H, p.r * 0.75, 0, Math.PI * 2);
          ctx.fill();
        }

        if (midnightSky === 'polar-glow') {
          const gx = W * 0.5 + Math.sin(t * 0.38) * (W * 0.14);
          const gy = H * 0.22;
          const grad = ctx.createRadialGradient(gx, gy, 0, gx, gy, W * 0.45);
          grad.addColorStop(0, isDark ? 'rgba(99, 102, 241, 0.26)' : 'rgba(99, 102, 241, 0.15)');
          grad.addColorStop(0.5, isDark ? 'rgba(56, 189, 248, 0.14)' : 'rgba(56, 189, 248, 0.09)');
          grad.addColorStop(1, 'rgba(0,0,0,0)');
          ctx.fillStyle = grad;
          ctx.fillRect(0, 0, W, H * 0.65);
        }

        if (animate && midnightSky === 'shooting-stars') {
          if (!meteor.active && t >= nextMeteor) {
            meteor = {
              active: true,
              x: W * (0.15 + Math.random() * 0.65),
              y: H * (0.06 + Math.random() * 0.2),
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
            grad.addColorStop(1, isDark ? 'rgba(199, 210, 254, 0.95)' : 'rgba(67, 56, 202, 0.78)');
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
  }, [
    themeId,
    isDark,
    animate,
    snowIntensity,
    forestEffect,
    canyonEffect,
    midnightSky,
    particleCount,
    glowIntensity,
  ]);

  return <canvas ref={canvasRef} className="absolute inset-0 w-full h-full pointer-events-none" />;
};

/**
 * Real-time scanline water ripple & specular caustic shimmer canvas for Misty Fjords.
 */
const FjordWaterRippleCanvas: React.FC<{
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

    let rafId = 0;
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

    let lastFrame = 0;
    let prev = performance.now();
    let simTime = 0;
    const tick = (now: number) => {
      if (isCancelled) return;
      const dt = Math.min(0.05, (now - prev) / 1000);
      prev = now;
      simTime += dt * speedMulRef.current;
      if (now - lastFrame >= 33) {
        lastFrame = now;
        renderFrame(simTime);
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      isCancelled = true;
      img.removeEventListener('load', onLoad);
      window.cancelAnimationFrame(rafId);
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

const AtmosphericMistCanvas: React.FC<{
  themeId: LiveThemeId;
  isDark: boolean;
  animate: boolean;
  speedMul: number;
  densityMul?: number;
  puffCount?: number;
}> = ({ themeId, isDark, animate, speedMul, densityMul = 1, puffCount }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const preset = MIST_PRESETS[themeId];
  const speedMulRef = useRef(speedMul);
  speedMulRef.current = speedMul;

  useEffect(() => {
    if (!preset) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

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

    let rafId = 0;
    let lastFrame = 0;
    let prev = performance.now();
    let simTime = 0;
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - prev) / 1000);
      prev = now;
      simTime += dt * speedMulRef.current;
      if (now - lastFrame >= 33) {
        lastFrame = now;
        drawMist(simTime);
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [preset, isDark, animate, densityMul, puffCount]);

  if (!preset) return null;

  return <canvas ref={canvasRef} className="absolute inset-0 w-full h-full pointer-events-none" />;
};

export const LiveScreenBackdrop: React.FC<LiveScreenBackdropProps> = ({
  isEmpty = true,
  isChatView = true,
}) => {
  const liveTheme = useThemeStore((s) => s.liveTheme);
  const resolvedScheme = useThemeStore((s) => s.resolvedScheme);
  const motionSpeed = useThemeStore((s) => s.motionSpeed);
  const scrimIntensity = useThemeStore((s) => s.scrimIntensity);
  const themeOptions = useThemeStore((s) => s.themeOptions);

  const [isPageVisible, setIsPageVisible] = useState<boolean>(() =>
    typeof document === 'undefined' ? true : !document.hidden
  );

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const handleVisibility = () => setIsPageVisible(!document.hidden);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, []);

  const motionEnabled = useThemeStore(selectThemeMotionEnabled);
  const isFullyObscured = !isChatView && scrimIntensity === 'focus';
  const shouldAnimate = motionEnabled && isPageVisible && !isFullyObscured;
  const isDark = resolvedScheme === 'dark';
  const activeThemeDef = LIVE_THEMES.find((t) => t.id === liveTheme);
  const backdropConfig = getThemeBackdropConfig(liveTheme);
  const schemeKey = isDark ? 'dark' : 'light';
  const speedMul =
    (MOTION_SPEED_MULTIPLIER[motionSpeed] || 1) * backdropConfig.animationSpeed.canvasSpeed;

  const backdropRootRef = useRef<HTMLDivElement | null>(null);
  const mouseRef = useRef({ nx: 0.5, ny: 0.5 });
  const wavePathRef = useRef<SVGPathElement | null>(null);
  const [keyPulse, setKeyPulse] = useState(0);
  const [imgFailed, setImgFailed] = useState(false);

  const rawNoiseId = useId();
  const noiseFilterId = `backdrop-noise-${rawNoiseId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const photoSrc = activeThemeDef?.previewImage;
  const isNocturnalPhoto = Boolean(activeThemeDef?.isNocturnalPhoto);

  useEffect(() => {
    setImgFailed(false);
  }, [liveTheme]);

  useEffect(() => {
    const rootEl = backdropRootRef.current;
    if (!shouldAnimate) {
      if (rootEl) {
        rootEl.style.setProperty('--parallax-x', '0px');
        rootEl.style.setProperty('--parallax-y', '0px');
      }
      return;
    }

    let rafPending = 0;
    const onMove = (e: MouseEvent) => {
      const nx = e.clientX / Math.max(window.innerWidth, 1);
      const ny = e.clientY / Math.max(window.innerHeight, 1);
      mouseRef.current.nx = nx;
      mouseRef.current.ny = ny;

      if (!rafPending) {
        rafPending = window.requestAnimationFrame(() => {
          rafPending = 0;
          const el = backdropRootRef.current;
          if (el) {
            const px = ((mouseRef.current.nx - 0.5) * -18).toFixed(2);
            const py = ((mouseRef.current.ny - 0.5) * -12).toFixed(2);
            el.style.setProperty('--parallax-x', `${px}px`);
            el.style.setProperty('--parallax-y', `${py}px`);
          }
          if (wavePathRef.current) {
            const qx = 300 + (mouseRef.current.nx - 0.5) * 40;
            const qy = 160 - (24 + (mouseRef.current.ny - 0.5) * 36);
            wavePathRef.current.setAttribute(
              'd',
              `M 0 160 Q ${qx.toFixed(1)} ${qy.toFixed(1)}, 600 160 T 1200 160`
            );
          }
        });
      }
    };
    window.addEventListener('mousemove', onMove, { passive: true });
    return () => {
      window.removeEventListener('mousemove', onMove);
      if (rafPending) window.cancelAnimationFrame(rafPending);
    };
  }, [shouldAnimate]);

  useEffect(() => {
    if (!shouldAnimate || liveTheme !== 'cyber-studio') return;
    let timer: ReturnType<typeof setTimeout>;
    const onKey = (e: KeyboardEvent) => {
      if (
        typeof e.key === 'string' &&
        (e.key.length === 1 || e.key === 'Backspace' || e.key === 'Enter')
      ) {
        setKeyPulse((p) => p + 1);
        if (wavePathRef.current) {
          const qx = 300 + (mouseRef.current.nx - 0.5) * 40;
          wavePathRef.current.setAttribute(
            'd',
            `M 0 160 Q ${qx.toFixed(1)} 108, 600 160 T 1200 160`
          );
        }
        clearTimeout(timer);
        timer = setTimeout(() => {
          setKeyPulse(0);
          if (wavePathRef.current) {
            const qx = 300 + (mouseRef.current.nx - 0.5) * 40;
            const qy = 160 - (24 + (mouseRef.current.ny - 0.5) * 36);
            wavePathRef.current.setAttribute(
              'd',
              `M 0 160 Q ${qx.toFixed(1)} ${qy.toFixed(1)}, 600 160 T 1200 160`
            );
          }
        }, 280);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      clearTimeout(timer);
    };
  }, [shouldAnimate, liveTheme]);

  // Tailored photo filter (supports Alpine moonlit look so snow isn't muddy grey in dark mode!)
  const isAlpineMoonlit =
    liveTheme === 'alpine-dunes' && (themeOptions.alpineTime === 'moonlit' || isDark);

  const photoFilter = isNocturnalPhoto
    ? isDark
      ? 'brightness(0.86) contrast(1.08) saturate(1.04)'
      : 'brightness(1.16) contrast(0.96) saturate(0.90)'
    : isAlpineMoonlit
      ? isDark
        ? 'brightness(0.62) contrast(1.14) saturate(0.92) hue-rotate(10deg)'
        : 'brightness(0.88) contrast(1.08) saturate(0.95) hue-rotate(8deg)'
      : isDark
        ? 'brightness(0.52) contrast(1.14) saturate(0.90)'
        : 'brightness(1) contrast(1.02) saturate(1.04)';

  const mistDensityMul =
    themeOptions.mistDensity === 'dense' ? 1.45 : themeOptions.mistDensity === 'light' ? 0.55 : 1;

  return (
    <div
      ref={backdropRootRef}
      aria-hidden="true"
      data-aesthetic={backdropConfig.aesthetic}
      data-live-theme={liveTheme}
      data-motion-speed={motionSpeed}
      data-live-motion={shouldAnimate ? 'live' : 'paused'}
      style={{
        background: `var(--theme-backdrop-base, ${backdropConfig.baseGradient[schemeKey]})`,
        ['--photo-breath-scale' as string]: String(backdropConfig.animationSpeed.photoBreathScale),
        ['--photo-drift-x' as string]: `${backdropConfig.animationSpeed.photoDriftPx}px`,
        ['--photo-drift-y' as string]: `${Math.round(backdropConfig.animationSpeed.photoDriftPx * 0.72)}px`,
      }}
      className="pointer-events-none select-none fixed inset-0 overflow-hidden z-0 transition-colors duration-700"
    >
      {/* 1. PHOTOGRAPHIC LIVE SCREENS */}
      {photoSrc && (
        <div
          className="absolute inset-0 transition-colors duration-700"
          style={{
            background: `var(--theme-backdrop-base, ${backdropConfig.baseGradient[schemeKey]})`,
          }}
        >
          {!imgFailed && (
            <div
              className="absolute inset-[-3%] will-change-transform transition-transform duration-300 ease-out"
              style={{
                transform: 'translate3d(var(--parallax-x, 0px), var(--parallax-y, 0px), 0)',
              }}
            >
              <div
                key={liveTheme}
                className={`w-full h-full ${shouldAnimate ? 'backdrop-photo-animated' : ''}`}
                style={{
                  transform: shouldAnimate ? undefined : 'scale(1.02)',
                }}
              >
                <img
                  src={photoSrc}
                  alt=""
                  referrerPolicy="no-referrer"
                  onError={() => setImgFailed(true)}
                  className="w-full h-full object-cover object-center transition-[filter] duration-700"
                  style={{
                    filter: photoFilter,
                  }}
                />
              </div>
            </div>
          )}

          {/* Moonlit blue tint for Alpine Dunes moonlit mode */}
          {isAlpineMoonlit && (
            <div
              className="absolute inset-0 transition-opacity duration-700"
              style={{
                background:
                  'radial-gradient(circle at 75% 18%, rgba(56, 189, 248, 0.16), transparent 50%), linear-gradient(180deg, rgba(15, 23, 42, 0.28) 0%, rgba(15, 23, 42, 0.10) 60%, rgba(15, 23, 42, 0.34) 100%)',
              }}
            />
          )}

          {/* Real-Time Scanline Water Ripples for Misty Fjords */}
          {liveTheme === 'misty-fjords' && !imgFailed && (
            <div
              className="absolute inset-x-0 top-[56%] bottom-0 overflow-hidden"
              style={{
                WebkitMaskImage:
                  'linear-gradient(to bottom, transparent 0%, rgba(0,0,0,0.88) 14%, rgba(0,0,0,1) 100%)',
                maskImage:
                  'linear-gradient(to bottom, transparent 0%, rgba(0,0,0,0.88) 14%, rgba(0,0,0,1) 100%)',
              }}
            >
              <FjordWaterRippleCanvas
                photoSrc={photoSrc}
                isDark={isDark}
                animate={shouldAnimate}
                speedMul={speedMul}
                intensity={themeOptions.waterRipple || 'lively'}
              />
            </div>
          )}

          {/* Celestial Lake: চাঁদ-ছায়াপথের প্রতিবিম্বে মৃদু ঢেউ */}
          {liveTheme === 'celestial-lake' && !imgFailed && (
            <div
              className="absolute inset-x-0 top-[57%] bottom-0 overflow-hidden"
              style={{
                WebkitMaskImage:
                  'linear-gradient(to bottom, transparent 0%, rgba(0,0,0,0.9) 16%, rgba(0,0,0,1) 100%)',
                maskImage:
                  'linear-gradient(to bottom, transparent 0%, rgba(0,0,0,0.9) 16%, rgba(0,0,0,1) 100%)',
              }}
            >
              <FjordWaterRippleCanvas
                photoSrc={photoSrc}
                isDark={isDark}
                animate={shouldAnimate}
                speedMul={speedMul}
                intensity={themeOptions.lakeRipple || 'calm'}
                waterStart={0.57}
                nocturnal
              />
            </div>
          )}

          {/* Live Procedural Drifting Mist Canvas */}
          <AtmosphericMistCanvas
            themeId={liveTheme}
            isDark={isDark}
            animate={shouldAnimate}
            speedMul={speedMul}
            densityMul={mistDensityMul}
            puffCount={backdropConfig.particleDensity.secondaryCount}
          />

          {/* Photo Pack: Celestial Lake / Golden Sahara / Agent Orbit / Neural Core */}
          {isPhotoPackTheme(liveTheme) && (
            <PhotoPackEffectsCanvas
              themeId={liveTheme}
              effect={photoPackEffectFor(liveTheme, themeOptions)}
              isDark={isDark}
              animate={shouldAnimate}
              speedMul={speedMul}
              particleCount={backdropConfig.particleDensity.count}
              glowIntensity={backdropConfig.particleDensity.glowIntensity}
            />
          )}

          {/* Theme-Specific Photo Atmospheric Particles (Snow, Fireflies, Rain, Dust/Sunbeams, Shooting Stars) */}
          {!isPhotoPackTheme(liveTheme) && (
            <PhotoAtmosphereCanvas
              themeId={liveTheme}
              isDark={isDark}
              animate={shouldAnimate}
              speedMul={speedMul}
              snowIntensity={themeOptions.snowIntensity || 'gentle'}
              forestEffect={themeOptions.forestEffect || 'fireflies'}
              canyonEffect={themeOptions.canyonEffect || 'heat-dust'}
              midnightSky={themeOptions.midnightSky || 'shooting-stars'}
              particleCount={backdropConfig.particleDensity.count}
              glowIntensity={backdropConfig.particleDensity.glowIntensity}
            />
          )}

          {/* Static fallback star markers when dark (Photo Pack নিজের আকাশ/আলো নিজেই আঁকে) */}
          {isDark && liveTheme !== 'midnight-peaks' && !isPhotoPackTheme(liveTheme) && (
            <div className="absolute inset-0">
              {STAR_POSITIONS.map((star, idx) => (
                <span
                  key={idx}
                  className="absolute rounded-full bg-blue-100/70"
                  style={{
                    top: star.top,
                    left: star.left,
                    width: star.size,
                    height: star.size,
                  }}
                />
              ))}
            </div>
          )}
        </div>
      )}

      {/* 2. AURORA BOREALIS (Real-Time Undulating Curtain Canvas + Arctic Mountains) */}
      {liveTheme === 'aurora-borealis' && (
        <div
          className="absolute inset-0 transition-colors duration-700"
          style={{
            background: backdropConfig.baseGradient[schemeKey],
          }}
        >
          <AuroraCurtainCanvas
            isDark={isDark}
            animate={shouldAnimate}
            speedMul={speedMul}
            palette={themeOptions.auroraPalette || 'polar-emerald'}
            starCount={backdropConfig.particleDensity.count}
            ribbonCount={backdropConfig.particleDensity.secondaryCount}
            glowIntensity={backdropConfig.particleDensity.glowIntensity}
          />

          {/* Crisp Arctic Horizon Silhouette */}
          <svg
            viewBox="0 0 1440 320"
            preserveAspectRatio="none"
            className="absolute bottom-0 inset-x-0 w-full h-[34%]"
          >
            <path
              d="M0,224L120,192C240,160,480,96,720,117.3C960,139,1200,245,1320,277.3L1440,309L1440,320L0,320Z"
              fill={isDark ? 'rgba(9, 16, 30, 0.85)' : 'rgba(255, 255, 255, 0.45)'}
            />
            <path
              d="M0,256L180,213.3C360,171,720,85,1080,128C1260,149.3,1350,203,1440,235L1440,320L0,320Z"
              fill={isDark ? 'rgba(5, 10, 20, 0.94)' : 'rgba(235, 247, 245, 0.72)'}
            />
          </svg>
        </div>
      )}

      {/* 3. PACIFIC HORIZON (Continuous Flowing Ocean Waves Canvas) */}
      {liveTheme === 'oceanic-horizon' && (
        <div
          className="absolute inset-0 transition-colors duration-700"
          style={{
            background: backdropConfig.baseGradient[schemeKey],
          }}
        >
          <OceanWavesCanvas
            isDark={isDark}
            animate={shouldAnimate}
            speedMul={speedMul}
            energy={themeOptions.oceanWaveEnergy || 'rolling'}
            glintCount={backdropConfig.particleDensity.count}
            glowIntensity={backdropConfig.particleDensity.glowIntensity}
          />
        </div>
      )}

      {/* 4. GOLDEN DAWN (Sweeping Sunbeams + Rising Motes Canvas + Hills) */}
      {liveTheme === 'solar-meadow' && (
        <div
          className="absolute inset-0 transition-colors duration-700"
          style={{
            background: backdropConfig.baseGradient[schemeKey],
          }}
        >
          <GoldenDawnCanvas
            isDark={isDark}
            animate={shouldAnimate}
            speedMul={speedMul}
            sunbeams={themeOptions.dawnSunbeams !== false}
            moteCount={backdropConfig.particleDensity.count}
            rayCount={backdropConfig.particleDensity.secondaryCount}
            glowIntensity={backdropConfig.particleDensity.glowIntensity}
          />

          <svg
            viewBox="0 0 1440 320"
            preserveAspectRatio="none"
            className="absolute bottom-0 inset-x-0 w-full h-[36%]"
          >
            <path
              d="M0,192C320,128,640,224,960,176C1160,146,1320,165,1440,185L1440,320L0,320Z"
              fill={isDark ? 'rgba(41, 28, 30, 0.72)' : 'rgba(232, 217, 198, 0.65)'}
            />
            <path
              d="M0,245C380,295,820,185,1440,235L1440,320L0,320Z"
              fill={isDark ? 'rgba(18, 15, 22, 0.92)' : 'rgba(248, 242, 232, 0.86)'}
            />
          </svg>
        </div>
      )}

      {/* 5. NEBULA (3D Flying Starfield & Swirling Cosmic Clouds Canvas + Orbital Aurora Glows) */}
      {liveTheme === 'nebula' && (
        <div
          className="absolute inset-0 transition-colors duration-700"
          style={{
            background: backdropConfig.baseGradient[schemeKey],
          }}
        >
          <div
            className="absolute -top-24 -left-20 w-[46vw] h-[46vh] rounded-full blur-3xl pointer-events-none cyber-aurora-cyan"
            style={{
              background: isDark
                ? 'radial-gradient(circle, rgba(139, 92, 246, 0.28), rgba(56, 189, 248, 0.08) 55%, transparent 75%)'
                : 'radial-gradient(circle, rgba(124, 58, 237, 0.18), rgba(59, 130, 246, 0.06) 55%, transparent 75%)',
            }}
          />
          <div
            className="absolute -bottom-24 -right-20 w-[50vw] h-[50vh] rounded-full blur-3xl pointer-events-none cyber-aurora-violet"
            style={{
              background: isDark
                ? 'radial-gradient(circle, rgba(56, 189, 248, 0.24), rgba(168, 85, 247, 0.10) 55%, transparent 75%)'
                : 'radial-gradient(circle, rgba(79, 70, 229, 0.16), rgba(139, 92, 246, 0.06) 55%, transparent 75%)',
            }}
          />
          <NebulaCanvas
            isDark={isDark}
            animate={shouldAnimate}
            speedMul={speedMul}
            effect={themeOptions.nebulaEffect || 'warp-stars'}
            particleCount={backdropConfig.particleDensity.count}
            cloudCount={backdropConfig.particleDensity.secondaryCount}
            glowIntensity={backdropConfig.particleDensity.glowIntensity}
          />
        </div>
      )}

      {/* 6. CYBERPUNK (Matrix Rain Canvas + Kinetic Neon Surge Aurora + Optional CRT Scanline) */}
      {liveTheme === 'cyberpunk' && (
        <div
          className="absolute inset-0 transition-colors duration-700"
          style={{
            background: backdropConfig.baseGradient[schemeKey],
          }}
        >
          <div
            className="absolute -top-28 -left-24 w-[44vw] h-[44vh] rounded-full blur-3xl pointer-events-none cyber-aurora-cyan"
            style={{
              background: isDark
                ? 'radial-gradient(circle, rgba(34, 255, 136, 0.24), transparent 70%)'
                : 'radial-gradient(circle, rgba(16, 185, 129, 0.22), transparent 70%)',
            }}
          />
          <div
            className="absolute -bottom-28 -right-24 w-[48vw] h-[48vh] rounded-full blur-3xl pointer-events-none cyber-aurora-violet"
            style={{
              background: isDark
                ? 'radial-gradient(circle, rgba(255, 42, 212, 0.26), transparent 70%)'
                : 'radial-gradient(circle, rgba(217, 70, 239, 0.20), transparent 70%)',
            }}
          />

          <div
            className={`absolute inset-0 transition-opacity duration-500 ${
              isEmpty && isChatView ? 'opacity-100' : 'opacity-72'
            }`}
          >
            <MatrixRainCanvas
              isDark={isDark}
              animate={shouldAnimate}
              speedMul={speedMul}
              palette={themeOptions.cyberPalette || 'neon-emerald'}
              density={themeOptions.cyberDensity || 'normal'}
              particleCount={backdropConfig.particleDensity.count}
              glowIntensity={backdropConfig.particleDensity.glowIntensity}
            />
          </div>

          {themeOptions.cyberScanlines !== false && (
            <div
              className="absolute inset-0 pointer-events-none"
              style={{
                background:
                  'repeating-linear-gradient(0deg, rgba(0,0,0,0) 0px, rgba(0,0,0,0) 2px, rgba(0,0,0,0.08) 3px)',
                opacity: isDark ? 0.55 : 0.2,
              }}
            />
          )}
        </div>
      )}

      {/* 7. STUDIO NEURAL (Scrolling Cyber-Grid + Autonomous Neural Mesh Canvas + Reactive Wave) */}
      {liveTheme === 'cyber-studio' && (
        <div
          className={`absolute inset-0 transition-opacity duration-500 ${
            isEmpty && isChatView ? 'opacity-100' : 'opacity-65'
          }`}
          style={{
            background: backdropConfig.baseGradient[schemeKey],
          }}
        >
          <div className="absolute -top-32 -left-32 w-96 h-96 rounded-full bg-cyan-500/15 dark:bg-cyan-500/12 blur-3xl cyber-aurora-cyan" />
          <div className="absolute -bottom-32 -right-32 w-[32rem] h-[32rem] rounded-full bg-purple-500/15 dark:bg-violet-600/12 blur-3xl cyber-aurora-violet" />

          {themeOptions.neuralMesh !== false && (
            <NeuralMeshCanvas
              isDark={isDark}
              animate={shouldAnimate}
              speedMul={speedMul}
              mouseRef={mouseRef}
              keyPulse={keyPulse}
              nodeCount={backdropConfig.particleDensity.count}
              glowIntensity={backdropConfig.particleDensity.glowIntensity}
            />
          )}

          {isChatView && (
            <svg
              viewBox="0 0 1200 320"
              preserveAspectRatio="none"
              className="absolute inset-x-0 top-1/2 -translate-y-1/2 w-full h-72 opacity-50 dark:opacity-60"
            >
              <defs>
                <linearGradient id="studio-wave-cyan" x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor="rgba(6, 182, 212, 0)" />
                  <stop offset="30%" stopColor="rgba(6, 182, 212, 0.45)" />
                  <stop offset="70%" stopColor="rgba(139, 92, 246, 0.45)" />
                  <stop offset="100%" stopColor="rgba(139, 92, 246, 0)" />
                </linearGradient>
              </defs>
              <path
                ref={wavePathRef}
                d="M 0 160 Q 300 136, 600 160 T 1200 160"
                fill="none"
                stroke="url(#studio-wave-cyan)"
                strokeWidth={keyPulse > 0 ? 2.2 : 1.4}
                className="transition-[stroke-width] duration-200"
              />
            </svg>
          )}
        </div>
      )}

      {/* Per-Theme Architectural Grid Overlay (driven by THEME_BACKDROP_CONFIGS) */}
      {backdropConfig.gridOverlay?.enabled && (
        <div
          className={`absolute inset-0 pointer-events-none transition-opacity duration-500 ${
            shouldAnimate ? 'cyber-ground-grid-animated' : ''
          }`}
          style={{
            opacity: isDark
              ? backdropConfig.gridOverlay.opacityDark
              : backdropConfig.gridOverlay.opacityLight,
            backgroundImage: (() => {
              const lineColor = isDark
                ? backdropConfig.gridOverlay.colorDark
                : backdropConfig.gridOverlay.colorLight;
              return `linear-gradient(to right, ${lineColor} 1px, transparent 1px), linear-gradient(to bottom, ${lineColor} 1px, transparent 1px)`;
            })(),
            backgroundSize: `${backdropConfig.gridOverlay.cellSizePx}px ${backdropConfig.gridOverlay.cellSizePx}px`,
          }}
        />
      )}

      {/* Per-Theme Multi-Point Radial Aesthetic Overlays (Animated at theme speed) */}
      {backdropConfig.radialOverlays[schemeKey].length > 0 && (
        <div
          className={`absolute inset-[-4%] pointer-events-none transition-opacity duration-700 ${
            shouldAnimate ? 'backdrop-radials-animated' : ''
          }`}
          style={{
            backgroundImage: `var(--theme-backdrop-radials, ${backdropConfig.radialOverlays[schemeKey].join(', ')})`,
          }}
        />
      )}

      {/* Per-Theme Procedural Film-Grain / Noise Overlay */}
      {backdropConfig.noiseOverlay.enabled && (
        <svg
          className="absolute inset-0 w-full h-full pointer-events-none"
          style={{
            opacity: isDark
              ? backdropConfig.noiseOverlay.opacityDark
              : backdropConfig.noiseOverlay.opacityLight,
            mixBlendMode: backdropConfig.noiseOverlay.blendMode,
          }}
        >
          <filter id={noiseFilterId}>
            <feTurbulence
              type="fractalNoise"
              baseFrequency={backdropConfig.noiseOverlay.baseFrequency}
              numOctaves={2}
              stitchTiles="stitch"
            />
          </filter>
          <rect width="100%" height="100%" filter={`url(#${noiseFilterId})`} />
        </svg>
      )}

      {/* Per-Theme Vignette Depth Layer */}
      <div
        className="absolute inset-0 pointer-events-none transition-opacity duration-700"
        style={{
          background: `var(--theme-backdrop-vignette, ${backdropConfig.vignette[schemeKey]})`,
        }}
      />

      {/* Adaptive Theme-Tinted Contrast Scrim (Keeps scenic background vivid in Chat) */}
      <div
        className="absolute inset-0 transition-all duration-500"
        style={{
          backgroundColor: 'var(--theme-scrim-overlay)',
          opacity: !isChatView
            ? SCRIM_OPACITY_MAP[scrimIntensity]
            : !isEmpty
              ? scrimIntensity === 'subtle'
                ? 0.04
                : scrimIntensity === 'focus'
                  ? 0.36
                  : 0.12
              : isDark
                ? 0.1
                : 0.04,
          backdropFilter:
            !isChatView && scrimIntensity !== 'subtle'
              ? 'blur(2px)'
              : isChatView && !isEmpty && scrimIntensity === 'focus'
                ? 'blur(2px)'
                : 'none',
        }}
      />
    </div>
  );
};
