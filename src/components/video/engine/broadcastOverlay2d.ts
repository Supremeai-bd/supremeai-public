import type { VideoProjectSpec, VideoSceneSpec, VideoSubtitleMode } from '../videoScriptSchema';
import { drawRoundedRect, type MediaImageCache, wrapCanvasTextLines } from './mediaAndTemplates2d';
import { easeOutCubic } from './sceneBuilders3d';

// বাংলা মন্তব্য: ব্রডকাস্ট টাইপোগ্রাফি, কাস্টম ব্র্যান্ড লোগো সিগনেচার এবং ওয়ার্ড-বাই-ওয়ার্ড (Karaoke) হাইলাইটেড বাংলা সাবটাইটেল রেন্ডারার।

export type LegacyOrModernSubtitleMode = VideoSubtitleMode | 'bengali';

export interface BroadcastRenderOptions {
  subtitleMode: LegacyOrModernSubtitleMode;
  showSafeGuides?: boolean;
  audioEnergy?: number;
}

function normalizeSubtitleMode(mode: LegacyOrModernSubtitleMode): VideoSubtitleMode {
  if (mode === 'bengali') return 'bn';
  return mode;
}

export function drawVectorEmblem(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  accentHex: string
): void {
  ctx.save();
  ctx.translate(cx, cy);

  const drawHex = (r: number) => {
    ctx.beginPath();
    for (let i = 0; i < 6; i += 1) {
      const a = (Math.PI / 3) * i - Math.PI / 2;
      const x = Math.cos(a) * r;
      const y = Math.sin(a) * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
  };

  ctx.strokeStyle = accentHex;
  ctx.lineWidth = Math.max(1.5, radius * 0.14);
  drawHex(radius);
  ctx.stroke();

  ctx.fillStyle = `${accentHex}33`;
  ctx.lineWidth = Math.max(1, radius * 0.09);
  drawHex(radius * 0.62);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#38bdf8';
  ctx.beginPath();
  ctx.arc(0, 0, radius * 0.2, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawWrappedCenteredText(
  ctx: CanvasRenderingContext2D,
  text: string,
  cx: number,
  cy: number,
  maxWidth: number,
  lineHeight: number
): void {
  const lines = wrapCanvasTextLines(ctx, text, maxWidth);
  const totalH = (lines.length - 1) * lineHeight;
  lines.forEach((line, idx) => {
    ctx.fillText(line, cx, cy - totalH * 0.5 + idx * lineHeight);
  });
}

/**
 * বাংলা মন্তব্য: ওয়ার্ড-বাই-ওয়ার্ড কারাওকে হাইলাইটসহ অথবা স্ট্যান্ডার্ড বাংলা/দ্বিভাষিক সাবটাইটেল রেন্ডারিং।
 */
export function drawBroadcastSubtitles(
  ctx: CanvasRenderingContext2D,
  sceneSpec: VideoSceneSpec,
  progress: number,
  sceneAlpha: number,
  rawMode: LegacyOrModernSubtitleMode,
  w: number,
  h: number,
  u: number
): void {
  const mode = normalizeSubtitleMode(rawMode);
  if (mode === 'off') return;

  const raw = sceneSpec.voiceoverBn.trim();
  if (!raw) return;

  const parts = raw
    .split(/(?<=[।?!—])\s+/)
    .map((p) => p.trim())
    .filter(Boolean);

  let activeBn = raw;
  let chunkProgress = progress;
  if (parts.length > 1) {
    const scaled = Math.min(parts.length - 0.0001, Math.max(0, progress * parts.length));
    const chunkIdx = Math.floor(scaled);
    activeBn = parts[chunkIdx];
    chunkProgress = scaled - chunkIdx;
  }

  const fontSize = Math.round(u * 0.033);
  const lineHeight = Math.round(fontSize * 1.48);
  ctx.save();
  ctx.globalAlpha = Math.min(1, sceneAlpha * 1.05);
  ctx.font = `600 ${fontSize}px "Noto Sans Bengali", "Plus Jakarta Sans", sans-serif`;
  ctx.textBaseline = 'middle';

  const maxTextWidth = w * 0.84;
  const lines = wrapCanvasTextLines(ctx, activeBn, maxTextWidth);
  const blockHeight =
    lines.length * lineHeight + (mode === 'bilingual' ? u * 0.042 : 0) + u * 0.036;
  const boxW = Math.min(w * 0.9, maxTextWidth + u * 0.075);
  const boxX = (w - boxW) * 0.5;
  const boxY = h * 0.885 - blockHeight * 0.5;

  ctx.fillStyle = 'rgba(3, 8, 22, 0.82)';
  ctx.strokeStyle = `${sceneSpec.accentHex}44`;
  ctx.lineWidth = 1.2;
  drawRoundedRect(ctx, boxX, boxY, boxW, blockHeight, 14);
  ctx.fill();
  ctx.stroke();

  const firstLineY = boxY + u * 0.02 + lineHeight * 0.5;

  if (mode === 'karaoke-bn') {
    const lineWords = lines.map((line) => line.split(/\s+/).filter(Boolean));
    const totalWords = Math.max(
      1,
      lineWords.reduce((acc, lw) => acc + lw.length, 0)
    );
    const activeWordGlobal = Math.min(
      totalWords - 1,
      Math.max(0, Math.floor(chunkProgress * totalWords))
    );

    let wordCursor = 0;
    ctx.textAlign = 'left';

    lineWords.forEach((wordsInLine, lineIdx) => {
      const fullLineStr = wordsInLine.join(' ');
      const lineW = ctx.measureText(fullLineStr).width;
      let xCursor = (w - lineW) * 0.5;
      const y = firstLineY + lineIdx * lineHeight;
      const spaceW = ctx.measureText(' ').width;

      for (const word of wordsInLine) {
        const wordW = ctx.measureText(word).width;
        const isCurrent = wordCursor === activeWordGlobal;
        const isSpoken = wordCursor < activeWordGlobal;

        if (isCurrent) {
          ctx.save();
          ctx.fillStyle = `${sceneSpec.accentHex}33`;
          drawRoundedRect(ctx, xCursor - 4, y - fontSize * 0.62, wordW + 8, fontSize * 1.24, 6);
          ctx.fill();
          ctx.restore();
          ctx.fillStyle = sceneSpec.accentHex;
        } else if (isSpoken) {
          ctx.fillStyle = '#ffffff';
        } else {
          ctx.fillStyle = 'rgba(203, 213, 225, 0.72)';
        }

        ctx.fillText(word, xCursor, y);
        xCursor += wordW + spaceW;
        wordCursor += 1;
      }
    });
  } else {
    ctx.textAlign = 'center';
    ctx.fillStyle = '#f8fafc';
    lines.forEach((line, idx) => {
      ctx.fillText(line, w * 0.5, firstLineY + idx * lineHeight);
    });
  }

  if (mode === 'bilingual') {
    ctx.textAlign = 'center';
    ctx.font = `500 ${Math.round(u * 0.021)}px "Plus Jakarta Sans", sans-serif`;
    ctx.fillStyle = 'rgba(186, 230, 253, 0.85)';
    ctx.fillText(sceneSpec.headline, w * 0.5, firstLineY + lines.length * lineHeight + u * 0.008);
  }

  ctx.restore();
}

export function drawBroadcastOverlay(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  timeSec: number,
  spec: VideoProjectSpec,
  sceneSpec: VideoSceneSpec,
  progress: number,
  localTime: number,
  options: BroadcastRenderOptions,
  imageCache: MediaImageCache,
  skipCenterTypography = false
): void {
  const isPortrait = h >= w;
  const u = Math.min(w, h);

  // Top & bottom contrast scrims
  const topScrim = ctx.createLinearGradient(0, 0, 0, h * 0.2);
  topScrim.addColorStop(0, 'rgba(2, 6, 23, 0.72)');
  topScrim.addColorStop(1, 'rgba(2, 6, 23, 0)');
  ctx.fillStyle = topScrim;
  ctx.fillRect(0, 0, w, h * 0.2);

  const bottomScrim = ctx.createLinearGradient(0, h * 0.68, 0, h);
  bottomScrim.addColorStop(0, 'rgba(2, 6, 23, 0)');
  bottomScrim.addColorStop(0.55, 'rgba(2, 6, 23, 0.74)');
  bottomScrim.addColorStop(1, 'rgba(2, 6, 23, 0.94)');
  ctx.fillStyle = bottomScrim;
  ctx.fillRect(0, h * 0.68, w, h * 0.32);

  const duration = Math.max(1, sceneSpec.endSec - sceneSpec.startSec);
  const fadeIn = easeOutCubic(Math.min(1, localTime / 0.55));
  const fadeOut =
    sceneSpec.visualMode === 'global-finale'
      ? 1
      : easeOutCubic(Math.min(1, Math.max(0, (duration - localTime) / 0.4)));
  const sceneAlpha = Math.min(fadeIn, fadeOut);

  // Top brand signature (Custom uploaded logo OR vector emblem)
  ctx.save();
  ctx.globalAlpha = 0.88;
  const topY = Math.round(h * 0.052);
  const logoRadius = Math.round(u * 0.026);
  const logoCenterX = Math.round(w * 0.085);
  const brandLogoImg = imageCache.get(spec.brandLogoDataUrl);

  if (brandLogoImg) {
    ctx.save();
    drawRoundedRect(
      ctx,
      logoCenterX - logoRadius,
      topY - logoRadius,
      logoRadius * 2,
      logoRadius * 2,
      logoRadius * 0.45
    );
    ctx.clip();
    ctx.drawImage(
      brandLogoImg,
      logoCenterX - logoRadius,
      topY - logoRadius,
      logoRadius * 2,
      logoRadius * 2
    );
    ctx.restore();
  } else {
    drawVectorEmblem(ctx, logoCenterX, topY, logoRadius, sceneSpec.accentHex);
  }

  ctx.fillStyle = '#e2e8f0';
  ctx.font = `700 ${Math.round(u * 0.024)}px "Plus Jakarta Sans", system-ui, sans-serif`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(spec.brandName, Math.round(w * 0.085 + u * 0.046), topY + 1);

  ctx.textAlign = 'right';
  ctx.fillStyle = 'rgba(186, 230, 253, 0.78)';
  ctx.font = `500 ${Math.round(u * 0.021)}px "JetBrains Mono", monospace`;
  const mins = Math.floor(timeSec / 60);
  const secs = Math.floor(timeSec % 60);
  ctx.fillText(
    `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`,
    Math.round(w * 0.92),
    topY + 1
  );
  ctx.restore();

  // Main Kinetic Typography Block (skipped when 2D commercial card already rendered structured center layout)
  if (!skipCenterTypography) {
    ctx.save();
    ctx.globalAlpha = sceneAlpha;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const slideOffset = (1 - fadeIn) * u * 0.035;
    const isFinale = sceneSpec.visualMode === 'global-finale';
    const hasKeywords = Array.isArray(sceneSpec.keywords) && sceneSpec.keywords.length > 0;

    if (isFinale) {
      const showCta = progress >= 0.56;
      const ctaAlpha = easeOutCubic((progress - 0.56) / 0.18);
      const centerBaseY = isPortrait ? h * 0.56 : h * 0.54;

      ctx.font = `700 ${Math.round(u * 0.092)}px "Plus Jakarta Sans", system-ui, sans-serif`;
      ctx.shadowColor = `${sceneSpec.accentHex}8c`;
      ctx.shadowBlur = 24;
      ctx.fillStyle = '#ffffff';
      ctx.fillText(spec.brandName, w * 0.5, centerBaseY + slideOffset);

      ctx.shadowBlur = 0;
      ctx.font = `600 ${Math.round(u * 0.038)}px "Plus Jakarta Sans", system-ui, sans-serif`;
      ctx.fillStyle = '#bae6fd';
      ctx.fillText(spec.sloganPrimary, w * 0.5, centerBaseY + u * 0.088 + slideOffset);

      ctx.font = `500 ${Math.round(u * 0.034)}px "Plus Jakarta Sans", system-ui, sans-serif`;
      ctx.fillStyle = '#e0f2fe';
      ctx.fillText(spec.sloganSecondary, w * 0.5, centerBaseY + u * 0.142 + slideOffset);

      if (showCta && (sceneSpec.ctaPrimary || sceneSpec.ctaSecondary)) {
        ctx.save();
        ctx.globalAlpha = sceneAlpha * ctaAlpha;
        const ctaY = centerBaseY + u * 0.228;
        ctx.strokeStyle = `${sceneSpec.accentHex}73`;
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.moveTo(w * 0.32, ctaY - u * 0.042);
        ctx.lineTo(w * 0.68, ctaY - u * 0.042);
        ctx.stroke();

        ctx.font = `700 ${Math.round(u * 0.029)}px "Plus Jakarta Sans", system-ui, sans-serif`;
        ctx.fillStyle = '#ffffff';
        if (sceneSpec.ctaPrimary) {
          ctx.fillText(sceneSpec.ctaPrimary, w * 0.5, ctaY);
        }
        ctx.font = `500 ${Math.round(u * 0.025)}px "Plus Jakarta Sans", system-ui, sans-serif`;
        ctx.fillStyle = '#7dd3fc';
        if (sceneSpec.ctaSecondary) {
          ctx.fillText(sceneSpec.ctaSecondary, w * 0.5, ctaY + u * 0.046);
        }
        ctx.restore();
      }
    } else if (hasKeywords && sceneSpec.keywords) {
      const count = sceneSpec.keywords.length;
      const beatFloat = Math.min(count - 0.001, progress * count);
      const beatIdx = Math.floor(beatFloat);
      const beatLocal = beatFloat - beatIdx;
      const beatAlpha = Math.min(
        easeOutCubic(Math.min(1, beatLocal / 0.18)),
        easeOutCubic(Math.min(1, (1 - beatLocal) / 0.14))
      );
      const beatSlide = (1 - easeOutCubic(Math.min(1, beatLocal / 0.22))) * u * 0.028;
      const phrase = sceneSpec.keywords[beatIdx];
      const textY = isPortrait ? h * 0.215 : h * 0.19;

      if (sceneSpec.qualifier || sceneSpec.badgeText) {
        ctx.font = `600 ${Math.round(u * 0.021)}px "Plus Jakarta Sans", system-ui, sans-serif`;
        ctx.fillStyle = sceneSpec.accentHex;
        ctx.fillText(sceneSpec.qualifier || sceneSpec.badgeText || '', w * 0.5, textY - u * 0.072);
      }

      ctx.save();
      ctx.globalAlpha = sceneAlpha * beatAlpha;
      ctx.font = `700 ${Math.round(u * 0.056)}px "Plus Jakarta Sans", system-ui, sans-serif`;
      ctx.fillStyle = '#ffffff';
      ctx.shadowColor = `${sceneSpec.accentHex}80`;
      ctx.shadowBlur = 18;
      drawWrappedCenteredText(
        ctx,
        phrase,
        w * 0.5,
        textY + beatSlide,
        w * 0.84,
        Math.round(u * 0.07)
      );
      ctx.restore();

      const dashW = u * 0.055;
      const dashGap = u * 0.018;
      const totalDashW = count * dashW + (count - 1) * dashGap;
      const startX = (w - totalDashW) * 0.5;
      const dashY = textY + u * 0.105;
      for (let i = 0; i < count; i += 1) {
        ctx.fillStyle = i === beatIdx ? sceneSpec.accentHex : 'rgba(148, 163, 184, 0.35)';
        ctx.fillRect(startX + i * (dashW + dashGap), dashY, dashW, 3);
      }
    } else {
      const textY =
        sceneSpec.visualMode === 'neural-genesis'
          ? isPortrait
            ? h * 0.67
            : h * 0.66
          : isPortrait
            ? h * 0.23
            : h * 0.21;

      if (sceneSpec.badgeText) {
        ctx.font = `700 ${Math.round(u * 0.022)}px "Plus Jakarta Sans", system-ui, sans-serif`;
        ctx.fillStyle = sceneSpec.accentHex;
        ctx.fillText(sceneSpec.badgeText.toUpperCase(), w * 0.5, textY - u * 0.08 + slideOffset);
      }

      ctx.font = `700 ${Math.round(u * 0.064)}px "Plus Jakarta Sans", system-ui, sans-serif`;
      ctx.fillStyle = '#ffffff';
      ctx.shadowColor = `${sceneSpec.accentHex}70`;
      ctx.shadowBlur = 22;
      drawWrappedCenteredText(
        ctx,
        sceneSpec.headline,
        w * 0.5,
        textY + slideOffset,
        w * 0.84,
        Math.round(u * 0.078)
      );

      if (sceneSpec.subHeadline) {
        ctx.shadowBlur = 0;
        ctx.font = `500 ${Math.round(u * 0.027)}px "Noto Sans Bengali", "Plus Jakarta Sans", system-ui, sans-serif`;
        ctx.fillStyle = '#bae6fd';
        ctx.fillText(sceneSpec.subHeadline, w * 0.5, textY + u * 0.105 + slideOffset);
      }

      if (sceneSpec.ctaPrimary) {
        const ctaY = textY + u * 0.175 + slideOffset;
        const btnW = Math.min(w * 0.72, u * 0.48);
        const btnH = u * 0.062;
        ctx.shadowBlur = 0;
        ctx.fillStyle = sceneSpec.accentHex;
        drawRoundedRect(ctx, w * 0.5 - btnW * 0.5, ctaY - btnH * 0.5, btnW, btnH, btnH * 0.5);
        ctx.fill();
        ctx.fillStyle = '#020617';
        ctx.font = `800 ${Math.round(u * 0.024)}px "Plus Jakarta Sans", sans-serif`;
        ctx.fillText(sceneSpec.ctaPrimary, w * 0.5, ctaY + 1);
      }
    }
    ctx.restore();
  }

  // Subtitles in lower-third safe zone
  if (options.subtitleMode !== 'off' && sceneSpec.voiceoverBn.trim()) {
    drawBroadcastSubtitles(ctx, sceneSpec, progress, sceneAlpha, options.subtitleMode, w, h, u);
  }

  // Safe zone guide overlay (optional)
  if (options.showSafeGuides) {
    ctx.save();
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.35)';
    ctx.setLineDash([6, 6]);
    ctx.lineWidth = 1;
    ctx.strokeRect(w * 0.07, h * 0.08, w * 0.86, h * 0.84);
    ctx.restore();
  }

  // Bottom subtle timeline hairline
  const overallProgress = Math.max(0, Math.min(1, timeSec / Math.max(1, spec.totalDurationSec)));
  ctx.fillStyle = 'rgba(148, 163, 184, 0.22)';
  ctx.fillRect(0, h - 4, w, 4);
  const barGrad = ctx.createLinearGradient(0, 0, w, 0);
  barGrad.addColorStop(0, sceneSpec.accentHex);
  barGrad.addColorStop(0.55, '#3b82f6');
  barGrad.addColorStop(1, sceneSpec.secondaryHex);
  ctx.fillStyle = barGrad;
  ctx.fillRect(0, h - 4, w * overallProgress, 4);
}
