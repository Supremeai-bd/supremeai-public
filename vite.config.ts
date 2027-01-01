import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { execSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { defineConfig, type PluginOption } from 'vite';
import { injectCspNonceIntoHtmlTags } from './src/utils/cspPreviewCompiler';

const require = createRequire(import.meta.url);

function resolveBuildCommitSha(): string {
  const fromEnv = (
    process.env.CF_PAGES_COMMIT_SHA ||
    process.env.GITHUB_SHA ||
    process.env.VITE_GIT_COMMIT_SHA ||
    ''
  ).trim();
  if (fromEnv) return fromEnv.slice(0, 12);
  try {
    return execSync('git rev-parse --short=12 HEAD', {
      cwd: import.meta.dirname,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .toString('utf8')
      .trim();
  } catch {
    return 'unknown';
  }
}

function injectNonceIntoHtmlDocument(html: string, nonce: string): string {
  const withMeta = html.includes('name="csp-nonce"')
    ? html
    : html.replace(
        '<meta charset="UTF-8" />',
        `<meta charset="UTF-8" />\n    <meta name="csp-nonce" content="${nonce}" />`
      );
  return injectCspNonceIntoHtmlTags(withMeta, nonce);
}

function createWebCspNoncePlugin(): PluginOption {
  const buildNonce = randomBytes(16).toString('base64');
  let resolvedOutDir = path.resolve(import.meta.dirname, 'dist');

  return {
    name: 'supremeai-web-csp-nonce',
    configResolved(config) {
      resolvedOutDir = path.resolve(config.root, config.build.outDir);
    },
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        return injectNonceIntoHtmlDocument(html, buildNonce);
      },
    },
    closeBundle() {
      const headersPath = path.join(resolvedOutDir, '_headers');
      // বাংলা মন্তব্য: TOCTOU রেস এড়াতে existsSync ছাড়া সরাসরি readFileSync ও ENOENT হ্যান্ডলিং।
      let rawHeaders: string;
      try {
        rawHeaders = readFileSync(headersPath, 'utf8');
      } catch (err) {
        if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return;
        throw err;
      }
      if (!rawHeaders.includes('__CSP_NONCE__')) return;
      writeFileSync(headersPath, rawHeaders.replaceAll('__CSP_NONCE__', buildNonce), 'utf8');
    },
  };
}

function createVersionProvenancePlugin(): PluginOption {
  return {
    name: 'supremeai-version-provenance',
    generateBundle() {
      // বাংলা মন্তব্য: version.json পড়তে ব্যর্থ হলে নীরব stale default (2.5.0) নয় —
      // build fail-fast, যাতে ভুল version stamp-এর artifact কখনো publish না হয়।
      let baseManifest: Record<string, unknown>;
      try {
        baseManifest = JSON.parse(
          readFileSync(path.resolve(import.meta.dirname, 'version.json'), 'utf8')
        ) as Record<string, unknown>;
      } catch (err) {
        throw new Error(
          `Failed to read version.json for build provenance: ${err instanceof Error ? err.message : String(err)}`,
          { cause: err }
        );
      }
      if (!baseManifest.version || typeof baseManifest.version !== 'string') {
        throw new Error(
          'version.json is missing a string "version" field — refusing to stamp a fallback version.'
        );
      }
      const enriched = {
        ...baseManifest,
        commit: resolveBuildCommitSha(),
        builtAt: new Date().toISOString(),
      };
      this.emitFile({
        type: 'asset',
        fileName: 'version.json',
        source: `${JSON.stringify(enriched, null, 2)}\n`,
      });
    },
  };
}

// বাংলা মন্তব্য: vite-plugin-pwa প্যাকেজটি node_modules-এ থাকলে লোড হবে, না থাকলে নিরাপদ noop প্লাগইন ব্যবহৃত হবে।
function loadVitePwaPlugin(): ((options: Record<string, unknown>) => PluginOption) | null {
  try {
    const mod = require('vite-plugin-pwa') as {
      VitePWA?: (options: Record<string, unknown>) => PluginOption;
    };
    return typeof mod?.VitePWA === 'function' ? mod.VitePWA : null;
  } catch {
    return null;
  }
}

export default defineConfig(({ command }) => {
  const isTauriBuild = Boolean(process.env.TAURI_ENV_PLATFORM);
  const VitePWA = !isTauriBuild ? loadVitePwaPlugin() : null;

  return {
    base: isTauriBuild ? './' : '/',
    define:
      command === 'build'
        ? {
            'console.log': 'console.debug',
          }
        : undefined,
    // Vite 8: `esbuild` config option is deprecated (auto-converted to `oxc`).
    // The old `esbuild.pure: ['console.log', 'console.debug']` minify-stage
    // dropping now lives in build.rolldownOptions.output.minify.compress.dropConsole.
    plugins: [
      react(),
      tailwindcss(),
      createVersionProvenancePlugin(),
      ...(!isTauriBuild ? [createWebCspNoncePlugin()] : []),
      ...(VitePWA
        ? [
            VitePWA({
              registerType: 'autoUpdate',
              includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
              // বাংলা মন্তব্য: manifest-এর একমাত্র উৎস public/manifest.json —
              // আগে এখানে আলাদা manifest object ছিল যেটি public ফাইলের সাথে drift করত
              // (lang/categories/orientation শুধু public-এই ছিল)। Plugin generation বন্ধ,
              // index.html সরাসরি /manifest.json link করে।
              manifest: false,
              workbox: {
                globPatterns: ['**/*.{js,css,html,ico,png,svg,jpg,woff,woff2}'],
                maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
                navigateFallbackDenylist: [/^\/api\//, /^\/v1\//, /^\/ws/, /^\/version\.json$/],
                runtimeCaching: [
                  {
                    urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
                    handler: 'CacheFirst',
                    options: {
                      cacheName: 'google-fonts-cache',
                      expiration: {
                        maxEntries: 10,
                        maxAgeSeconds: 60 * 60 * 24 * 365,
                      },
                      cacheableResponse: {
                        statuses: [0, 200],
                      },
                    },
                  },
                  {
                    urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
                    handler: 'CacheFirst',
                    options: {
                      cacheName: 'gstatic-fonts-cache',
                      expiration: {
                        maxEntries: 10,
                        maxAgeSeconds: 60 * 60 * 24 * 365,
                      },
                      cacheableResponse: {
                        statuses: [0, 200],
                      },
                    },
                  },
                ],
              },
              devOptions: {
                enabled: true,
                type: 'module',
              },
            }),
          ]
        : [
            {
              name: 'tauri-pwa-noop',
              resolveId(id: string) {
                if (id === 'virtual:pwa-register') return '\0virtual:pwa-register';
              },
              load(id: string) {
                if (id === '\0virtual:pwa-register')
                  return 'export function registerSW() { return () => {}; }';
              },
            },
          ]),
    ],
    clearScreen: false,
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    build: {
      outDir: 'dist',
      emptyOutDir: true,
      chunkSizeWarningLimit: 600,
      rolldownOptions: {
        output: {
          minify: {
            compress: {
              // Replaces deprecated esbuild.pure console stripping (warning-scan #6 item 7).
              dropConsole: true,
            },
          },
          manualChunks(id: string) {
            if (
              id.includes('node_modules/react/') ||
              id.includes('node_modules/react-dom/') ||
              id.includes('node_modules/scheduler/')
            ) {
              return 'vendor-react';
            }
            if (id.includes('node_modules/@google/genai')) return 'vendor-genai';
            if (id.includes('node_modules/motion') || id.includes('node_modules/framer-motion')) {
              return 'vendor-motion';
            }
            if (
              id.includes('node_modules/marked') ||
              id.includes('node_modules/dompurify') ||
              id.includes('node_modules/zod') ||
              id.includes('node_modules/qrcode')
            ) {
              return 'vendor-content';
            }
            if (id.includes('node_modules/three')) return 'vendor-three';
            if (
              id.includes('node_modules/recharts') ||
              id.includes('node_modules/d3-') ||
              id.includes('node_modules/d3/')
            ) {
              return 'vendor-charts';
            }
            if (id.includes('node_modules/@xterm')) return 'vendor-xterm';
            if (id.includes('node_modules/lucide-react')) return 'vendor-icons';
            // bn ক্যাটালগ lazy (dynamic import) থাকবে — ইংরেজি ব্যবহারকারীর startup-এ ৩৪ KB নয়।
            if (id.includes('/src/locales/') && !id.includes('/src/locales/bn'))
              return 'i18n-locales';
            if (
              id.includes('/src/data/themePresets') ||
              id.includes('/src/components/theme/LiveScreenBackdrop')
            ) {
              return 'theme-backdrops';
            }
            if (
              id.includes('node_modules/sucrase') ||
              id.includes('/src/utils/cspPreviewCompiler') ||
              id.includes('/src/hooks/useLiveVoiceSession') ||
              id.includes('/src/utils/phpPreviewRuntime') ||
              id.includes('/src/utils/documentTextExtractor') ||
              id.includes('/src/utils/pyodideRunner') ||
              id.includes('/src/utils/inlineChartRenderer') ||
              id.includes('/src/utils/chatAgentLoop') ||
              id.includes('/src/utils/projectZipExport')
            ) {
              return 'workspace-runtimes';
            }
          },
        },
      },
    },
    server: {
      host: '0.0.0.0',
      port: 3000,
      allowedHosts: true as const,
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
