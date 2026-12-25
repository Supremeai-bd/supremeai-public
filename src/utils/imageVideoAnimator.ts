/**
 * Client-side 16:9 / 9:16 Photo-to-Video renderer powered by HTML5 Canvas + MediaRecorder.
 * Executes AI-directed camera choreography (focal push-in, smooth pan, subtle tilt, lighting sweep,
 * atmospheric bokeh particles, and cinema vignette) to produce a playable & downloadable video clip.
 */

import {
  ANIMATE_ASPECT_DIMENSIONS,
  type AnimateAspectRatio,
  type MotionChoreographyPlan,
} from '../shared/geminiStudioLogic';

export interface RenderAnimatedPhotoOptions {
  imageUrl: string;
  plan: MotionChoreographyPlan;
  aspectRatio: AnimateAspectRatio;
  durationSec: number;
  fps?: number;
  onProgress?: (percent: number) => void;
}

export interface RenderedPhotoVideo {
  blob: Blob;
  url: string;
  mimeType: string;
  extension: string;
  width: number;
  height: number;
  durationSec: number;
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16) || 56;
  const g = parseInt(clean.slice(2, 4), 16) || 189;
  const b = parseInt(clean.slice(4, 6), 16) || 248;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () =>
      reject(new Error('Could not decode the uploaded image for video rendering.'));
    img.src = src;
  });
}

function pickRecorderMime(): { mimeType: string; extension: string } {
  if (typeof MediaRecorder === 'undefined') {
    return { mimeType: 'video/webm', extension: 'webm' };
  }
  const candidates = [
    { mimeType: 'video/mp4;codecs=avc1.42E01E', extension: 'mp4' },
    { mimeType: 'video/mp4', extension: 'mp4' },
    { mimeType: 'video/webm;codecs=vp9', extension: 'webm' },
    { mimeType: 'video/webm;codecs=vp8', extension: 'webm' },
    { mimeType: 'video/webm', extension: 'webm' },
  ];
  for (const c of candidates) {
    if (MediaRecorder.isTypeSupported(c.mimeType)) return c;
  }
  return { mimeType: 'video/webm', extension: 'webm' };
}

interface BokehParticle {
  x: number;
  y: number;
  radius: number;
  vx: number;
  vy: number;
  phase: number;
}

function createParticles(count: number, width: number, height: number): BokehParticle[] {
  const out: BokehParticle[] = [];
  for (let i = 0; i < count; i += 1) {
    const seed = (i + 1) * 9301 + 49297;
    const randA = (seed % 233280) / 233280;
    const randB = ((seed * 7) % 233280) / 233280;
    const randC = ((seed * 13) % 233280) / 233280;
    out.push({
      x: randA * width,
      y: randB * height,
      radius: 4 + randC * 16,
      vx: (randA - 0.5) * 28,
      vy: -12 - randB * 22,
      phase: randC * Math.PI * 2,
    });
  }
  return out;
}

/** Draws a single animated frame at progress `t` in [0, 1]. */
export function drawAnimatedPhotoFrame(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  width: number,
  height: number,
  plan: MotionChoreographyPlan,
  t: number,
  particles: readonly BokehParticle[]
): void {
  const eased = easeInOutCubic(Math.max(0, Math.min(1, t)));
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = '#090d16';
  ctx.fillRect(0, 0, width, height);

  // Compute cover dimensions so photo fills 16:9 or 9:16 cleanly without letterboxing
  const imgAspect = img.naturalWidth / Math.max(1, img.naturalHeight);
  const canvasAspect = width / height;
  const baseW = imgAspect > canvasAspect ? height * imgAspect : width;
  const baseH = imgAspect > canvasAspect ? height : width / imgAspect;

  const scale = plan.startScale + (plan.endScale - plan.startScale) * eased;
  const offsetX = (0.5 - plan.focalX) * baseW * 0.35 + plan.panX * width * (eased - 0.5) * 2;
  const offsetY = (0.5 - plan.focalY) * baseH * 0.35 + plan.panY * height * (eased - 0.5) * 2;
  const rotRad = (plan.rotationDeg * (eased - 0.5) * Math.PI) / 180;

  ctx.save();
  ctx.translate(width / 2 + offsetX, height / 2 + offsetY);
  ctx.rotate(rotRad);
  ctx.scale(scale, scale);
  ctx.drawImage(img, -baseW / 2, -baseH / 2, baseW, baseH);
  ctx.restore();

  // Atmospheric lighting sweep
  if (plan.effect === 'golden-glow' || plan.effect === 'cool-mist') {
    const sweepX = width * (0.15 + eased * 0.7);
    const sweepY = height * (plan.effect === 'golden-glow' ? 0.25 : 0.75);
    const grad = ctx.createRadialGradient(
      sweepX,
      sweepY,
      width * 0.04,
      sweepX,
      sweepY,
      Math.max(width, height) * 0.65
    );
    const tint = plan.effect === 'golden-glow' ? '#f59e0b' : plan.accentColor;
    grad.addColorStop(0, hexToRgba(tint, 0.28));
    grad.addColorStop(0.55, hexToRgba(tint, 0.08));
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }

  // Subtle bokeh / light particles
  if (plan.effect === 'bokeh-sparks' || plan.effect === 'golden-glow') {
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    for (const p of particles) {
      const px = (p.x + p.vx * t * 3 + width) % width;
      const py = (p.y + p.vy * t * 3 + height) % height;
      const pulse = 0.35 + 0.65 * Math.abs(Math.sin(t * Math.PI * 2 + p.phase));
      const g = ctx.createRadialGradient(px, py, 0, px, py, p.radius);
      g.addColorStop(0, hexToRgba(plan.accentColor, 0.42 * pulse));
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(px, py, p.radius, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // Subtle cinematic edge vignette
  const vig = ctx.createRadialGradient(
    width / 2,
    height / 2,
    Math.min(width, height) * 0.32,
    width / 2,
    height / 2,
    Math.max(width, height) * 0.78
  );
  vig.addColorStop(0, 'rgba(0,0,0,0)');
  vig.addColorStop(1, 'rgba(5,8,18,0.42)');
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, width, height);

  // Fade-in & fade-out polish
  if (t < 0.08) {
    ctx.fillStyle = `rgba(5,8,18,${(1 - t / 0.08) * 0.65})`;
    ctx.fillRect(0, 0, width, height);
  } else if (t > 0.92) {
    ctx.fillStyle = `rgba(5,8,18,${((t - 0.92) / 0.08) * 0.55})`;
    ctx.fillRect(0, 0, width, height);
  }
}

/**
 * Renders a real playable video clip from the photo + AI choreography plan in 16:9 or 9:16.
 */
export async function renderAnimatedPhotoVideo(
  options: RenderAnimatedPhotoOptions
): Promise<RenderedPhotoVideo> {
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('This browser does not support video recording via MediaRecorder.');
  }

  const dims = ANIMATE_ASPECT_DIMENSIONS[options.aspectRatio];
  const img = await loadHtmlImage(options.imageUrl);
  const canvas = document.createElement('canvas');
  canvas.width = dims.width;
  canvas.height = dims.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Unable to initialize 2D canvas context for video rendering.');
  }

  const fps = options.fps ?? 30;
  const durationMs = Math.max(2000, Math.min(12000, options.durationSec * 1000));
  const particles = createParticles(22, dims.width, dims.height);
  const { mimeType, extension } = pickRecorderMime();

  const stream = canvas.captureStream(fps);
  const recorder = new MediaRecorder(stream, {
    mimeType,
    videoBitsPerSecond: 4_500_000,
  });

  const chunks: Blob[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };

  const stopped = new Promise<Blob>((resolve, reject) => {
    recorder.onstop = () => {
      const blob = new Blob(chunks, { type: mimeType });
      if (blob.size === 0) {
        reject(new Error('Video encoder produced an empty clip.'));
        return;
      }
      resolve(blob);
    };
    recorder.onerror = () =>
      reject(new Error('MediaRecorder encountered an error while encoding.'));
  });

  drawAnimatedPhotoFrame(ctx, img, dims.width, dims.height, options.plan, 0, particles);
  recorder.start(200);

  const startTime = performance.now();
  await new Promise<void>((resolve) => {
    const tick = (now: number) => {
      const elapsed = now - startTime;
      const progress = Math.min(1, elapsed / durationMs);
      drawAnimatedPhotoFrame(ctx, img, dims.width, dims.height, options.plan, progress, particles);
      options.onProgress?.(Math.round(progress * 100));
      if (progress < 1) {
        requestAnimationFrame(tick);
      } else {
        resolve();
      }
    };
    requestAnimationFrame(tick);
  });

  recorder.stop();
  stream.getTracks().forEach((track) => track.stop());
  const blob = await stopped;
  const url = URL.createObjectURL(blob);

  return {
    blob,
    url,
    mimeType,
    extension,
    width: dims.width,
    height: dims.height,
    durationSec: durationMs / 1000,
  };
}
