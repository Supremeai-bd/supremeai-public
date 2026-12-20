import type { BackdropLayerProps } from './useBackdropRenderer';
import { CHAT_SCRIM_OPACITY_MAP, SCRIM_OPACITY_MAP } from './scenes';

export function BackdropOverlays({
  backdropConfig,
  schemeKey,
  isDark,
  shouldAnimate,
  noiseFilterId,
  isChatView,
  isEmpty,
  scrimIntensity,
}: BackdropLayerProps) {
  return (
    <>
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

      <div
        className="absolute inset-0 pointer-events-none transition-opacity duration-700"
        style={{
          background: `var(--theme-backdrop-vignette, ${backdropConfig.vignette[schemeKey]})`,
        }}
      />

      <div
        className="absolute inset-0 transition-all duration-500"
        style={{
          backgroundColor: 'var(--theme-scrim-overlay)',
          opacity: !isChatView
            ? SCRIM_OPACITY_MAP[scrimIntensity]
            : !isEmpty
              ? CHAT_SCRIM_OPACITY_MAP[scrimIntensity]
              : scrimIntensity === 'subtle'
                ? 0
                : scrimIntensity === 'focus'
                  ? isDark
                    ? 0.28
                    : 0.18
                  : isDark
                    ? 0.1
                    : 0.04,
          backdropFilter:
            !isChatView && scrimIntensity !== 'subtle'
              ? 'blur(2px)'
              : isChatView && scrimIntensity === 'focus'
                ? 'blur(2px)'
                : 'none',
        }}
      />
    </>
  );
}
