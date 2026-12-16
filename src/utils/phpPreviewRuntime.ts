import type { VirtualProjectFile } from './artifactStreamParser';
import type {
  ExecState,
  PhpExecutionOptions,
  PhpExecutionResult,
  PhpVal,
} from './phpPreview/values';
import { escapeHtml, makePhpArray, normalizePath } from './phpPreview/values';
import {
  discoverPhpRoutes,
  executePhpFile,
  inlineLocalAssets,
  PHP_INTERACTION_BRIDGE_SCRIPT,
} from './phpPreview/interpreter';

export type { PhpExecutionOptions, PhpExecutionResult };

export function executeVirtualPhpProject(options: PhpExecutionOptions): PhpExecutionResult {
  const {
    files,
    entryPath,
    routeUrl = '/',
    method = 'GET',
    formData = {},
    darkMode = true,
  } = options;

  const fileMap = new Map<string, VirtualProjectFile>();
  for (const f of files) {
    fileMap.set(normalizePath(f.path), f);
  }

  // Parse virtual routeUrl & resolve matching PHP file if route points to another .php file
  const parsedUrl = new URL(
    routeUrl.startsWith('/') ? routeUrl : `/${routeUrl}`,
    'https://php.local'
  );
  const queryEntries: Array<[string, PhpVal]> = [];
  parsedUrl.searchParams.forEach((v, k) => queryEntries.push([k, v]));
  if (method === 'GET') {
    for (const [k, v] of Object.entries(formData)) {
      queryEntries.push([k, v]);
    }
  }

  const routePath = normalizePath(parsedUrl.pathname);
  const targetEntry =
    (routePath && fileMap.get(routePath)) ||
    fileMap.get(normalizePath(entryPath)) ||
    files.find((f) => /\.php$/i.test(f.path)) ||
    files[0];

  if (!targetEntry) {
    return {
      html: '<div style="padding:20px;font-family:sans-serif">No PHP entry file found.</div>',
      rawOutput: '',
      statusCode: 404,
      routes: ['/'],
    };
  }

  const getArray = makePhpArray(queryEntries);
  const postArray = makePhpArray(
    method === 'POST' ? Object.entries(formData).map(([k, v]) => [k, v]) : []
  );
  const requestArray = makePhpArray([
    ...getArray.entries.entries(),
    ...postArray.entries.entries(),
  ]);
  const serverArray = makePhpArray([
    ['REQUEST_METHOD', method],
    ['REQUEST_URI', `${parsedUrl.pathname}${parsedUrl.search}`],
    ['SCRIPT_NAME', `/${targetEntry.path}`],
    ['HTTP_HOST', 'preview.supremeai.local'],
  ]);

  const state: ExecState = {
    vars: {
      _GET: getArray,
      _POST: postArray,
      _REQUEST: requestArray,
      _SERVER: serverArray,
      _SESSION: makePhpArray(),
    },
    constants: {
      __DIR__: targetEntry.path.includes('/')
        ? targetEntry.path.slice(0, targetEntry.path.lastIndexOf('/'))
        : '.',
    },
    functions: {},
    output: '',
    statusCode: 200,
    includedFiles: new Set([normalizePath(targetEntry.path)]),
    fileMap,
    steps: 0,
    htmlChunks: [],
  };

  executePhpFile(targetEntry.content, targetEntry.path, state, state.vars);

  const rawOutput = state.output.trim();
  const routes = discoverPhpRoutes(files);
  const looksLikeHtmlDoc =
    /<!doctype\s+html|<html[\s>]|<head[\s>]|<body[\s>]|<div[\s>]|<h[1-6][\s>]|<section[\s>]|<main[\s>]|<form[\s>]|<table[\s>]/i.test(
      rawOutput
    );

  if (looksLikeHtmlDoc) {
    let rendered = inlineLocalAssets(rawOutput, files);
    if (!/^<!doctype\s+html/i.test(rendered) && !/^<html[\s>]/i.test(rendered)) {
      const cssFiles = files
        .filter((f) => f.lang === 'css')
        .map((f) => `<style>${f.content}</style>`)
        .join('\n');
      rendered = `<!DOCTYPE html><html class="${darkMode ? 'dark' : ''}"><head><meta charset="UTF-8" /><meta name="viewport" content="width=device-width, initial-scale=1.0" /><script src="https://cdn.tailwindcss.com"></script>${cssFiles}</head><body class="${
        darkMode ? 'bg-[#080b11] text-slate-100' : 'bg-slate-50 text-slate-900'
      } min-h-screen antialiased">${rendered}</body></html>`;
    }
    if (/<\/body>/i.test(rendered)) {
      rendered = rendered.replace(/<\/body>/i, `${PHP_INTERACTION_BRIDGE_SCRIPT}</body>`);
    } else {
      rendered += PHP_INTERACTION_BRIDGE_SCRIPT;
    }
    return {
      html: rendered,
      rawOutput,
      statusCode: state.statusCode,
      routes,
    };
  }

  // CLI / plain stdout PHP script view
  const bg = darkMode ? '#080b11' : '#f8fafc';
  const card = darkMode ? '#0b101b' : '#ffffff';
  const border = darkMode ? '#1e293b' : '#cbd5e1';
  const text = darkMode ? '#e2e8f0' : '#0f172a';
  const cliHtml = `<!DOCTYPE html>
<html class="${darkMode ? 'dark' : ''}">
<head>
  <meta charset="UTF-8" />
  <style>
    body { margin: 0; padding: 20px; font-family: system-ui, sans-serif; background: ${bg}; color: ${text}; }
    .card { border-radius: 14px; border: 1px solid ${border}; background: ${card}; overflow: hidden; }
    .bar { display: flex; justify-content: space-between; align-items: center; padding: 10px 14px; border-bottom: 1px solid ${border}; font-family: ui-monospace, monospace; font-size: 11px; }
    .badge { color: #38bdf8; font-weight: 700; }
    .out { padding: 16px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 13px; line-height: 1.65; white-space: pre-wrap; color: ${
      darkMode ? '#6ee7b7' : '#047857'
    }; }
  </style>
</head>
<body>
  <div class="card">
    <div class="bar">
      <span class="badge">PHP VIRTUAL RUNTIME · ${escapeHtml(targetEntry.path)}</span>
      <span>HTTP ${state.statusCode}</span>
    </div>
    <div class="out">${escapeHtml(rawOutput || '(PHP script executed cleanly with empty output)')}</div>
  </div>
  ${PHP_INTERACTION_BRIDGE_SCRIPT}
</body>
</html>`;

  return {
    html: cliHtml,
    rawOutput,
    statusCode: state.statusCode,
    routes,
  };
}
