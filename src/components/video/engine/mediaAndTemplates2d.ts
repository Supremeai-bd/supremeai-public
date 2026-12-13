import type { KenBurnsDirection, VideoProjectSpec, VideoSceneSpec } from '../videoScriptSchema';
import { easeInOutCubic, easeOutCubic } from './sceneBuilders3d';

// বাংলা মন্তব্য: কাস্টম ছবি/লোগো ক্যাশ, Ken Burns প্যান/জুম ব্যাকড্রপ এবং প্রোডাক্ট/অফার/টিউটোরিয়াল/রিভিউ ২ডি গ্লাসমরফিক টেমপ্লেট রেন্ডারার।

export class MediaImageCache {
  private cache = new Map<string, HTMLImageElement>();

  public get(src?: string): HTMLImageElement | null {
    if (!src || typeof Image === 'undefined') return null;
    const existing = this.cache.get(src);
    if (existing) {
      return existing.complete && existing.naturalWidth > 0 ? existing : null;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = src;
    this.cache.set(src, img);
    return img.complete && img.naturalWidth > 0 ? img : null;
  }

  public preloadSpec(spec: VideoProjectSpec): void {
    if (spec.brandLogoDataUrl) this.get(spec.brandLogoDataUrl);
    for (const scene of spec.scenes) {
      if (scene.mediaDataUrl) this.get(scene.mediaDataUrl);
    }
  }

  public clear(): void {
    this.cache.clear();
  }
}

export function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const radius = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

export function wrapCanvasTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth || !current) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

export function drawKenBurnsImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
  progress: number,
  direction: KenBurnsDirection = 'zoom-in',
  fit: 'cover' | 'contain' = 'cover',
  borderRadius = 0
): void {
  const iw = Math.max(1, img.naturalWidth);
  const ih = Math.max(1, img.naturalHeight);
  const t = easeInOutCubic(progress);

  ctx.save();
  if (borderRadius > 0) {
    drawRoundedRect(ctx, boxX, boxY, boxW, boxH, borderRadius);
    ctx.clip();
  } else {
    ctx.beginPath();
    ctx.rect(boxX, boxY, boxW, boxH);
    ctx.clip();
  }

  let scale = 1.0;
  let offsetX = 0;
  const offsetY = 0;

  if (direction === 'zoom-in') {
    scale = 1.02 + t * 0.14;
  } else if (direction === 'zoom-out') {
    scale = 1.16 - t * 0.14;
  } else if (direction === 'pan-left') {
    scale = 1.12;
    offsetX = (0.5 - t) * boxW * 0.08;
  } else if (direction === 'pan-right') {
    scale = 1.12;
    offsetX = (t - 0.5) * boxW * 0.08;
  }

  const baseScale =
    fit === 'contain' ? Math.min(boxW / iw, boxH / ih) : Math.max(boxW / iw, boxH / ih);
  const drawW = iw * baseScale * scale;
  const drawH = ih * baseScale * scale;
  const dx = boxX + (boxW - drawW) * 0.5 + offsetX;
  const dy = boxY + (boxH - drawH) * 0.5 + offsetY;

  ctx.drawImage(img, dx, dy, drawW, drawH);
  ctx.restore();
}

export function drawFallbackBackdrop(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  sceneSpec: VideoSceneSpec,
  progress: number
): void {
  const bg = ctx.createLinearGradient(0, 0, 0, h);
  bg.addColorStop(0, '#020617');
  bg.addColorStop(0.5, '#0b1838');
  bg.addColorStop(1, '#030712');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  const glow = ctx.createRadialGradient(w * 0.5, h * 0.44, 12, w * 0.5, h * 0.44, w * 0.65);
  glow.addColorStop(0, `${sceneSpec.accentHex}44`);
  glow.addColorStop(0.6, `${sceneSpec.secondaryHex}1a`);
  glow.addColorStop(1, 'rgba(3,7,18,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);

  ctx.save();
  ctx.strokeStyle = `${sceneSpec.accentHex}55`;
  ctx.lineWidth = 1.5;
  for (let i = 0; i < 4; i += 1) {
    ctx.beginPath();
    ctx.arc(
      w * 0.5,
      h * 0.44,
      (w * 0.14 + i * w * 0.08) * (0.94 + progress * 0.08),
      0,
      Math.PI * 2
    );
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * বাংলা মন্তব্য: কমার্শিয়াল ও কনটেন্ট ভিজ্যুয়াল মোডগুলোর (`product-showcase`, `promo-offer`, `educational-explainer`, `testimonial-quote`, `media-backdrop`)
 * এবং যেকোনো কাস্টম সিন ছবির রেন্ডারিং হ্যান্ডেল করে। `true` রিটার্ন করলে মূল ব্রডকাস্ট ওভারলে নিজস্ব জায়গা ফাঁকা রাখে।
 */
export function renderHybridSceneLayer(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  spec: VideoProjectSpec,
  sceneSpec: VideoSceneSpec,
  progress: number,
  localTime: number,
  imageCache: MediaImageCache
): boolean {
  const u = Math.min(w, h);
  const isPortrait = h >= w;
  const mode = sceneSpec.visualMode;
  const customImage = imageCache.get(sceneSpec.mediaDataUrl);
  const fadeIn = easeOutCubic(Math.min(1, localTime / 0.5));
  const slideY = (1 - fadeIn) * u * 0.03;

  // ১. যদি ইউজার ৩ডি মোডেও ছবি আপলোড করে অথবা `media-backdrop` বেছে নেয় — ফুল-স্ক্রিন Ken Burns ব্যাকড্রপ + গ্লো স্ক্রিম
  if (mode === 'media-backdrop' || (customImage && mode !== 'product-showcase')) {
    if (customImage) {
      drawKenBurnsImage(
        ctx,
        customImage,
        0,
        0,
        w,
        h,
        progress,
        sceneSpec.kenBurns || 'zoom-in',
        sceneSpec.mediaFit || 'cover',
        0
      );
      const overlay = ctx.createLinearGradient(0, 0, 0, h);
      overlay.addColorStop(0, 'rgba(2, 6, 23, 0.58)');
      overlay.addColorStop(0.48, 'rgba(2, 6, 23, 0.34)');
      overlay.addColorStop(1, 'rgba(2, 6, 23, 0.88)');
      ctx.fillStyle = overlay;
      ctx.fillRect(0, 0, w, h);
    }
    if (mode === 'media-backdrop') {
      return false; // স্ট্যান্ডার্ড হেডলাইন ও সাবটাইটেল উপরে রেন্ডার হবে
    }
  }

  if (mode === 'product-showcase') {
    ctx.save();
    ctx.globalAlpha = fadeIn;

    const cardW = isPortrait ? w * 0.84 : w * 0.78;
    const cardH = isPortrait ? h * 0.56 : h * 0.62;
    const cardX = (w - cardW) * 0.5;
    const cardY = (isPortrait ? h * 0.16 : h * 0.15) + slideY;

    // অ্যাম্বিয়েন্ট গ্লো
    const ambient = ctx.createRadialGradient(
      w * 0.5,
      cardY + cardH * 0.45,
      u * 0.05,
      w * 0.5,
      cardY + cardH * 0.45,
      cardW * 0.75
    );
    ambient.addColorStop(0, `${sceneSpec.accentHex}42`);
    ambient.addColorStop(1, 'rgba(2,6,23,0)');
    ctx.fillStyle = ambient;
    ctx.fillRect(0, 0, w, h);

    // গ্লাসমরফিক কার্ড
    ctx.fillStyle = 'rgba(8, 15, 34, 0.82)';
    ctx.strokeStyle = `${sceneSpec.accentHex}66`;
    ctx.lineWidth = 1.8;
    drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 24);
    ctx.fill();
    ctx.stroke();

    // মিডিয়া / প্রোডাক্ট ভিজ্যুয়াল ফ্রেম
    const mediaPad = u * 0.032;
    const mediaBoxX = isPortrait ? cardX + mediaPad : cardX + mediaPad;
    const mediaBoxY = cardY + mediaPad;
    const mediaBoxW = isPortrait ? cardW - mediaPad * 2 : cardW * 0.46;
    const mediaBoxH = isPortrait ? cardH * 0.54 : cardH - mediaPad * 2;

    if (customImage) {
      drawKenBurnsImage(
        ctx,
        customImage,
        mediaBoxX,
        mediaBoxY,
        mediaBoxW,
        mediaBoxH,
        progress,
        sceneSpec.kenBurns || 'zoom-in',
        sceneSpec.mediaFit || 'cover',
        16
      );
    } else {
      const phGrad = ctx.createLinearGradient(
        mediaBoxX,
        mediaBoxY,
        mediaBoxX + mediaBoxW,
        mediaBoxY + mediaBoxH
      );
      phGrad.addColorStop(0, `${sceneSpec.accentHex}38`);
      phGrad.addColorStop(1, `${sceneSpec.secondaryHex}30`);
      ctx.fillStyle = phGrad;
      drawRoundedRect(ctx, mediaBoxX, mediaBoxY, mediaBoxW, mediaBoxH, 16);
      ctx.fill();

      // স্টাইলিশ প্রোডাক্ট পেডেস্টাল রিং
      const cx = mediaBoxX + mediaBoxW * 0.5;
      const cy = mediaBoxY + mediaBoxH * 0.5;
      ctx.strokeStyle = `${sceneSpec.accentHex}aa`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(
        cx,
        cy,
        Math.min(mediaBoxW, mediaBoxH) * (0.26 + Math.sin(localTime * 2) * 0.02),
        0,
        Math.PI * 2
      );
      ctx.stroke();
      ctx.fillStyle = '#f8fafc';
      ctx.font = `700 ${Math.round(u * 0.038)}px "Plus Jakarta Sans", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(spec.brandName, cx, cy);
    }

    // প্রাইস / ডিসকাউন্ট ফ্লোটিং ব্যাজ
    if (sceneSpec.priceBadge) {
      const badgeFont = Math.round(u * 0.028);
      ctx.font = `800 ${badgeFont}px "Plus Jakarta Sans", sans-serif`;
      const bw = ctx.measureText(sceneSpec.priceBadge).width + u * 0.05;
      const bh = u * 0.055;
      const bx = mediaBoxX + mediaBoxW - bw - u * 0.02;
      const by = mediaBoxY + u * 0.02;
      ctx.fillStyle = sceneSpec.accentHex;
      drawRoundedRect(ctx, bx, by, bw, bh, bh * 0.5);
      ctx.fill();
      ctx.fillStyle = '#020617';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(sceneSpec.priceBadge, bx + bw * 0.5, by + bh * 0.52);
    }

    // টেক্সট সেকশন
    const textCenterX = isPortrait
      ? cardX + cardW * 0.5
      : mediaBoxX + mediaBoxW + (cardW - mediaBoxW - mediaPad * 2) * 0.5;
    const textMaxW = isPortrait ? cardW - mediaPad * 2.4 : cardW * 0.45;
    let cursorY = isPortrait ? mediaBoxY + mediaBoxH + u * 0.052 : cardY + cardH * 0.3;

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    if (sceneSpec.badgeText) {
      ctx.font = `700 ${Math.round(u * 0.021)}px "Plus Jakarta Sans", sans-serif`;
      ctx.fillStyle = sceneSpec.accentHex;
      ctx.fillText(sceneSpec.badgeText.toUpperCase(), textCenterX, cursorY);
      cursorY += u * 0.052;
    }

    ctx.font = `800 ${Math.round(u * 0.046)}px "Plus Jakarta Sans", sans-serif`;
    ctx.fillStyle = '#ffffff';
    const titleLines = wrapCanvasTextLines(ctx, sceneSpec.headline, textMaxW).slice(0, 2);
    titleLines.forEach((line) => {
      ctx.fillText(line, textCenterX, cursorY);
      cursorY += u * 0.056;
    });

    if (sceneSpec.subHeadline) {
      ctx.font = `500 ${Math.round(u * 0.025)}px "Noto Sans Bengali", "Plus Jakarta Sans", sans-serif`;
      ctx.fillStyle = '#cbd5e1';
      const subLines = wrapCanvasTextLines(ctx, sceneSpec.subHeadline, textMaxW).slice(0, 2);
      subLines.forEach((line) => {
        ctx.fillText(line, textCenterX, cursorY + u * 0.008);
        cursorY += u * 0.036;
      });
    }

    if (sceneSpec.ctaPrimary) {
      const btnH = u * 0.062;
      const btnW = Math.min(textMaxW, u * 0.44);
      const btnX = textCenterX - btnW * 0.5;
      const btnY = cursorY + u * 0.018;
      const btnGrad = ctx.createLinearGradient(btnX, btnY, btnX + btnW, btnY);
      btnGrad.addColorStop(0, sceneSpec.accentHex);
      btnGrad.addColorStop(1, sceneSpec.secondaryHex);
      ctx.fillStyle = btnGrad;
      drawRoundedRect(ctx, btnX, btnY, btnW, btnH, btnH * 0.5);
      ctx.fill();
      ctx.fillStyle = '#020617';
      ctx.font = `800 ${Math.round(u * 0.024)}px "Plus Jakarta Sans", sans-serif`;
      ctx.fillText(sceneSpec.ctaPrimary, textCenterX, btnY + btnH * 0.52);
    }

    ctx.restore();
    return true;
  }

  if (mode === 'promo-offer') {
    ctx.save();
    ctx.globalAlpha = fadeIn;

    const bannerW = w * 0.84;
    const bannerH = isPortrait ? h * 0.44 : h * 0.54;
    const bannerX = (w - bannerW) * 0.5;
    const bannerY = (isPortrait ? h * 0.21 : h * 0.18) + slideY;

    const grad = ctx.createLinearGradient(bannerX, bannerY, bannerX + bannerW, bannerY + bannerH);
    grad.addColorStop(0, 'rgba(15, 23, 42, 0.9)');
    grad.addColorStop(1, 'rgba(9, 14, 30, 0.92)');
    ctx.fillStyle = grad;
    ctx.strokeStyle = sceneSpec.accentHex;
    ctx.lineWidth = 2.4;
    drawRoundedRect(ctx, bannerX, bannerY, bannerW, bannerH, 28);
    ctx.fill();
    ctx.stroke();

    const pulseScale = 1 + Math.sin(localTime * 4) * 0.025;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const topBadge = sceneSpec.badgeText || 'LIMITED TIME SPECIAL';
    ctx.font = `800 ${Math.round(u * 0.023)}px "Plus Jakarta Sans", sans-serif`;
    const pillW = ctx.measureText(topBadge).width + u * 0.06;
    const pillH = u * 0.05;
    ctx.fillStyle = `${sceneSpec.accentHex}28`;
    ctx.strokeStyle = `${sceneSpec.accentHex}99`;
    ctx.lineWidth = 1.2;
    drawRoundedRect(ctx, w * 0.5 - pillW * 0.5, bannerY + u * 0.045, pillW, pillH, pillH * 0.5);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = sceneSpec.accentHex;
    ctx.fillText(topBadge, w * 0.5, bannerY + u * 0.045 + pillH * 0.52);

    ctx.save();
    ctx.translate(w * 0.5, bannerY + bannerH * 0.44);
    ctx.scale(pulseScale, pulseScale);
    ctx.font = `900 ${Math.round(u * 0.068)}px "Plus Jakarta Sans", sans-serif`;
    ctx.fillStyle = '#ffffff';
    ctx.shadowColor = `${sceneSpec.accentHex}90`;
    ctx.shadowBlur = 24;
    const hLines = wrapCanvasTextLines(ctx, sceneSpec.headline, bannerW * 0.86).slice(0, 2);
    const totalH = (hLines.length - 1) * u * 0.076;
    hLines.forEach((l, idx) => {
      ctx.fillText(l, 0, -totalH * 0.5 + idx * u * 0.076);
    });
    ctx.restore();

    if (sceneSpec.priceBadge) {
      ctx.font = `800 ${Math.round(u * 0.036)}px "Plus Jakarta Sans", sans-serif`;
      ctx.fillStyle = '#fde047';
      ctx.fillText(sceneSpec.priceBadge, w * 0.5, bannerY + bannerH * 0.67);
    } else if (sceneSpec.subHeadline) {
      ctx.font = `600 ${Math.round(u * 0.027)}px "Plus Jakarta Sans", sans-serif`;
      ctx.fillStyle = '#bae6fd';
      ctx.fillText(sceneSpec.subHeadline, w * 0.5, bannerY + bannerH * 0.67);
    }

    if (sceneSpec.ctaPrimary) {
      const ctaW = Math.min(bannerW * 0.72, u * 0.52);
      const ctaH = u * 0.068;
      const ctaX = w * 0.5 - ctaW * 0.5;
      const ctaY = bannerY + bannerH - ctaH - u * 0.048;
      ctx.fillStyle = sceneSpec.accentHex;
      drawRoundedRect(ctx, ctaX, ctaY, ctaW, ctaH, ctaH * 0.5);
      ctx.fill();
      ctx.fillStyle = '#020617';
      ctx.font = `800 ${Math.round(u * 0.026)}px "Plus Jakarta Sans", sans-serif`;
      ctx.fillText(sceneSpec.ctaPrimary, w * 0.5, ctaY + ctaH * 0.52);
    }

    ctx.restore();
    return true;
  }

  if (mode === 'educational-explainer') {
    ctx.save();
    ctx.globalAlpha = fadeIn;

    const panelW = w * 0.86;
    const startY = (isPortrait ? h * 0.16 : h * 0.15) + slideY;

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    if (sceneSpec.qualifier || sceneSpec.badgeText) {
      ctx.font = `700 ${Math.round(u * 0.022)}px "Plus Jakarta Sans", sans-serif`;
      ctx.fillStyle = sceneSpec.accentHex;
      ctx.fillText(
        (sceneSpec.qualifier || sceneSpec.badgeText || '').toUpperCase(),
        w * 0.5,
        startY
      );
    }

    ctx.font = `800 ${Math.round(u * 0.052)}px "Plus Jakarta Sans", sans-serif`;
    ctx.fillStyle = '#ffffff';
    ctx.fillText(sceneSpec.headline, w * 0.5, startY + u * 0.062);

    const items =
      sceneSpec.keywords && sceneSpec.keywords.length > 0
        ? sceneSpec.keywords.slice(0, 4)
        : [
            sceneSpec.subHeadline || 'SIMPLE STEP-BY-STEP PROCESS',
            'PROVEN PRACTICAL FRAMEWORK',
            'DESIGNED FOR REAL RESULTS',
          ];

    const activeIdx = Math.min(items.length - 1, Math.floor(progress * items.length));
    const cardGap = u * 0.022;
    const itemH = u * 0.092;
    const listTop = startY + u * 0.135;

    items.forEach((item, idx) => {
      const isHighlighted = idx <= activeIdx;
      const isCurrent = idx === activeIdx;
      const y = listTop + idx * (itemH + cardGap);
      const x = (w - panelW) * 0.5;

      ctx.fillStyle = isCurrent ? 'rgba(15, 28, 58, 0.92)' : 'rgba(8, 15, 32, 0.75)';
      ctx.strokeStyle = isCurrent
        ? sceneSpec.accentHex
        : isHighlighted
          ? `${sceneSpec.accentHex}55`
          : 'rgba(148, 163, 184, 0.22)';
      ctx.lineWidth = isCurrent ? 2 : 1;
      drawRoundedRect(ctx, x, y, panelW, itemH, 16);
      ctx.fill();
      ctx.stroke();

      // নাম্বার ব্যাজ
      const circleR = itemH * 0.28;
      const circleX = x + u * 0.055;
      const circleY = y + itemH * 0.5;
      ctx.fillStyle = isHighlighted ? sceneSpec.accentHex : 'rgba(51, 65, 85, 0.7)';
      ctx.beginPath();
      ctx.arc(circleX, circleY, circleR, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = isHighlighted ? '#020617' : '#cbd5e1';
      ctx.font = `800 ${Math.round(u * 0.024)}px "JetBrains Mono", monospace`;
      ctx.textAlign = 'center';
      ctx.fillText(String(idx + 1).padStart(2, '0'), circleX, circleY + 1);

      ctx.textAlign = 'left';
      ctx.fillStyle = isHighlighted ? '#f8fafc' : '#94a3b8';
      ctx.font = `700 ${Math.round(u * 0.028)}px "Noto Sans Bengali", "Plus Jakarta Sans", sans-serif`;
      ctx.fillText(item, circleX + circleR + u * 0.032, circleY + 1, panelW - u * 0.14);
    });

    ctx.restore();
    return true;
  }

  if (mode === 'testimonial-quote') {
    ctx.save();
    ctx.globalAlpha = fadeIn;

    const cardW = w * 0.84;
    const cardH = isPortrait ? h * 0.42 : h * 0.5;
    const cardX = (w - cardW) * 0.5;
    const cardY = (isPortrait ? h * 0.22 : h * 0.19) + slideY;

    ctx.fillStyle = 'rgba(10, 18, 38, 0.86)';
    ctx.strokeStyle = `${sceneSpec.accentHex}77`;
    ctx.lineWidth = 1.6;
    drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 26);
    ctx.fill();
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // 5-Star রেটিং বা ব্যাজ
    ctx.font = `700 ${Math.round(u * 0.03)}px "Plus Jakarta Sans", sans-serif`;
    ctx.fillStyle = '#fbbf24';
    ctx.fillText('★ ★ ★ ★ ★', w * 0.5, cardY + u * 0.065);

    ctx.font = `800 ${Math.round(u * 0.046)}px "Plus Jakarta Sans", sans-serif`;
    ctx.fillStyle = '#ffffff';
    const quoteLines = wrapCanvasTextLines(ctx, `"${sceneSpec.headline}"`, cardW * 0.84).slice(
      0,
      3
    );
    const qStart = cardY + cardH * 0.46 - (quoteLines.length - 1) * u * 0.056 * 0.5;
    quoteLines.forEach((line, idx) => {
      ctx.fillText(line, w * 0.5, qStart + idx * u * 0.056);
    });

    if (sceneSpec.subHeadline || sceneSpec.badgeText) {
      ctx.font = `600 ${Math.round(u * 0.024)}px "Plus Jakarta Sans", sans-serif`;
      ctx.fillStyle = sceneSpec.accentHex;
      ctx.fillText(
        sceneSpec.subHeadline || sceneSpec.badgeText || spec.brandName,
        w * 0.5,
        cardY + cardH - u * 0.068
      );
    }

    ctx.restore();
    return true;
  }

  return false;
}
