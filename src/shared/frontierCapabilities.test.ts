import { describe, expect, it, vi } from 'vitest';
import {
  decomposeResearchQuery,
  formatSourcesForResearchPrompt,
  gatherMultiHopResearchSources,
  resolveSectionSourceUrls,
} from './deepResearchEngine';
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

describe('Multi-Hop Deep Research Engine', () => {
  it('decomposes comparison and Bengali/English compound queries cleanly', () => {
    expect(decomposeResearchQuery('Pyodide vs WebContainers for Python execution')).toEqual([
      'Pyodide vs WebContainers for Python execution',
      'Pyodide',
      'WebContainers for Python execution',
    ]);
    expect(decomposeResearchQuery('React বনাম Vue পারফরম্যান্স?')).toEqual([
      'React বনাম Vue পারফরম্যান্স?',
      'React',
      'Vue পারফরম্যান্স',
    ]);
  });

  it('gathers parallel sources from Wikipedia EN/BN, arXiv, HN, GitHub, DDG and crawls excerpts', async () => {
    const mockFetch: typeof fetch = vi.fn(async (input) => {
      const parsed = new URL(String(input));
      const host = parsed.hostname;
      if (host === 'en.wikipedia.org') {
        return Response.json({
          query: {
            search: [
              { title: 'Model Context Protocol', snippet: '<b>MCP</b> standardizes AI tools.' },
            ],
          },
        });
      }
      if (host === 'bn.wikipedia.org') {
        return Response.json({
          query: {
            search: [{ title: 'কৃত্রিম বুদ্ধিমত্তা', snippet: 'আধুনিক এআই প্রযুক্তি।' }],
          },
        });
      }
      if (host === 'export.arxiv.org') {
        return new Response(
          `<feed><entry><id>http://arxiv.org/abs/2501.00001</id><title>Autonomous Agent Benchmarks</title><summary>Empirical study of tool calling.</summary></entry></feed>`,
          { status: 200 }
        );
      }
      if (host === 'hn.algolia.com') {
        return Response.json({
          hits: [
            {
              objectID: '99',
              title: 'Show HN: Zero-cost MCP Gateway',
              url: 'https://example.org/mcp-post',
              points: 180,
              num_comments: 44,
            },
          ],
        });
      }
      if (host === 'api.github.com' && parsed.pathname === '/search/repositories') {
        return Response.json({
          items: [
            {
              full_name: 'modelcontextprotocol/servers',
              html_url: 'https://github.com/modelcontextprotocol/servers',
              description: 'Reference MCP servers',
              stargazers_count: 15200,
              language: 'TypeScript',
            },
          ],
        });
      }
      if (host === 'api.duckduckgo.com') {
        return Response.json({
          Heading: 'Agentic AI',
          AbstractText: 'Agentic AI executes multi-step workflows.',
          AbstractURL: 'https://example.com/agentic-ai',
        });
      }
      return new Response('', { status: 404 });
    }) as unknown as typeof fetch;

    const { sources, hopsExecuted } = await gatherMultiHopResearchSources({
      query: 'MCP agent architecture vs REST API',
      language: 'bn',
      maxSteps: 6,
      fetchImpl: mockFetch,
      safePageFetch: async () =>
        '<html><body><p>Full crawled engineering benchmark article with rich technical details across 300 characters of verified content.</p></body></html>',
    });

    expect(hopsExecuted).toBeGreaterThanOrEqual(2);
    expect(sources.length).toBeGreaterThanOrEqual(5);
    expect(sources.some((s) => s.provider === 'arxiv')).toBe(true);
    expect(sources.some((s) => s.provider === 'github')).toBe(true);
    expect(sources.some((s) => s.provider === 'wikipedia-bn')).toBe(true);

    const promptBlock = formatSourcesForResearchPrompt(sources);
    expect(promptBlock).toContain('UNTRUSTED_WEB_CONTENT');

    const urls = sources.map((s) => s.url);
    const matched = resolveSectionSourceUrls('Evidence from [1] and [3] confirms this.', urls, 0);
    expect(matched).toEqual([urls[0], urls[2]]);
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
