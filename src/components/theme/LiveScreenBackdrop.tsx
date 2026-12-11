import React from 'react';
import { useBackdropRenderer } from './backdrop/useBackdropRenderer';
import { PhotoBackdrop } from './backdrop/PhotoBackdrop';
import { ProceduralBackdrop } from './backdrop/ProceduralBackdrop';
import { BackdropOverlays } from './backdrop/BackdropOverlays';

interface LiveScreenBackdropProps {
  isEmpty?: boolean;
  isChatView?: boolean;
}

export const LiveScreenBackdrop: React.FC<LiveScreenBackdropProps> = ({
  isEmpty = true,
  isChatView = true,
}) => {
  const renderer = useBackdropRenderer(isChatView);
  const { backdropRootRef, backdropConfig, liveTheme, motionSpeed, shouldAnimate, schemeKey } =
    renderer;
  const layers = { ...renderer, isEmpty, isChatView };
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
      <PhotoBackdrop {...layers} />
      <ProceduralBackdrop {...layers} />
      <BackdropOverlays {...layers} />
    </div>
  );
};
