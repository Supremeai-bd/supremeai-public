import React, { useEffect, useRef } from 'react';

/**
 * Continuous horizontally flowing Ocean Waves + Moonlight/Sunlight water shimmer.
 */
export const OceanWavesCanvas: React.FC<{
  isDark: boolean;
  animate: boolean;
  speedMul: number;
  energy: 'calm' | 'rolling' | 'choppy';
  glintCount?: number;
  glowIntensity?: number;
}> = ({ isDark, animate, speedMul, energy, glintCount = 20, glowIntensity = 0.82 }) => {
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

    const ampMul = energy === 'choppy' ? 1.55 : energy === 'calm' ? 0.6 : 1.0;
    const freqMul = energy === 'choppy' ? 1.35 : energy === 'calm' ? 0.8 : 1.0;

    const layers = [
      {
        yFrac: 0.56,
        amp: 14 * ampMul,
        freq: 0.005 * freqMul,
        speed: 0.85,
        fillDark: 'rgba(14, 116, 144, 0.34)',
        fillLight: 'rgba(56, 189, 248, 0.34)',
        crestDark: 'rgba(103, 232, 249, 0.30)',
        crestLight: 'rgba(255, 255, 255, 0.65)',
      },
      {
        yFrac: 0.65,
        amp: 18 * ampMul,
        freq: 0.0062 * freqMul,
        speed: -1.15,
        fillDark: 'rgba(12, 74, 110, 0.54)',
        fillLight: 'rgba(125, 211, 252, 0.45)',
        crestDark: 'rgba(56, 189, 248, 0.35)',
        crestLight: 'rgba(255, 255, 255, 0.72)',
      },
      {
        yFrac: 0.75,
        amp: 22 * ampMul,
        freq: 0.0046 * freqMul,
        speed: 1.45,
        fillDark: 'rgba(15, 39, 68, 0.78)',
        fillLight: 'rgba(186, 230, 253, 0.62)',
        crestDark: 'rgba(34, 211, 238, 0.38)',
        crestLight: 'rgba(255, 255, 255, 0.80)',
      },
      {
        yFrac: 0.86,
        amp: 26 * ampMul,
        freq: 0.0038 * freqMul,
        speed: -1.75,
        fillDark: 'rgba(6, 17, 34, 0.92)',
        fillLight: 'rgba(224, 242, 254, 0.84)',
        crestDark: 'rgba(56, 189, 248, 0.28)',
        crestLight: 'rgba(255, 255, 255, 0.90)',
      },
    ];

    const draw = (t: number) => {
      ctx.clearRect(0, 0, W, H);

      // Horizon glowing sun/moon column reflection
      const glowX = W * 0.5 + Math.sin(t * 0.3) * (W * 0.04);
      const glowY = H * 0.38;
      const orbGrad = ctx.createRadialGradient(glowX, glowY, 0, glowX, glowY, W * 0.28);
      if (isDark) {
        orbGrad.addColorStop(0, 'rgba(103, 232, 249, 0.28)');
        orbGrad.addColorStop(0.5, 'rgba(14, 165, 233, 0.10)');
        orbGrad.addColorStop(1, 'rgba(14, 165, 233, 0)');
      } else {
        orbGrad.addColorStop(0, 'rgba(255, 255, 255, 0.85)');
        orbGrad.addColorStop(0.5, 'rgba(186, 230, 253, 0.35)');
        orbGrad.addColorStop(1, 'rgba(186, 230, 253, 0)');
      }
      ctx.fillStyle = orbGrad;
      ctx.fillRect(0, 0, W, H);

      // Draw each scrolling ocean wave layer
      const stepX = 16;
      for (let li = 0; li < layers.length; li++) {
        const L = layers[li];
        const baseY = H * L.yFrac;

        ctx.beginPath();
        ctx.moveTo(0, H);
        for (let x = 0; x <= W + stepX; x += stepX) {
          const y =
            baseY +
            Math.sin(x * L.freq + t * L.speed + li * 1.4) * L.amp +
            Math.cos(x * L.freq * 1.9 - t * L.speed * 0.7) * (L.amp * 0.4);
          ctx.lineTo(x, y);
        }
        ctx.lineTo(W, H);
        ctx.closePath();
        ctx.fillStyle = isDark ? L.fillDark : L.fillLight;
        ctx.fill();

        // Crisp shimmering crest line
        ctx.beginPath();
        for (let x = 0; x <= W + stepX; x += stepX) {
          const y =
            baseY +
            Math.sin(x * L.freq + t * L.speed + li * 1.4) * L.amp +
            Math.cos(x * L.freq * 1.9 - t * L.speed * 0.7) * (L.amp * 0.4);
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = isDark ? L.crestDark : L.crestLight;
        ctx.lineWidth = 1.6;
        ctx.stroke();
      }

      // Shimmering water caustic glints on the lower surface
      const activeGlints = Math.max(8, glintCount);
      for (let i = 0; i < activeGlints; i++) {
        const wy = H * (0.62 + ((i * 19) % 34) / 100);
        const wx = ((W * ((i * 73) % 100)) / 100 + Math.sin(t * 0.9 + i) * 36 + W) % W;
        const len = 28 + (i % 5) * 14;
        const pulse = 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(t * 2.2 + i * 1.3));
        ctx.fillStyle = isDark
          ? `rgba(125, 211, 252, ${(0.28 * pulse * glowIntensity).toFixed(2)})`
          : `rgba(255, 255, 255, ${(0.45 * pulse * glowIntensity).toFixed(2)})`;
        ctx.fillRect(wx, wy, len, 1.8);
      }
    };

    draw(0);
    if (!animate) return () => window.removeEventListener('resize', resize);

    let rafId = 0;
    let prev = performance.now();
    let simTime = 0;
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - prev) / 1000);
      prev = now;
      simTime += dt * speedMulRef.current;
      draw(simTime);
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.removeEventListener('resize', resize);
      window.cancelAnimationFrame(rafId);
    };
  }, [isDark, animate, energy, glintCount, glowIntensity]);

  return <canvas ref={canvasRef} className="absolute inset-0 w-full h-full pointer-events-none" />;
};
