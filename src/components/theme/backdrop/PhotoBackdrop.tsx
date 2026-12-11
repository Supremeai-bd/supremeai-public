import type { BackdropLayerProps } from './useBackdropRenderer';
import { STAR_POSITIONS } from './scenes';
import {
  isPhotoPackTheme,
  PhotoPackEffectsCanvas,
  photoPackEffectFor,
} from '../PhotoPackEffectsCanvas';
import { PhotoAtmosphereCanvas } from './PhotoAtmosphereCanvas';
import { FjordWaterRippleCanvas } from './FjordWaterRippleCanvas';
import { AtmosphericMistCanvas } from './AtmosphericMistCanvas';

export function PhotoBackdrop({
  photoSrc,
  imgFailed,
  setImgFailed,
  backdropConfig,
  schemeKey,
  liveTheme,
  shouldAnimate,
  photoFilter,
  isAlpineMoonlit,
  isDark,
  speedMul,
  themeOptions,
  mistDensityMul,
}: BackdropLayerProps) {
  return (
    <>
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

          {isAlpineMoonlit && (
            <div
              className="absolute inset-0 transition-opacity duration-700"
              style={{
                background:
                  'radial-gradient(circle at 75% 18%, rgba(56, 189, 248, 0.16), transparent 50%), linear-gradient(180deg, rgba(15, 23, 42, 0.28) 0%, rgba(15, 23, 42, 0.10) 60%, rgba(15, 23, 42, 0.34) 100%)',
              }}
            />
          )}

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

          <AtmosphericMistCanvas
            themeId={liveTheme}
            isDark={isDark}
            animate={shouldAnimate}
            speedMul={speedMul}
            densityMul={mistDensityMul}
            puffCount={backdropConfig.particleDensity.secondaryCount}
          />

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
    </>
  );
}
