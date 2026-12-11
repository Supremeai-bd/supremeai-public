import { useEffect, useId, useState } from 'react';
import { useThemeStore, selectThemeMotionEnabled } from '../../../stores/useThemeStore';
import { MOTION_SPEED_MULTIPLIER, getThemeBackdropConfig } from '../../../data/themePresets';
import { getBackdropAsset } from './assets';
import { useBackdropMotion } from './useBackdropMotion';

// বাংলা মন্তব্য: store/model wiring ও image fallback; canvas drawing আলাদা থাকে।
export function useBackdropRenderer(isChatView: boolean) {
  const liveTheme = useThemeStore((s) => s.liveTheme);
  const resolvedScheme = useThemeStore((s) => s.resolvedScheme);
  const motionSpeed = useThemeStore((s) => s.motionSpeed);
  const scrimIntensity = useThemeStore((s) => s.scrimIntensity);
  const themeOptions = useThemeStore((s) => s.themeOptions);

  const motionEnabled = useThemeStore(selectThemeMotionEnabled);
  const motion = useBackdropMotion(
    liveTheme,
    motionEnabled,
    !isChatView && scrimIntensity === 'focus'
  );
  const isDark = resolvedScheme === 'dark';
  const backdropConfig = getThemeBackdropConfig(liveTheme);
  const schemeKey: 'dark' | 'light' = isDark ? 'dark' : 'light';
  const speedMul =
    (MOTION_SPEED_MULTIPLIER[motionSpeed] || 1) * backdropConfig.animationSpeed.canvasSpeed;

  const [imgFailed, setImgFailed] = useState(false);

  const rawNoiseId = useId();
  const noiseFilterId = `backdrop-noise-${rawNoiseId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const { photoSrc, isNocturnalPhoto } = getBackdropAsset(liveTheme);

  useEffect(() => {
    setImgFailed(false);
  }, [liveTheme]);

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

  return {
    ...motion,
    liveTheme,
    motionSpeed,
    scrimIntensity,
    themeOptions,
    isDark,
    backdropConfig,
    schemeKey,
    speedMul,
    imgFailed,
    setImgFailed,
    noiseFilterId,
    photoSrc,
    isAlpineMoonlit,
    photoFilter,
    mistDensityMul,
  };
}

export type BackdropLayerProps = ReturnType<typeof useBackdropRenderer> & {
  isEmpty: boolean;
  isChatView: boolean;
};
