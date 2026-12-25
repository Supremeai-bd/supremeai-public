/**
 * Client-side Code-to-Image (SVG -> High-Res PNG) sanitizer, template library,
 * and Canvas rasterizer. 100% free-tier, zero server GPU required.
 *
 * বাংলা মন্তব্য: XSS নিরাপদ করতে <script>, on* ইভেন্ট হ্যান্ডলার এবং javascript: লিংক
 * স্যানিটাইজ করে তারপর নিরাপদ SVG প্রিভিউ ও হাই-রেজ PNG এক্সপোর্ট করা হয়।
 */

export interface SvgTemplate {
  id: string;
  label: string;
  description: string;
  code: string;
}

export const SVG_STARTER_TEMPLATES: readonly SvgTemplate[] = [
  {
    id: 'cyber-badge',
    label: 'Brand Logo Badge',
    description: 'Modern gradient emblem',
    code: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 450" width="800" height="450">
  <defs>
    <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#0f172a"/>
      <stop offset="100%" stop-color="#1e1b4b"/>
    </linearGradient>
    <linearGradient id="accent" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#38bdf8"/>
      <stop offset="100%" stop-color="#a855f7"/>
    </linearGradient>
  </defs>
  <rect width="800" height="450" rx="28" fill="url(#bg)"/>
  <circle cx="400" cy="185" r="78" fill="none" stroke="url(#accent)" stroke-width="8"/>
  <polygon points="400,128 446,215 354,215" fill="url(#accent)" opacity="0.92"/>
  <text x="400" y="325" text-anchor="middle" fill="#f8fafc" font-family="system-ui, sans-serif" font-size="38" font-weight="700">SupremeAI Studio</text>
  <text x="400" y="365" text-anchor="middle" fill="#94a3b8" font-family="system-ui, sans-serif" font-size="18">Code-to-Image Vector Engine</text>
</svg>`,
  },
  {
    id: 'arch-diagram',
    label: 'Architecture Flow',
    description: 'Clean 3-node system diagram',
    code: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 450" width="800" height="450">
  <rect width="800" height="450" rx="24" fill="#0b1120"/>
  <text x="400" y="56" text-anchor="middle" fill="#e2e8f0" font-family="system-ui, sans-serif" font-size="24" font-weight="700">Edge-to-Core AI Pipeline</text>
  <rect x="60" y="160" width="180" height="120" rx="16" fill="#1e293b" stroke="#38bdf8" stroke-width="2.5"/>
  <text x="150" y="215" text-anchor="middle" fill="#38bdf8" font-family="system-ui, sans-serif" font-size="18" font-weight="700">Studio UI</text>
  <text x="150" y="242" text-anchor="middle" fill="#94a3b8" font-family="system-ui, sans-serif" font-size="13">React + Canvas</text>
  <line x1="240" y1="220" x2="310" y2="220" stroke="#64748b" stroke-width="3"/>
  <rect x="310" y="160" width="180" height="120" rx="16" fill="#1e293b" stroke="#a855f7" stroke-width="2.5"/>
  <text x="400" y="215" text-anchor="middle" fill="#c084fc" font-family="system-ui, sans-serif" font-size="18" font-weight="700">Edge Relay</text>
  <text x="400" y="242" text-anchor="middle" fill="#94a3b8" font-family="system-ui, sans-serif" font-size="13">Cloudflare Pages</text>
  <line x1="490" y1="220" x2="560" y2="220" stroke="#64748b" stroke-width="3"/>
  <rect x="560" y="160" width="180" height="120" rx="16" fill="#1e293b" stroke="#34d399" stroke-width="2.5"/>
  <text x="650" y="215" text-anchor="middle" fill="#34d399" font-family="system-ui, sans-serif" font-size="18" font-weight="700">Core Engine</text>
  <text x="650" y="242" text-anchor="middle" fill="#94a3b8" font-family="system-ui, sans-serif" font-size="13">LLM + Browser</text>
</svg>`,
  },
  {
    id: 'kpi-chart',
    label: 'KPI Bar Chart',
    description: 'Data visualization card',
    code: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 450" width="800" height="450">
  <rect width="800" height="450" rx="24" fill="#0f172a"/>
  <text x="60" y="64" fill="#f8fafc" font-family="system-ui, sans-serif" font-size="24" font-weight="700">Weekly CI Runtime Savings</text>
  <text x="60" y="92" fill="#94a3b8" font-family="system-ui, sans-serif" font-size="14">Billed minutes reduced by 50% with Hybrid Fast-Lane</text>
  <rect x="110" y="140" width="90" height="230" rx="10" fill="#475569"/>
  <text x="155" y="398" text-anchor="middle" fill="#cbd5e1" font-family="system-ui, sans-serif" font-size="14">Before</text>
  <rect x="270" y="230" width="90" height="140" rx="10" fill="#38bdf8"/>
  <text x="315" y="398" text-anchor="middle" fill="#cbd5e1" font-family="system-ui, sans-serif" font-size="14">Phase 1</text>
  <rect x="430" y="265" width="90" height="105" rx="10" fill="#34d399"/>
  <text x="475" y="398" text-anchor="middle" fill="#cbd5e1" font-family="system-ui, sans-serif" font-size="14">Hybrid</text>
</svg>`,
  },
];

/**
 * Sanitizes SVG markup using the browser/jsdom XML DOMParser (zero regex HTML filtering):
 * removes <script>/<foreignObject> nodes, inline on* event attributes, and javascript: URIs.
 */
export function sanitizeSvgCode(raw: string): string {
  const trimmed = raw.trim();
  const start = trimmed.toLowerCase().indexOf('<svg');
  const end = trimmed.toLowerCase().lastIndexOf('</svg>');
  const candidate = start !== -1 && end > start ? trimmed.slice(start, end + 6) : trimmed;

  if (typeof DOMParser !== 'undefined' && typeof XMLSerializer !== 'undefined') {
    const doc = new DOMParser().parseFromString(candidate, 'image/svg+xml');
    const root = doc.documentElement;
    if (root && root.nodeName.toLowerCase() === 'svg') {
      for (const bad of Array.from(root.querySelectorAll('script, foreignObject'))) {
        bad.remove();
      }
      const all = [root, ...Array.from(root.querySelectorAll('*'))];
      for (const el of all) {
        for (const attr of Array.from(el.attributes)) {
          const name = attr.name.toLowerCase();
          const val = attr.value.trim().toLowerCase();
          if (name.startsWith('on') || val.startsWith('javascript:')) {
            el.removeAttribute(attr.name);
          }
        }
      }
      return new XMLSerializer().serializeToString(root);
    }
  }
  return candidate;
}

/** Generates a clean local SVG card when no LLM endpoint is reachable. */
export function generateLocalPromptSvg(prompt: string): string {
  const title = (prompt.trim() || 'SupremeAI Visual').replace(/[<>&"]/g, '').slice(0, 44);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 450" width="800" height="450">
  <defs>
    <linearGradient id="g1" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#0f172a"/>
      <stop offset="50%" stop-color="#1e1b4b"/>
      <stop offset="100%" stop-color="#0c4a6e"/>
    </linearGradient>
  </defs>
  <rect width="800" height="450" rx="24" fill="url(#g1)"/>
  <circle cx="660" cy="110" r="120" fill="#38bdf8" opacity="0.12"/>
  <circle cx="150" cy="360" r="140" fill="#a855f7" opacity="0.14"/>
  <text x="400" y="218" text-anchor="middle" fill="#f8fafc" font-family="system-ui, sans-serif" font-size="34" font-weight="700">${title}</text>
  <text x="400" y="262" text-anchor="middle" fill="#94a3b8" font-family="system-ui, sans-serif" font-size="16">Generated via SupremeAI Code-to-Image Studio</text>
</svg>`;
}

/** Rasterizes sanitized SVG markup into a downloadable PNG Blob via HTML5 Canvas. */
export async function exportSvgToPngBlob(svgMarkup: string, scale = 2): Promise<Blob> {
  const safeSvg = sanitizeSvgCode(svgMarkup);
  const svgBlob = new Blob([safeSvg], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(svgBlob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Invalid SVG markup — unable to rasterize.'));
      el.src = url;
    });
    const width = Math.max(320, img.naturalWidth || 800) * scale;
    const height = Math.max(180, img.naturalHeight || 450) * scale;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable.');
    ctx.drawImage(img, 0, 0, width, height);
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error('PNG export failed.'))),
        'image/png'
      );
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}
