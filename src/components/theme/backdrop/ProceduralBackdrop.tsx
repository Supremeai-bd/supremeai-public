import type { BackdropLayerProps } from './useBackdropRenderer';
import { AuroraCurtainCanvas } from './AuroraCurtainCanvas';
import { OceanWavesCanvas } from './OceanWavesCanvas';
import { GoldenDawnCanvas } from './GoldenDawnCanvas';
import { NebulaCanvas } from './NebulaCanvas';
import { MatrixRainCanvas } from './MatrixRainCanvas';
import { NeuralMeshCanvas } from './NeuralMeshCanvas';

export function ProceduralBackdrop({
  liveTheme,
  backdropConfig,
  schemeKey,
  isDark,
  shouldAnimate,
  speedMul,
  themeOptions,
  isEmpty,
  isChatView,
  mouseRef,
  keyPulse,
  wavePathRef,
}: BackdropLayerProps) {
  return (
    <>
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
    </>
  );
}
