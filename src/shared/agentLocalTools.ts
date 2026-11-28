/**
 * বাংলা মন্তব্য: অটোনোমাস এজেন্টের নতুন ফ্রন্টিয়ার টুলসমূহের একক উৎস (Single Source of Logic)।
 * Cloudflare Pages Edge (`functions/api/agent/execute.ts`) এবং Node Studio (`src/server/routes/agentExecute.ts`)
 * উভয় রানটাইম হুবহু এই একই ইমপ্লিমেন্টেশন ব্যবহার করে — কোনো কোড ডুপ্লিকেশন নেই।
 */

import { isProtectedWorkspaceFile } from './serverSecurity';
import { wrapUntrustedWebContent } from './agentToolContracts';
import type { AgentToolAction } from './agentTypes';
import type { AgentExecutionStep } from '../types';

export interface VirtualWorkspaceBufferFile {
  path: string;
  lang?: string;
  content: string;
}

function normalizePosixRelPath(raw: string): string {
  return String(raw || '')
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .trim();
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function encodeUtf8Base64(input: string): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(input, 'utf8').toString('base64');
  }
  const bytes = new TextEncoder().encode(input);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

/**
 * 1. `search_workspace` — Cursor/Claude Code মানের ফাস্ট কোড সার্চ (লাইন নম্বরসহ)।
 */
export function executeSearchWorkspaceTool(params: {
  virtualFiles: VirtualWorkspaceBufferFile[];
  args: Record<string, unknown>;
  stepId: string;
  startedAt: number;
  steps: AgentExecutionStep[];
}): Record<string, unknown> {
  const { virtualFiles, args, stepId, startedAt, steps } = params;
  const query = typeof args.query === 'string' ? args.query.trim() : '';
  const pathPrefix =
    typeof args.pathPrefix === 'string' ? normalizePosixRelPath(args.pathPrefix) : '';

  if (!query) {
    steps.push({
      id: stepId,
      label: 'Workspace search skipped (empty query)',
      tool: 'workspace_search',
      status: 'error',
      durationMs: Math.max(1, Date.now() - startedAt),
    });
    return { error: 'query is required.' };
  }

  const lowerQuery = query.toLowerCase();
  const matches: Array<{ path: string; line: number; snippet: string }> = [];

  for (const file of virtualFiles) {
    const normPath = normalizePosixRelPath(file.path);
    if (!normPath || isProtectedWorkspaceFile(normPath)) continue;
    if (pathPrefix && !normPath.startsWith(pathPrefix)) continue;

    const lines = file.content.split(/\r?\n/);
    for (let idx = 0; idx < lines.length; idx++) {
      if (lines[idx].toLowerCase().includes(lowerQuery)) {
        matches.push({
          path: normPath,
          line: idx + 1,
          snippet: lines[idx].trim().slice(0, 180),
        });
        if (matches.length >= 25) break;
      }
    }
    if (matches.length >= 25) break;
  }

  steps.push({
    id: stepId,
    label: `Searched workspace for "${query.slice(0, 32)}"`,
    tool: 'workspace_search',
    status: 'done',
    detail: `${matches.length} match(es)`,
    durationMs: Math.max(1, Date.now() - startedAt),
  });

  return { query, matchCount: matches.length, matches };
}

/**
 * 2. `edit_workspace_file` — পুরো ফাইল রি-জেনারেট না করে সার্জিকাল search-and-replace প্যাচ।
 */
export function executeEditWorkspaceFileTool(params: {
  virtualFiles: VirtualWorkspaceBufferFile[];
  actions: AgentToolAction[];
  args: Record<string, unknown>;
  stepId: string;
  startedAt: number;
  steps: AgentExecutionStep[];
}): Record<string, unknown> {
  const { virtualFiles, actions, args, stepId, startedAt, steps } = params;
  const targetPath = normalizePosixRelPath(String(args.path || ''));
  const oldText = typeof args.oldText === 'string' ? args.oldText : '';
  const newText = typeof args.newText === 'string' ? args.newText : '';

  if (!targetPath || isProtectedWorkspaceFile(targetPath)) {
    const err = !targetPath
      ? 'path is required.'
      : 'Editing protected environment or credential files is denied.';
    steps.push({
      id: stepId,
      label: `Edit blocked: ${targetPath || 'unknown'}`,
      tool: 'workspace_edit',
      status: 'error',
      detail: err,
      durationMs: Math.max(1, Date.now() - startedAt),
    });
    return { error: err };
  }

  if (!oldText) {
    return { error: 'oldText must be non-empty for surgical replacement.' };
  }

  const fileIdx = virtualFiles.findIndex(
    (f) => normalizePosixRelPath(f.path).toLowerCase() === targetPath.toLowerCase()
  );
  if (fileIdx < 0) {
    steps.push({
      id: stepId,
      label: `Edit target missing: ${targetPath}`,
      tool: 'workspace_edit',
      status: 'error',
      durationMs: Math.max(1, Date.now() - startedAt),
    });
    return { error: `File "${targetPath}" is not in active workspace buffer.` };
  }

  const current = virtualFiles[fileIdx];
  const matchPos = current.content.indexOf(oldText);
  if (matchPos < 0) {
    steps.push({
      id: stepId,
      label: `Patch mismatch in ${current.path}`,
      tool: 'workspace_edit',
      status: 'error',
      detail: 'oldText not found',
      durationMs: Math.max(1, Date.now() - startedAt),
    });
    return {
      error: `oldText was not found in "${current.path}". Call read_workspace_file first to copy exact lines.`,
    };
  }

  const updatedContent =
    current.content.slice(0, matchPos) +
    newText +
    current.content.slice(matchPos + oldText.length);
  virtualFiles[fileIdx] = {
    ...current,
    content: updatedContent,
  };

  const normalizedAll = virtualFiles.map((f) => ({
    path: f.path,
    lang: f.lang || 'text',
    content: f.content,
  }));

  actions.push({
    id: `act_edit_${actions.length + 1}`,
    type: 'update_project',
    label: `Patched ${current.path}`,
    requiresApproval: false,
    payload: {
      title: 'Patched Workspace Project',
      entryFile: current.path,
      files: normalizedAll,
    },
  });

  steps.push({
    id: stepId,
    label: `Patched ${current.path}`,
    tool: 'workspace_edit',
    status: 'done',
    detail: `-${oldText.length} / +${newText.length} chars`,
    durationMs: Math.max(1, Date.now() - startedAt),
  });

  return {
    queued: true,
    path: current.path,
    updatedLength: updatedContent.length,
  };
}

/**
 * 3. `generate_image` — শূন্য সার্ভার খরচে ($0) ভেক্টর ইলাস্ট্রেশন/পোস্টার কার্ড তৈরি।
 */
export function buildDeterministicIllustrationSvg(
  prompt: string,
  aspectRatio: '1:1' | '16:9' | '9:16'
): string {
  const dims =
    aspectRatio === '16:9'
      ? { w: 960, h: 540 }
      : aspectRatio === '9:16'
        ? { w: 540, h: 960 }
        : { w: 768, h: 768 };

  let hash = 2166136261;
  for (let i = 0; i < prompt.length; i++) {
    hash ^= prompt.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const hueA = Math.abs(hash) % 360;
  const hueB = (hueA + 58) % 360;
  const hueC = (hueA + 145) % 360;

  const words = prompt.trim().split(/\s+/).slice(0, 14);
  const line1 = escapeXml(words.slice(0, 7).join(' '));
  const line2 = escapeXml(words.slice(7, 14).join(' '));

  const cx1 = Math.round(dims.w * (0.28 + ((Math.abs(hash >> 4) % 35) / 100)));
  const cy1 = Math.round(dims.h * 0.38);
  const cx2 = Math.round(dims.w * (0.68 - ((Math.abs(hash >> 8) % 28) / 100)));
  const cy2 = Math.round(dims.h * 0.56);

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${dims.w} ${dims.h}" width="${dims.w}" height="${dims.h}">
  <defs>
    <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="hsl(${hueA}, 68%, 14%)" />
      <stop offset="55%" stop-color="hsl(${hueB}, 62%, 20%)" />
      <stop offset="100%" stop-color="hsl(${hueC}, 70%, 12%)" />
    </linearGradient>
    <radialGradient id="orbA" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="hsl(${hueB}, 92%, 64%)" stop-opacity="0.55" />
      <stop offset="100%" stop-color="hsl(${hueB}, 92%, 64%)" stop-opacity="0" />
    </radialGradient>
    <radialGradient id="orbB" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="hsl(${hueC}, 90%, 62%)" stop-opacity="0.48" />
      <stop offset="100%" stop-color="hsl(${hueC}, 90%, 62%)" stop-opacity="0" />
    </radialGradient>
  </defs>
  <rect width="${dims.w}" height="${dims.h}" fill="url(#bg)" rx="24" />
  <circle cx="${cx1}" cy="${cy1}" r="${Math.round(Math.min(dims.w, dims.h) * 0.36)}" fill="url(#orbA)" />
  <circle cx="${cx2}" cy="${cy2}" r="${Math.round(Math.min(dims.w, dims.h) * 0.32)}" fill="url(#orbB)" />
  <g stroke="rgba(255,255,255,0.14)" stroke-width="1.5" fill="none">
    <circle cx="${Math.round(dims.w / 2)}" cy="${Math.round(dims.h * 0.44)}" r="${Math.round(Math.min(dims.w, dims.h) * 0.22)}" />
    <polygon points="${Math.round(dims.w / 2)},${Math.round(dims.h * 0.22)} ${Math.round(dims.w * 0.7)},${Math.round(dims.h * 0.58)} ${Math.round(dims.w * 0.3)},${Math.round(dims.h * 0.58)}" stroke="hsl(${hueB}, 95%, 72%)" stroke-opacity="0.55" />
  </g>
  <rect x="32" y="${dims.h - 128}" width="${dims.w - 64}" height="96" rx="16" fill="rgba(7, 11, 18, 0.72)" stroke="rgba(255,255,255,0.16)" />
  <text x="54" y="${dims.h - 86}" fill="#38bdf8" font-family="system-ui, -apple-system, sans-serif" font-size="13" font-weight="700" letter-spacing="1.2">SUPREMEAI VISUAL STUDIO</text>
  <text x="54" y="${dims.h - 60}" fill="#f8fafc" font-family="system-ui, -apple-system, sans-serif" font-size="17" font-weight="600">${line1}</text>
  ${line2 ? `<text x="54" y="${dims.h - 38}" fill="#cbd5e1" font-family="system-ui, -apple-system, sans-serif" font-size="15">${line2}</text>` : ''}
</svg>`;
}

export function executeGenerateImageTool(params: {
  actions: AgentToolAction[];
  args: Record<string, unknown>;
  stepId: string;
  startedAt: number;
  steps: AgentExecutionStep[];
}): Record<string, unknown> {
  const { actions, args, stepId, startedAt, steps } = params;
  const prompt = String(args.prompt || '').trim().slice(0, 400);
  if (!prompt) {
    return { error: 'prompt is required for image generation.' };
  }
  const rawRatio = String(args.aspectRatio || '1:1').trim();
  const aspectRatio: '1:1' | '16:9' | '9:16' =
    rawRatio === '16:9' || rawRatio === '9:16' ? rawRatio : '1:1';

  const svg = buildDeterministicIllustrationSvg(prompt, aspectRatio);
  const dataUrl = `data:image/svg+xml;base64,${encodeUtf8Base64(svg)}`;

  actions.push({
    id: `act_img_${actions.length + 1}`,
    type: 'generate_image',
    label: `Generated visual (${aspectRatio}): ${prompt.slice(0, 48)}`,
    requiresApproval: false,
    payload: {
      prompt,
      dataUrl,
      mimeType: 'image/svg+xml',
      aspectRatio,
    },
  });

  steps.push({
    id: stepId,
    label: `Generated visual (${aspectRatio})`,
    tool: 'generate_image',
    status: 'done',
    detail: prompt.slice(0, 64),
    durationMs: Math.max(1, Date.now() - startedAt),
  });

  return {
    generated: true,
    aspectRatio,
    mimeType: 'image/svg+xml',
    note: 'Visual asset attached to assistant response.',
  };
}

/**
 * 4. `save_user_memory` — দীর্ঘমেয়াদী ক্রস-সেশন ইউজার প্রেফারেন্স ও ফ্যাক্ট সংরক্ষণ।
 */
export function executeSaveUserMemoryTool(params: {
  actions: AgentToolAction[];
  args: Record<string, unknown>;
  stepId: string;
  startedAt: number;
  steps: AgentExecutionStep[];
}): Record<string, unknown> {
  const { actions, args, stepId, startedAt, steps } = params;
  const content = String(args.content || '').trim().slice(0, 500);
  if (!content) {
    return { error: 'content is required to save memory.' };
  }
  const rawKind = String(args.kind || 'fact').toLowerCase();
  const kind: 'fact' | 'preference' | 'decision' | 'task' =
    rawKind === 'preference' || rawKind === 'decision' || rawKind === 'task' ? rawKind : 'fact';

  actions.push({
    id: `act_mem_${actions.length + 1}`,
    type: 'save_memory',
    label: `Remember (${kind}): ${content.slice(0, 56)}`,
    requiresApproval: false,
    payload: { content, kind },
  });

  steps.push({
    id: stepId,
    label: `Saved ${kind} to AI Memory`,
    tool: 'save_memory',
    status: 'done',
    detail: content.slice(0, 64),
    durationMs: Math.max(1, Date.now() - startedAt),
  });

  return { queuedForMemorySync: true, kind, content };
}

/**
 * 5. `invoke_mcp_tool` — SSRF-সুরক্ষিত Personal MCP Gateway / বাহ্যিক MCP সার্ভার ব্রিজ।
 * রিড-ওনলি কল সরাসরি চলে; রাইট/বাহ্যিক অ্যাকশনের জন্য `TaskApprovalCard` HITL অনুমোদন চায়।
 */
export async function executeInvokeMcpTool(params: {
  actions: AgentToolAction[];
  args: Record<string, unknown>;
  stepId: string;
  startedAt: number;
  steps: AgentExecutionStep[];
  isRestrictedHost: (hostname: string) => boolean;
  safeJsonRpcFetch: (url: string, bodyJson: string) => Promise<{ ok: boolean; status: number; text: string }>;
}): Promise<Record<string, unknown>> {
  const { actions, args, stepId, startedAt, steps, isRestrictedHost, safeJsonRpcFetch } = params;
  const rawUrl = String(args.serverUrl || '').trim();
  const toolName = String(args.toolName || '').trim().slice(0, 100);
  const argumentsJson =
    typeof args.argumentsJson === 'string' && args.argumentsJson.trim()
      ? args.argumentsJson.trim().slice(0, 4000)
      : '{}';
  const readOnly = args.readOnly === true;

  if (!rawUrl || !toolName) {
    return { error: 'serverUrl and toolName are required.' };
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(rawUrl);
    if (parsedUrl.protocol !== 'https:' || isRestrictedHost(parsedUrl.hostname)) {
      throw new Error('MCP serverUrl must be a public https:// endpoint.');
    }
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Invalid MCP serverUrl.';
    steps.push({
      id: stepId,
      label: `Blocked MCP endpoint: ${rawUrl.slice(0, 40)}`,
      tool: 'invoke_mcp',
      status: 'error',
      detail: msg,
      durationMs: Math.max(1, Date.now() - startedAt),
    });
    return { error: msg };
  }

  let parsedArgs: Record<string, unknown> = {};
  try {
    const candidate = JSON.parse(argumentsJson);
    if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
      parsedArgs = candidate as Record<string, unknown>;
    }
  } catch {
    return { error: 'argumentsJson must be a valid JSON object string.' };
  }

  if (!readOnly) {
    actions.push({
      id: `act_mcp_${actions.length + 1}`,
      type: 'invoke_mcp',
      label: `Invoke MCP tool "${toolName}" on ${parsedUrl.hostname}`,
      requiresApproval: true,
      payload: {
        serverUrl: parsedUrl.toString(),
        toolName,
        argumentsJson: JSON.stringify(parsedArgs),
      },
    });
    steps.push({
      id: stepId,
      label: `Staged MCP tool "${toolName}" for approval`,
      tool: 'invoke_mcp',
      status: 'done',
      detail: `${parsedUrl.hostname} · awaiting approval`,
      durationMs: Math.max(1, Date.now() - startedAt),
    });
    return {
      stagedForApproval: true,
      serverUrl: parsedUrl.toString(),
      toolName,
    };
  }

  const rpcBody = JSON.stringify({
    jsonrpc: '2.0',
    id: `mcp_${Date.now()}`,
    method: 'tools/call',
    params: {
      name: toolName,
      arguments: parsedArgs,
    },
  });

  try {
    const res = await safeJsonRpcFetch(parsedUrl.toString(), rpcBody);
    steps.push({
      id: stepId,
      label: `Called MCP tool "${toolName}"`,
      tool: 'invoke_mcp',
      status: res.ok ? 'done' : 'error',
      detail: `HTTP ${res.status} · ${parsedUrl.hostname}`,
      durationMs: Math.max(1, Date.now() - startedAt),
    });
    return {
      ok: res.ok,
      statusCode: res.status,
      result: wrapUntrustedWebContent(res.text.slice(0, 4000), parsedUrl.toString()),
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'MCP tool call failed';
    steps.push({
      id: stepId,
      label: `MCP call failed: ${toolName}`,
      tool: 'invoke_mcp',
      status: 'error',
      detail: msg,
      durationMs: Math.max(1, Date.now() - startedAt),
    });
    return { error: msg };
  }
}
