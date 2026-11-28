import { describe, expect, it, vi, afterEach } from 'vitest';
import {
  buildPyodideSandboxHtml,
  checkPythonSyntaxClientFallback,
  isPythonRuntimeLang,
} from './pyodideRunner';
import {
  extractDocumentTextFromFile,
  extractPdfText,
  parseDelimitedTableSummary,
  trimExtractedTextForStorage,
} from './documentTextExtractor';
import {
  extractInlineChartsFromMarkdown,
  extractMermaidBlocksFromMarkdown,
} from './inlineChartRenderer';
import { extractExplicitUserMemoryFact } from '../services/userMemoryService';
import { pruneSessionsForStorage } from './imageAttachmentUtils';
import { runSandboxVerificationStep } from './chatAgentLoop';

describe('Browser Pyodide WASM Runner & Python Syntax Verifier', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('detects Python tags and strong Python code patterns', () => {
    expect(isPythonRuntimeLang('python', 'x = 1')).toBe(true);
    expect(isPythonRuntimeLang('py', 'print(1)')).toBe(true);
    expect(isPythonRuntimeLang('', 'import numpy as np\nprint(np.arange(3))')).toBe(true);
    expect(isPythonRuntimeLang('javascript', 'console.log(1)')).toBe(false);
  });

  it('builds CSP-safe Pyodide HTML with loadPackagesFromImports and Matplotlib capture', () => {
    const html = buildPyodideSandboxHtml({
      code: 'import matplotlib.pyplot as plt\nplt.plot([1, 2], [3, 4])',
      runId: 'py_1',
      darkMode: true,
      mode: 'sandbox',
    });
    expect(html).toContain('pyodide.js');
    expect(html).toContain('loadPackagesFromImports');
    expect(html).toContain("matplotlib.use('AGG')");
  });

  it('validates Python syntax and triggers auto-repair in chatAgentLoop on Edge', async () => {
    expect(
      checkPythonSyntaxClientFallback('def fib(n):\n    """Docstring (ok)"""\n    return [1, 2]\n')
        .syntaxError
    ).toBeNull();

    expect(checkPythonSyntaxClientFallback('items = [1, 2, (3, 4]').syntaxError).toContain(
      'unmatched'
    );
    expect(checkPythonSyntaxClientFallback('const total = 42').syntaxError).toContain(
      'JavaScript declaration'
    );

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ supported: false, exitCode: null }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    const outcome = await runSandboxVerificationStep({
      title: 'Broken Py',
      runtime: 'python',
      entryFile: 'app.py',
      isStreaming: false,
      files: [{ path: 'app.py', lang: 'python', content: 'def calc(x:\n    return x', isEntry: true }],
    });
    expect(outcome.needsRepair).toBe(true);
    expect(outcome.stderr).toContain('SyntaxError');
  });
});

describe('Document, Spreadsheet & PDF Extractor', () => {
  it('parses quoted CSV datasets with numeric column statistics and Markdown table', async () => {
    const csv = 'Region,Revenue,Notes\n"Dhaka, North",120,"Fast, clean"\nChittagong,180,Steady\nComilla,150,Growing';
    const summary = parseDelimitedTableSummary(csv, ',');
    expect(summary).toContain('3 data row(s) × 3 column(s)');
    expect(summary).toContain('Revenue: numeric (count=3, min=120, max=180, mean=150.00)');
    expect(summary).toContain('| Dhaka, North | 120 | Fast, clean |');

    const csvFile = new File([csv], 'sales.csv', { type: 'text/csv' });
    const extracted = await extractDocumentTextFromFile(csvFile);
    expect(extracted).toContain('Dataset Summary');
  });

  it('extracts literal text operators from uncompressed PDF streams', async () => {
    const fakePdf = `%PDF-1.4\n1 0 obj\nBT\n(SupremeAI Quarterly Architecture Report) Tj\n[(Section 1: ) -12 (Zero Cost RAG)] TJ\nET\nendobj`;
    const bytes = new TextEncoder().encode(fakePdf);
    const text = await extractPdfText(bytes);
    expect(text).toContain('SupremeAI Quarterly Architecture Report');
    expect(text).toContain('Section 1: Zero Cost RAG');
  });

  it('preserves compact extractedText when pruning bulky historical Base64 blobs', () => {
    const pruned = pruneSessionsForStorage([
      {
        id: 's1',
        title: 'Docs',
        createdAt: 1,
        updatedAt: 3,
        model: 'supreme-core',
        roleId: 'default',
        messages: [
          {
            id: 'm1',
            role: 'user',
            content: 'Analyze PDF',
            timestamp: 1,
            attachment: {
              name: 'spec.pdf',
              mimeType: 'application/pdf',
              data: 'data:application/pdf;base64,' + 'A'.repeat(4096),
              extractedText: 'Extracted PDF specification text',
            },
          },
          { id: 'm2', role: 'assistant', content: 'Done', timestamp: 2 },
          { id: 'm3', role: 'user', content: 'Follow up', timestamp: 3 },
        ],
      },
    ]);
    expect(pruned[0].messages[0].attachment?.data).toBe('');
    expect(pruned[0].messages[0].attachment?.extractedText).toBe(
      trimExtractedTextForStorage('Extracted PDF specification text')
    );
  });
});

describe('Inline Charts, Mermaid Extraction & Auto Memory Learning', () => {
  it('extracts inline chart specs and mermaid blocks from assistant markdown', () => {
    const md = [
      'Here is the benchmark:',
      '```supreme-chart',
      '{"type":"bar","title":"Throughput","unit":"tok/s","data":[{"label":"Cerebras","value":2000},{"label":"Groq","value":350}]}',
      '```',
      '```mermaid',
      'flowchart LR\nA[User] --> B[Edge]',
      '```',
    ].join('\n');

    const charts = extractInlineChartsFromMarkdown(md);
    expect(charts).toHaveLength(1);
    expect(charts[0].title).toBe('Throughput');
    expect(charts[0].points).toHaveLength(2);

    const mmd = extractMermaidBlocksFromMarkdown(md);
    expect(mmd).toEqual(['flowchart LR\nA[User] --> B[Edge]']);
  });

  it('extracts explicit English and Bengali user memory statements', () => {
    expect(extractExplicitUserMemoryFact('Remember that I always use Vitest and pnpm.')).toEqual({
      content: 'I always use Vitest and pnpm',
      kind: 'preference',
    });
    expect(extractExplicitUserMemoryFact('মনে রেখো আমি বাংলায় কোড কমেন্ট পছন্দ করি।')).toEqual({
      content: 'আমি বাংলায় কোড কমেন্ট পছন্দ করি',
      kind: 'preference',
    });
    expect(extractExplicitUserMemoryFact('What is the weather today?')).toBeNull();
  });
});
