import { describe, expect, it, vi } from 'vitest';
import { createApiApp } from '../api/app';
import {
  executeEditWorkspaceFileTool,
  executeGenerateImageTool,
  executeInvokeMcpTool,
  executeSaveUserMemoryTool,
  executeSearchWorkspaceTool,
  type VirtualWorkspaceBufferFile,
} from './agentLocalTools';
import { AGENT_TOOL_NAMES } from './agentToolContracts';
import {
  buildMoaCriticMessages,
  resolveMoaFinalOutput,
  selectMoaCriticModel,
  shouldRunMoaVerification,
} from './moaVerifier';
import type { AgentToolAction } from './agentTypes';
import type { AgentExecutionStep } from '../types';

describe('Edge Gateway Progressive Relay & Research Parity', () => {
  it('fails closed with 503 on /api/research/deep and returns 200 [] on /api/research/history when gateway URL is unset', async () => {
    const fetchSpy = vi.fn();
    const app = createApiApp({ fetch: fetchSpy as unknown as typeof fetch });

    const deepRes = await app.request(
      'https://supremeai.test/api/research/deep',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: 'quantum computing' }),
      },
      {}
    );
    expect(deepRes.status).toBe(503);
    expect(await deepRes.json()).toEqual({
      error: 'SUPREMEAI_EDGE_GATEWAY_URL is not configured.',
    });
    expect(fetchSpy).not.toHaveBeenCalled();

    const histRes = await app.request('https://supremeai.test/api/research/history', {}, {});
    expect(histRes.status).toBe(200);
    expect(await histRes.json()).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('relays verbatim when SUPREMEAI_EDGE_GATEWAY_URL is configured and returns 502 on transport failure', async () => {
    const okFetch: typeof fetch = vi.fn(async (input) => {
      expect(String(input)).toBe('https://edge.supremeai.test/api/research/history');
      return Response.json([{ id: 'r1', query: 'MCP' }], { status: 200 });
    }) as unknown as typeof fetch;

    const okApp = createApiApp({ fetch: okFetch });
    const relayed = await okApp.request(
      'https://supremeai.test/api/research/history',
      {},
      { SUPREMEAI_EDGE_GATEWAY_URL: 'https://edge.supremeai.test/' }
    );
    expect(relayed.status).toBe(200);
    expect(await relayed.json()).toEqual([{ id: 'r1', query: 'MCP' }]);

    const brokenFetch: typeof fetch = vi.fn(async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch;
    const brokenApp = createApiApp({ fetch: brokenFetch });
    const badGateway = await brokenApp.request(
      'https://supremeai.test/api/research/deep',
      { method: 'POST', body: '{}' },
      { SUPREMEAI_EDGE_GATEWAY_URL: 'https://edge.supremeai.test' }
    );
    expect(badGateway.status).toBe(502);
    expect(await badGateway.json()).toEqual({ error: 'Edge gateway unreachable.' });
  });
});

describe('Single-Source-of-Logic Frontier Agent Tools', () => {
  it('registers all 12 canonical agent tools', () => {
    expect(AGENT_TOOL_NAMES).toHaveLength(12);
    expect(AGENT_TOOL_NAMES).toContain('search_workspace');
    expect(AGENT_TOOL_NAMES).toContain('edit_workspace_file');
    expect(AGENT_TOOL_NAMES).toContain('generate_image');
    expect(AGENT_TOOL_NAMES).toContain('save_user_memory');
    expect(AGENT_TOOL_NAMES).toContain('invoke_mcp_tool');
  });

  it('searches and surgically edits virtual workspace files while blocking .env', () => {
    const files: VirtualWorkspaceBufferFile[] = [
      { path: 'src/math.ts', lang: 'typescript', content: 'export const add = (a: number, b: number) => a - b;\n' },
      { path: '.env', lang: 'text', content: 'SECRET_KEY=topsecret' },
    ];
    const steps: AgentExecutionStep[] = [];
    const actions: AgentToolAction[] = [];

    const searchRes = executeSearchWorkspaceTool({
      virtualFiles: files,
      args: { query: 'add' },
      stepId: 's1',
      startedAt: Date.now(),
      steps,
    });
    expect(searchRes.matchCount).toBe(1);

    const secretSearch = executeSearchWorkspaceTool({
      virtualFiles: files,
      args: { query: 'SECRET_KEY' },
      stepId: 's2',
      startedAt: Date.now(),
      steps,
    });
    expect(secretSearch.matchCount).toBe(0);

    const blockedEdit = executeEditWorkspaceFileTool({
      virtualFiles: files,
      actions,
      args: { path: '.env', oldText: 'SECRET_KEY', newText: 'NO' },
      stepId: 's3',
      startedAt: Date.now(),
      steps,
    });
    expect(blockedEdit.error).toContain('protected');

    const okEdit = executeEditWorkspaceFileTool({
      virtualFiles: files,
      actions,
      args: { path: 'src/math.ts', oldText: 'a - b', newText: 'a + b' },
      stepId: 's4',
      startedAt: Date.now(),
      steps,
    });
    expect(okEdit.queued).toBe(true);
    expect(files[0].content).toContain('a + b');
    expect(actions).toHaveLength(1);
    expect(actions[0].type).toBe('update_project');
  });

  it('generates SVG visuals, stages AI memory, and enforces SSRF + HITL on MCP tools', async () => {
    const steps: AgentExecutionStep[] = [];
    const actions: AgentToolAction[] = [];

    const imgRes = executeGenerateImageTool({
      actions,
      args: { prompt: 'Futuristic neural cloud architecture', aspectRatio: '16:9' },
      stepId: 'img1',
      startedAt: Date.now(),
      steps,
    });
    expect(imgRes.generated).toBe(true);
    expect(actions[0].type).toBe('generate_image');
    if (actions[0].type === 'generate_image') {
      expect(actions[0].payload.dataUrl.startsWith('data:image/svg+xml;base64,')).toBe(true);
    }

    const memRes = executeSaveUserMemoryTool({
      actions,
      args: { content: 'Prefers TypeScript strict mode and Bangla explanations', kind: 'preference' },
      stepId: 'mem1',
      startedAt: Date.now(),
      steps,
    });
    expect(memRes.queuedForMemorySync).toBe(true);

    // Block localhost SSRF in invoke_mcp_tool
    const ssrfRes = await executeInvokeMcpTool({
      actions,
      args: { serverUrl: 'https://127.0.0.1/mcp', toolName: 'ping', readOnly: true },
      stepId: 'mcp_ssrf',
      startedAt: Date.now(),
      steps,
      isRestrictedHost: (h) => h === '127.0.0.1',
      safeJsonRpcFetch: async () => ({ ok: true, status: 200, text: '{}' }),
    });
    expect(ssrfRes.error).toContain('public https://');

    // Stage write MCP tool for HITL approval
    const stagedMcp = await executeInvokeMcpTool({
      actions,
      args: {
        serverUrl: 'https://alice.mcp.supremeai.ai/mcp',
        toolName: 'github_create_issue',
        argumentsJson: '{"title":"Bug fix"}',
        readOnly: false,
      },
      stepId: 'mcp_stage',
      startedAt: Date.now(),
      steps,
      isRestrictedHost: () => false,
      safeJsonRpcFetch: async () => ({ ok: true, status: 200, text: '{}' }),
    });
    expect(stagedMcp.stagedForApproval).toBe(true);
    expect(actions.some((a) => a.type === 'invoke_mcp' && a.requiresApproval)).toBe(true);

    // Execute readOnly MCP tool immediately
    const readMcp = await executeInvokeMcpTool({
      actions,
      args: {
        serverUrl: 'https://alice.mcp.supremeai.ai/mcp',
        toolName: 'list_issues',
        argumentsJson: '{"state":"open"}',
        readOnly: true,
      },
      stepId: 'mcp_read',
      startedAt: Date.now(),
      steps,
      isRestrictedHost: () => false,
      safeJsonRpcFetch: async () => ({ ok: true, status: 200, text: '{"issues":[1,2]}' }),
    });
    expect(readMcp.ok).toBe(true);
    expect(String(readMcp.result)).toContain('UNTRUSTED_WEB_CONTENT');
  });
});

describe('Mixture-of-Agents (MoA) Critic Verifier', () => {
  it('activates for supreme-deep or moa_verify=true and keeps verified drafts intact', () => {
    expect(shouldRunMoaVerification('supreme-deep')).toBe(true);
    expect(shouldRunMoaVerification('supreme-spark', { moa_verify: true })).toBe(true);
    expect(shouldRunMoaVerification('supreme-spark')).toBe(false);
    expect(selectMoaCriticModel('supreme-reason')).toBe('supreme-core');

    const msgs = buildMoaCriticMessages({
      userQuestion: '2 + 2 কত?',
      draftAnswer: '৪',
      language: 'bn',
    });
    expect(msgs[0].content).toContain('VERIFIED_OK');

    expect(resolveMoaFinalOutput('Draft ok', 'VERIFIED_OK')).toEqual({
      finalText: 'Draft ok',
      refinedByCritic: false,
    });
    expect(resolveMoaFinalOutput('Draft buggy', 'Corrected answer')).toEqual({
      finalText: 'Corrected answer',
      refinedByCritic: true,
    });
  });

  it('injects extractedText for Office/spreadsheet attachments in Node buildGeminiPartsFromMessage', async () => {
    const { buildGeminiPartsFromMessage } = await import('../server/geminiVision');
    const parts = buildGeminiPartsFromMessage({
      role: 'user',
      content: 'Summarize Q4 sheet',
      attachment: {
        name: 'q4-revenue.xlsx',
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        data: 'data:application/octet-stream;base64,UEsDBBQAAAA=',
        extractedText: '[xl/worksheets/sheet1.xml]\nQuarter | Revenue\nQ4 | 145000',
      },
    });

    expect(parts).toHaveLength(2);
    expect(parts[0]).toEqual({ text: 'Summarize Q4 sheet' });
    expect((parts[1] as { text?: string }).text).toContain(
      '[ATTACHED DOCUMENT/DATASET: q4-revenue.xlsx'
    );
    expect((parts[1] as { text?: string }).text).toContain('Q4 | 145000');
  });
});
