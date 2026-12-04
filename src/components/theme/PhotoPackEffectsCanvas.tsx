import React, { useEffect, useRef } from 'react';
import type { LiveThemeId, ThemeSpecificOptions } from '../../data/themePresets';
import type { PhotoPackThemeId } from '../../data/themePresetsPhotoPack';

/**
 * Photo Pack লাইভ ইফেক্ট — Celestial Lake, Golden Sahara, Agent Orbit, Neural Core।
 *
 * বাংলা মন্তব্য: ছবির নির্দিষ্ট জায়গায় (চাঁদ, সূর্য, হলো-প্ল্যাটফর্ম, মস্তিষ্ক) ইফেক্ট বসাতে হলে
 * ছবির (u, v) স্থানাঙ্ককে স্ক্রিন পিক্সেলে নিতে হয় — ব্যাকড্রপের <img> `object-cover` এবং
 * `inset-[-3%]` কন্টেইনারে থাকে, `coverMapper` ঠিক সেই জ্যামিতি অনুকরণ করে। গ্লো আঁকা হয়
 * আগে থেকে বানানো sprite দিয়ে (প্রতি কণায় নতুন radial gradient নয়) যাতে মোবাইলেও মসৃণ থাকে।
 */

const PHOTO_PACK_IDS: ReadonlySet<LiveThemeId> = new Set<LiveThemeId>([
  'celestial-lake',
  'sahara-sun',
  'agent-orbit',
  'neural-core',
]);

export const isPhotoPackTheme = (id: LiveThemeId): id is PhotoPackThemeId => PHOTO_PACK_IDS.has(id);

/** সব Photo Pack ছবি 1376×768-এ রপ্তানি করা। */
const IMG_W = 1376;
const IMG_H = 768;

type Point = readonly [number, number];

interface SpriteBank {
  star: HTMLCanvasElement;
  moon: HTMLCanvasElement;
  sun: HTMLCanvasElement;
  sand: HTMLCanvasElement;
  cyan: HTMLCanvasElement;
  violet: HTMLCanvasElement;
  ember: HTMLCanvasElement;
}

interface Frame {
  ctx: CanvasRenderingContext2D;
  W: number;
  H: number;
  t: number;
  dt: number;
  animate: boolean;
  isDark: boolean;
  glow: number;
  /** ছবির (u, v) ∈ [0, 1] → স্ক্রিন পিক্সেল। */
  map: (u: number, v: number) => Point;
  /** স্ক্রিনে আঁকা ছবির পূর্ণ প্রস্থ/উচ্চতা (পিক্সেল)। */
  dw: number;
  dh: number;
}

type SceneDraw = (f: Frame) => void;
type SceneFactory = (count: number, effect: string, sprites: SpriteBank) => SceneDraw;

const coverMapper = (W: number, H: number) => {
  const cw = W * 1.06;
  const ch = H * 1.06;
  const s = Math.max(cw / IMG_W, ch / IMG_H);
  const dw = IMG_W * s;
  const dh = IMG_H * s;
  const ox = -W * 0.03 + (cw - dw) / 2;
  const oy = -H * 0.03 + (ch - dh) / 2;
  return { map: (u: number, v: number): Point => [ox + u * dw, oy + v * dh], dw, dh };
};

/** Deterministic pseudo-random [0, 1) — প্রতি রেন্ডারে একই বিন্যাস। */
const hash = (i: number, salt: number) => {
  const x = Math.sin(i * 127.1 + salt * 311.7) * 43758.5453;
  return x - Math.floor(x);
};

const wave = (t: number, rate: number, phase: number) => 0.5 + 0.5 * Math.sin(t * rate + phase);

const makeSprite = (rgb: string, core = 0.28): HTMLCanvasElement => {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const g = c.getContext('2d');
  if (g) {
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, `rgba(${rgb}, 1)`);
    grad.addColorStop(core, `rgba(${rgb}, 0.5)`);
    grad.addColorStop(1, `rgba(${rgb}, 0)`);
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
  }
  return c;
};

const glowAt = (
  ctx: CanvasRenderingContext2D,
  sprite: HTMLCanvasElement,
  [x, y]: Point,
  radius: number,
  alpha: number
) => {
  if (alpha <= 0.004 || radius <= 0) return;
  ctx.globalAlpha = Math.min(1, alpha);
  ctx.drawImage(sprite, x - radius, y - radius, radius * 2, radius * 2);
};

const lerpPoint = (a: Point, b: Point, k: number): Point => [
  a[0] + (b[0] - a[0]) * k,
  a[1] + (b[1] - a[1]) * k,
];

// ─── Celestial Lake: মিটমিটে তারা, উল্কা, চাঁদের বলয় ও পানিতে চাঁদের আলোর পথ ───────────
const MOON: Point = [0.821, 0.1875];
const MOON_REFLECTION_U = 0.864;

const celestialLakeScene: SceneFactory = (count, effect, sprites) => {
  const starTotal = effect === 'twinkle' ? Math.round(count * 1.6) : count;
  const stars = Array.from({ length: starTotal }, (_, i) => ({
    u: hash(i, 1),
    v: 0.02 + hash(i, 2) * 0.5,
    size: 0.6 + hash(i, 3) * 1.3,
    rate: 1.1 + hash(i, 4) * 2.8,
    phase: hash(i, 5) * Math.PI * 2,
    bright: i % 8 === 0,
  }));
  const meteors: { x: number; y: number; vx: number; vy: number; life: number; max: number }[] = [];
  let nextMeteor = 0.8;

  return (f) => {
    const { ctx, map, dw, t } = f;
    const horizonY = map(0, 0.555)[1];
    const moonPx = map(MOON[0], MOON[1]);

    ctx.fillStyle = '#e0e7ff';
    for (const s of stars) {
      const p = map(s.u, s.v);
      if (p[1] > horizonY - 4) continue;
      if (Math.hypot(p[0] - moonPx[0], p[1] - moonPx[1]) < dw * 0.06) continue;
      const tw = (0.25 + 0.75 * wave(t, s.rate, s.phase)) * f.glow;
      if (s.bright) glowAt(ctx, sprites.star, p, 5 + s.size * 3, tw * 0.7);
      ctx.globalAlpha = Math.min(1, tw);
      ctx.fillRect(p[0] - s.size / 2, p[1] - s.size / 2, s.size, s.size);
    }

    const haloOn = effect === 'moon-halo';
    const pulse = 0.88 + 0.12 * Math.sin(t * 0.7);
    glowAt(
      ctx,
      sprites.moon,
      moonPx,
      dw * (haloOn ? 0.17 : 0.1) * pulse,
      (haloOn ? 0.5 : 0.28) * f.glow
    );

    if (haloOn) {
      // পানিতে চাঁদের ঝিকিমিকি আলোর পথ
      const top = map(MOON_REFLECTION_U, 0.6);
      const bottom = map(MOON_REFLECTION_U, 0.96)[1];
      ctx.fillStyle = '#fde68a';
      for (let i = 0; i < 24; i++) {
        const k = i / 24;
        const width = (8 + k * 52) * (0.55 + 0.45 * wave(t, 2.1, i * 1.7));
        const x = top[0] + Math.sin(t * 1.3 + i * 2.1) * (4 + k * 12);
        const y = top[1] + (bottom - top[1]) * k;
        ctx.globalAlpha = (0.08 + 0.2 * wave(t, 2.6, i)) * f.glow;
        ctx.fillRect(x - width / 2, y, width, 1.2 + k * 1.8);
      }
    }

    if (effect !== 'meteor-shower' || !f.animate) return;
    if (t >= nextMeteor && meteors.length < 3) {
      const start = map(0.06 + Math.random() * 0.55, 0.02 + Math.random() * 0.16);
      const speed = dw * (0.4 + Math.random() * 0.25);
      const angle = 0.38 + Math.random() * 0.32;
      meteors.push({
        x: start[0],
        y: start[1],
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        life: 0,
        max: 0.65 + Math.random() * 0.5,
      });
      nextMeteor = t + 0.9 + Math.random() * 2.6;
    }
    ctx.lineCap = 'round';
    for (let i = meteors.length - 1; i >= 0; i--) {
      const m = meteors[i];
      m.life += f.dt;
      m.x += m.vx * f.dt;
      m.y += m.vy * f.dt;
      const fade = 1 - m.life / m.max;
      if (fade <= 0 || m.y > horizonY) {
        meteors.splice(i, 1);
        continue;
      }
      const tail: Point = [m.x - m.vx * 0.14, m.y - m.vy * 0.14];
      const grad = ctx.createLinearGradient(tail[0], tail[1], m.x, m.y);
      grad.addColorStop(0, 'rgba(199, 210, 254, 0)');
      grad.addColorStop(1, 'rgba(238, 242, 255, 0.95)');
      ctx.globalAlpha = fade;
      ctx.strokeStyle = grad;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(tail[0], tail[1]);
      ctx.lineTo(m.x, m.y);
      ctx.stroke();
      glowAt(ctx, sprites.star, [m.x, m.y], 7, fade * 0.9);
    }
  };
};

// ─── Golden Sahara: উড়ন্ত বালি, বালুঝড়, তাপের ঝিলমিল ও সূর্যের স্পন্দন ───────────────────
const SUN: Point = [0.4985, 0.341];
const DUNE_CRESTS: readonly Point[] = [
  [0.42, 0.56],
  [0.66, 0.6],
  [0.3, 0.67],
  [0.76, 0.71],
  [0.55, 0.79],
];

const saharaScene: SceneFactory = (count, effect, sprites) => {
  const storm = effect === 'sandstorm';
  const shimmer = effect === 'heat-shimmer';
  const total = storm ? count * 2 : shimmer ? Math.round(count * 0.35) : count;
  const grains = Array.from({ length: total }, (_, i) => ({
    x: hash(i, 1),
    v: (storm ? 0.24 : 0.5) + hash(i, 2) * (storm ? 0.76 : 0.5),
    len: 4 + hash(i, 3) * 14,
    speed: 0.05 + hash(i, 4) * 0.11,
    phase: hash(i, 5) * Math.PI * 2,
    alpha: 0.25 + hash(i, 6) * 0.45,
  }));

  return (f) => {
    const { ctx, map, dw, W, H, t } = f;
    const pulse = 0.9 + 0.1 * Math.sin(t * 0.5);
    glowAt(
      ctx,
      sprites.sun,
      map(SUN[0], SUN[1]),
      dw * (shimmer ? 0.24 : 0.17) * pulse,
      (f.isDark ? 0.42 : 0.3) * f.glow
    );

    if (shimmer) {
      // দিগন্তের ওপর তাপে কাঁপা বাতাস
      ctx.strokeStyle = f.isDark ? '#fcd34d' : '#fffbeb';
      ctx.lineWidth = 1;
      for (let i = 0; i < 16; i++) {
        const y = map(0, 0.395 + i * 0.009)[1];
        ctx.globalAlpha = (0.04 + 0.07 * wave(t, 1.4, i * 0.9)) * f.glow;
        ctx.beginPath();
        for (let x = 0; x <= W; x += 24) {
          const dy = Math.sin(x * 0.03 + t * 3.2 + i) * 1.6;
          if (x === 0) ctx.moveTo(x, y + dy);
          else ctx.lineTo(x, y + dy);
        }
        ctx.stroke();
      }
    }

    if (storm) {
      const sweep = (t * 0.06) % 1;
      const haze = ctx.createLinearGradient(-W + sweep * 2 * W, 0, sweep * 2 * W, H);
      const hazeRgb = f.isDark ? '180, 110, 50' : '230, 170, 100';
      haze.addColorStop(0, `rgba(${hazeRgb}, 0)`);
      haze.addColorStop(0.5, `rgba(${hazeRgb}, ${(0.12 + 0.05 * Math.sin(t * 0.4)).toFixed(3)})`);
      haze.addColorStop(1, `rgba(${hazeRgb}, 0)`);
      ctx.globalAlpha = 1;
      ctx.fillStyle = haze;
      ctx.fillRect(0, 0, W, H);
    }

    if (!storm && !shimmer) {
      // ঢিবির চূড়া থেকে বাতাসে ওড়া বালির ফিতা
      for (let i = 0; i < DUNE_CRESTS.length; i++) {
        const [cx, cy] = map(DUNE_CRESTS[i][0], DUNE_CRESTS[i][1]);
        const drift = ((t * 0.08 + i * 0.37) % 1) * dw * 0.12;
        ctx.save();
        ctx.translate(cx + drift, cy - 4);
        ctx.scale(4.2, 0.45);
        glowAt(ctx, sprites.sand, [0, 0], dw * 0.018, 0.18 * wave(t, 0.9, i * 1.9) * f.glow);
        ctx.restore();
      }
    }

    ctx.strokeStyle = f.isDark ? '#fdba74' : '#fff1d6';
    ctx.lineCap = 'round';
    ctx.lineWidth = storm ? 1.4 : 1;
    const windMul = storm ? 2.6 : shimmer ? 0.35 : 1;
    for (const g of grains) {
      if (f.animate) {
        g.x += g.speed * f.dt * windMul;
        if (shimmer) g.v -= g.speed * f.dt * 0.12;
        if (g.x > 1.04) g.x = -0.04;
        if (g.v < 0.36) g.v = 0.95;
      }
      const x = g.x * W;
      const y = map(0, g.v)[1] + Math.sin(t * 1.7 + g.phase) * (storm ? 6 : 3);
      const len = shimmer ? 1.5 : g.len * (storm ? 1.6 : 1);
      ctx.globalAlpha = g.alpha * f.glow;
      ctx.beginPath();
      ctx.moveTo(x - len, y + len * 0.12);
      ctx.lineTo(x, y);
      ctx.stroke();
    }
  };
};

// ─── Agent Orbit: হাব ⇄ এজেন্টের মধ্যে ডেটা প্যাকেট, হলো রিং, নেটওয়ার্ক বোকেহ ─────────────
const ORBIT_HUB: Point = [0.48, 0.655];
const ORBIT_NODES: readonly Point[] = [
  [0.218, 0.82],
  [0.305, 0.555],
  [0.727, 0.555],
  [0.785, 0.82],
];

const agentOrbitScene: SceneFactory = (count, effect, sprites) => {
  const dots = Array.from({ length: Math.round(count * 0.6) }, (_, i) => ({
    u: hash(i, 1),
    v: hash(i, 2) * 0.5,
    rate: 0.8 + hash(i, 3) * 2,
    phase: hash(i, 4) * Math.PI * 2,
    violet: i % 3 === 0,
  }));
  const packets = ORBIT_NODES.flatMap((_, node) =>
    [0, 1].map((k) => ({
      node,
      progress: hash(node * 2 + k, 7),
      speed: 0.32 + hash(node * 2 + k, 8) * 0.3,
      outbound: k === 0,
    }))
  );
  const bokeh = Array.from({ length: Math.round(count * 0.7) }, (_, i) => ({
    x: hash(i, 11),
    y: hash(i, 12),
    size: 8 + hash(i, 13) * 22,
    speed: 0.01 + hash(i, 14) * 0.025,
    phase: hash(i, 15) * Math.PI * 2,
    violet: i % 2 === 0,
  }));
  const rings: number[] = [];
  let nextRing = 0;

  return (f) => {
    const { ctx, map, dw, dh, W, H, t } = f;
    const hub = map(ORBIT_HUB[0], ORBIT_HUB[1]);

    for (const d of dots) {
      const alpha = (0.15 + 0.6 * wave(t, d.rate, d.phase)) * f.glow;
      glowAt(ctx, d.violet ? sprites.violet : sprites.cyan, map(d.u, d.v), 3.5, alpha);
    }
    glowAt(ctx, sprites.cyan, hub, dw * 0.07 * (0.9 + 0.1 * Math.sin(t * 1.3)), 0.32 * f.glow);
    ORBIT_NODES.forEach(([u, v], n) => {
      glowAt(ctx, sprites.cyan, map(u, v), dw * 0.035, 0.3 * wave(t, 1.6, n * 1.3) * f.glow);
    });

    if (effect === 'data-packets') {
      for (const pk of packets) {
        if (f.animate) pk.progress = (pk.progress + pk.speed * f.dt) % 1;
        const node = map(ORBIT_NODES[pk.node][0], ORBIT_NODES[pk.node][1]);
        const from = pk.outbound ? hub : node;
        const to = pk.outbound ? node : hub;
        const sprite = pk.outbound ? sprites.cyan : sprites.violet;
        for (let k = 0; k < 5; k++) {
          const trail = pk.progress - k * 0.025;
          if (trail < 0) break;
          glowAt(ctx, sprite, lerpPoint(from, to, trail), 7 - k, (0.95 - k * 0.18) * f.glow);
        }
      }
      // বড় কক্ষপথ-বৃত্তে ঘুরন্ত প্যাকেট
      const [cx, cy] = map(0.5, 0.69);
      for (let i = 0; i < 6; i++) {
        const angle = t * 0.32 + (i * Math.PI) / 3;
        const p: Point = [cx + Math.cos(angle) * dw * 0.3, cy + Math.sin(angle) * dh * 0.15];
        glowAt(ctx, i % 2 ? sprites.violet : sprites.cyan, p, 6, 0.75 * f.glow);
      }
    } else if (effect === 'holo-rings') {
      if (f.animate && t >= nextRing) {
        rings.push(t);
        nextRing = t + 1.1;
      }
      const ages = f.animate ? rings.map((born) => (t - born) / 2.6) : [0.2, 0.5, 0.8];
      while (rings.length && (t - rings[0]) / 2.6 > 1) rings.shift();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = '#67e8f9';
      for (const age of ages) {
        if (age < 0 || age > 1) continue;
        const rx = dw * (0.04 + 0.3 * age);
        ctx.globalAlpha = (1 - age) * 0.55 * f.glow;
        ctx.beginPath();
        ctx.ellipse(hub[0], hub[1], rx, rx * 0.3, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.strokeStyle = '#c4b5fd';
      ORBIT_NODES.forEach(([u, v], n) => {
        const phase = (t * 0.6 + n * 0.25) % 1;
        const p = map(u, v);
        const rx = dw * (0.015 + 0.045 * phase);
        ctx.globalAlpha = (1 - phase) * 0.5 * f.glow;
        ctx.beginPath();
        ctx.ellipse(p[0], p[1], rx, rx * 0.32, 0, 0, Math.PI * 2);
        ctx.stroke();
      });
    } else {
      for (const b of bokeh) {
        if (f.animate) {
          b.y -= b.speed * f.dt;
          if (b.y < -0.05) b.y = 1.05;
        }
        const p: Point = [b.x * W + Math.sin(t * 0.4 + b.phase) * 18, b.y * H];
        glowAt(
          ctx,
          b.violet ? sprites.violet : sprites.cyan,
          p,
          b.size,
          (0.1 + 0.18 * wave(t, 0.8, b.phase)) * f.glow
        );
      }
    }
  };
};

// ─── Neural Core: সিন্যাপস স্পার্ক, পেডেস্টাল থেকে ডেটা স্রোত, স্ক্যান পালস ────────────────
const BRAIN = { u: 0.501, v: 0.273, ru: 0.118, rv: 0.15 };
const PEDESTAL: Point = [0.5, 0.655];

const neuralCoreScene: SceneFactory = (count, effect, sprites) => {
  const nodes = Array.from({ length: 30 }, (_, i) => {
    const r = Math.sqrt(hash(i, 21)) * 0.92;
    const a = hash(i, 22) * Math.PI * 2;
    return [BRAIN.u + Math.cos(a) * r * BRAIN.ru, BRAIN.v + Math.sin(a) * r * BRAIN.rv] as Point;
  });
  const neighbours = nodes.map((a, i) =>
    nodes
      .map((b, j) => ({ j, d: Math.hypot(a[0] - b[0], (a[1] - b[1]) * 0.56) }))
      .filter((x) => x.j !== i)
      .sort((x, y) => x.d - y.d)
      .slice(0, 3)
      .map((x) => x.j)
  );
  const sparks: { a: number; b: number; born: number }[] = [];
  let nextSpark = 0;
  const motes = Array.from({ length: count }, (_, i) => ({
    x: hash(i, 31),
    y: hash(i, 32),
    speed: 0.006 + hash(i, 33) * 0.02,
    phase: hash(i, 34) * Math.PI * 2,
    ember: i % 4 === 0,
  }));
  const stream = Array.from({ length: Math.round(count * 0.7) }, (_, i) => ({
    k: hash(i, 41),
    off: hash(i, 42) * 2 - 1,
    speed: 0.25 + hash(i, 43) * 0.3,
    phase: hash(i, 44) * Math.PI * 2,
  }));

  return (f) => {
    const { ctx, map, dw, dh, W, H, t } = f;
    const brain = map(BRAIN.u, BRAIN.v);
    const rx = BRAIN.ru * dw;
    const ry = BRAIN.rv * dh;

    for (const m of motes) {
      if (f.animate) {
        m.y -= m.speed * f.dt;
        if (m.y < -0.03) m.y = 1.03;
      }
      const p: Point = [m.x * W + Math.sin(t * 0.5 + m.phase) * 10, m.y * H];
      glowAt(
        ctx,
        m.ember ? sprites.ember : sprites.cyan,
        p,
        3,
        (0.2 + 0.5 * wave(t, 1.5, m.phase)) * f.glow
      );
    }
    glowAt(ctx, sprites.cyan, brain, rx * 1.5 * (0.92 + 0.08 * Math.sin(t * 1.1)), 0.26 * f.glow);

    if (effect === 'synapse-fire') {
      if (f.animate && t >= nextSpark && sparks.length < 12) {
        const a = Math.floor(Math.random() * nodes.length);
        const b = neighbours[a][Math.floor(Math.random() * 3)];
        sparks.push({ a, b, born: t });
        nextSpark = t + 0.08 + Math.random() * 0.1;
      }
      const live = f.animate
        ? sparks
        : nodes.slice(0, 8).map((_, i) => ({ a: i, b: neighbours[i][0], born: t - 0.3 }));
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#cffafe';
      for (let i = live.length - 1; i >= 0; i--) {
        const s = live[i];
        const age = (t - s.born) / 0.38;
        if (age > 1.8) {
          if (f.animate) sparks.splice(i, 1);
          continue;
        }
        const from = map(nodes[s.a][0], nodes[s.a][1]);
        const to = map(nodes[s.b][0], nodes[s.b][1]);
        const head = lerpPoint(from, to, Math.min(1, age));
        ctx.globalAlpha = Math.max(0, 1 - age * 0.6) * 0.9 * f.glow;
        ctx.beginPath();
        ctx.moveTo(from[0], from[1]);
        ctx.lineTo(head[0], head[1]);
        ctx.stroke();
        glowAt(ctx, sprites.cyan, head, 6, (age < 1 ? 1 : 1.8 - age) * f.glow);
        if (age >= 1) glowAt(ctx, sprites.star, to, 10 * (age - 0.6), (1.8 - age) * 0.8 * f.glow);
      }
    } else if (effect === 'data-stream') {
      const base = map(PEDESTAL[0], PEDESTAL[1]);
      const top = map(BRAIN.u, BRAIN.v + BRAIN.rv * 0.9);
      const beam = ctx.createLinearGradient(0, base[1], 0, top[1]);
      beam.addColorStop(0, 'rgba(34, 211, 238, 0.22)');
      beam.addColorStop(1, 'rgba(34, 211, 238, 0)');
      ctx.globalAlpha = (0.7 + 0.3 * Math.sin(t * 1.6)) * f.glow;
      ctx.fillStyle = beam;
      ctx.fillRect(base[0] - dw * 0.03, top[1], dw * 0.06, base[1] - top[1]);
      for (const p of stream) {
        if (f.animate) p.k = (p.k + p.speed * f.dt) % 1;
        const spread = (1 - p.k) * dw * 0.05 * p.off;
        const pos: Point = [
          base[0] + spread + Math.sin(p.k * 9 + p.phase) * 5,
          base[1] + (top[1] - base[1]) * p.k,
        ];
        glowAt(
          ctx,
          p.off > 0.6 ? sprites.ember : sprites.cyan,
          pos,
          4,
          Math.sin(p.k * Math.PI) * f.glow
        );
      }
    } else {
      const sweep = (t * 0.32) % 1;
      const y = brain[1] - ry + sweep * ry * 2;
      ctx.save();
      ctx.beginPath();
      ctx.ellipse(brain[0], brain[1], rx, ry, 0, 0, Math.PI * 2);
      ctx.clip();
      const band = ctx.createLinearGradient(0, y - 28, 0, y + 4);
      band.addColorStop(0, 'rgba(103, 232, 249, 0)');
      band.addColorStop(1, 'rgba(165, 243, 252, 0.45)');
      ctx.globalAlpha = f.glow;
      ctx.fillStyle = band;
      ctx.fillRect(brain[0] - rx, y - 28, rx * 2, 32);
      ctx.restore();
      ctx.globalAlpha = 0.6 * f.glow;
      ctx.strokeStyle = '#cffafe';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(brain[0] - rx * 1.25, y);
      ctx.lineTo(brain[0] + rx * 1.25, y);
      ctx.stroke();
      const ring = (t * 0.42) % 1;
      const base = map(PEDESTAL[0], PEDESTAL[1]);
      ctx.globalAlpha = (1 - ring) * 0.5 * f.glow;
      ctx.beginPath();
      ctx.ellipse(
        base[0],
        base[1],
        dw * (0.05 + 0.12 * ring),
        dw * (0.05 + 0.12 * ring) * 0.22,
        0,
        0,
        Math.PI * 2
      );
      ctx.stroke();
    }
  };
};

const SCENES: Record<PhotoPackThemeId, SceneFactory> = {
  'celestial-lake': celestialLakeScene,
  'sahara-sun': saharaScene,
  'agent-orbit': agentOrbitScene,
  'neural-core': neuralCoreScene,
};

/** থিম অনুযায়ী বাছাই করা ইফেক্ট (অপশন না থাকলে ডিফল্ট)। */
export const photoPackEffectFor = (
  themeId: PhotoPackThemeId,
  options: ThemeSpecificOptions
): string => {
  switch (themeId) {
    case 'celestial-lake':
      return options.celestialSky || 'meteor-shower';
    case 'sahara-sun':
      return options.saharaWind || 'drifting-sand';
    case 'agent-orbit':
      return options.orbitPulse || 'data-packets';
    default:
      return options.neuralCoreEffect || 'synapse-fire';
  }
};

export const PhotoPackEffectsCanvas: React.FC<{
  themeId: PhotoPackThemeId;
  effect: string;
  isDark: boolean;
  animate: boolean;
  speedMul: number;
  particleCount: number;
  glowIntensity: number;
}> = ({ themeId, effect, isDark, animate, speedMul, particleCount, glowIntensity }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const speedMulRef = useRef(speedMul);
  speedMulRef.current = speedMul;

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    const sprites: SpriteBank = {
      star: makeSprite('224, 231, 255', 0.18),
      moon: makeSprite('253, 224, 160', 0.22),
      sun: makeSprite('255, 214, 140', 0.12),
      sand: makeSprite('253, 214, 150', 0.4),
      cyan: makeSprite('103, 232, 249'),
      violet: makeSprite('196, 181, 253'),
      ember: makeSprite('251, 146, 60'),
    };
    const draw = SCENES[themeId](Math.max(12, particleCount), effect, sprites);

    let W = 0;
    let H = 0;
    let geometry = coverMapper(1, 1);
    let simTime = animate ? 0 : 4;
    const render = (dt: number) => {
      ctx.globalAlpha = 1;
      ctx.clearRect(0, 0, W, H);
      draw({ ctx, W, H, t: simTime, dt, animate, isDark, glow: glowIntensity, ...geometry });
      ctx.globalAlpha = 1;
    };
    const resize = () => {
      // বাংলা: অনেক sprite আঁকা হয় — DPR 1.5-এ সীমিত রেখে রেটিনাতেও GPU চাপ কম।
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      W = window.innerWidth;
      H = window.innerHeight;
      canvas.width = Math.floor(W * dpr);
      canvas.height = Math.floor(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      geometry = coverMapper(W, H);
      if (!animate) render(0);
    };
    resize();
    window.addEventListener('resize', resize);
    if (!animate) return () => window.removeEventListener('resize', resize);

    // বাংলা: ফ্রেম-ঘড়ি একটা অবজেক্টে — ট্যাব ফিরলে বড় লাফ এড়াতে এক ধাপ সর্বোচ্চ ৫০ms।
    const clock = { last: performance.now(), handle: 0 };
    const frame = (stamp: number) => {
      const step = (Math.min(50, stamp - clock.last) / 1000) * speedMulRef.current;
      clock.last = stamp;
      simTime += step;
      render(step);
      clock.handle = window.requestAnimationFrame(frame);
    };
    clock.handle = window.requestAnimationFrame(frame);
    const stop = () => {
      window.cancelAnimationFrame(clock.handle);
      window.removeEventListener('resize', resize);
    };
    return stop;
  }, [themeId, effect, isDark, animate, particleCount, glowIntensity]);

  return (
    <canvas
      ref={canvasRef}
      data-testid="photo-pack-effects"
      data-effect={effect}
      className="absolute inset-0 w-full h-full pointer-events-none"
      // বাংলা: screen ব্লেন্ড — আলো কেবল ছবিকে উজ্জ্বল করে, কখনো ধূসর চাকতি বানায় না।
      style={{ mixBlendMode: 'screen' }}
    />
  );
};
