import { test } from 'vitest';
import assert from 'node:assert/strict';
import {
  ANIMATE_ASPECT_DIMENSIONS,
  classifyMatchTier,
  computeCosineSimilarity,
  extractInteractionCitations,
  extractInteractionText,
  extractSearchQueries,
  isValidAspectRatio,
  normalizeMotionPlan,
  parseLooseJsonObject,
  rankByCosineSimilarity,
} from './geminiStudioLogic';

test('computeCosineSimilarity handles identical, orthogonal, opposite, and invalid vectors', () => {
  assert.equal(computeCosineSimilarity([1, 0, 0], [1, 0, 0]), 1);
  assert.equal(computeCosineSimilarity([1, 0], [0, 1]), 0);
  assert.ok(Math.abs(computeCosineSimilarity([1, 2], [-1, -2]) - -1) < 1e-12);
  assert.equal(computeCosineSimilarity([0, 0], [1, 1]), 0);
  assert.equal(computeCosineSimilarity([1, 2], [1]), 0);
  assert.equal(computeCosineSimilarity([Number.NaN, 1], [1, 1]), 0);
});

test('rankByCosineSimilarity sorts items descending and computes tiers and percentages', () => {
  const ranked = rankByCosineSimilarity(
    [1, 0, 0],
    [
      { id: 'low', title: 'Orthogonal', kind: 'text', text: 'Unrelated', vector: [0, 1, 0] },
      { id: 'top', title: 'Exact Match', kind: 'text', text: 'Exact hit', vector: [0.99, 0.05, 0] },
      { id: 'mid', title: 'Partial', kind: 'image', vector: [0.65, 0.76, 0] },
    ]
  );

  assert.equal(ranked.length, 3);
  assert.equal(ranked[0].id, 'top');
  assert.equal(ranked[0].tier, 'exact');
  assert.ok(ranked[0].scorePercent >= 98);
  assert.equal(ranked[1].id, 'mid');
  assert.equal(ranked[1].tier, 'strong');
  assert.equal(ranked[1].snippet, 'Visual image embedding');
  assert.equal(ranked[2].id, 'low');
  assert.equal(ranked[2].tier, 'weak');
  assert.equal(classifyMatchTier(0.45), 'related');
});

test('extractInteractionText concatenates all model_output text blocks in order', () => {
  const text = extractInteractionText({
    output_text: 'truncated tail only',
    steps: [
      { type: 'thought', content: [{ type: 'text', text: 'internal thought' }] },
      { type: 'model_output', content: [{ type: 'text', text: 'Section 1 findings.' }] },
      { type: 'model_output', content: [{ type: 'text', text: 'Section 2 conclusion.' }] },
    ],
  });
  assert.equal(text, 'Section 1 findings.\n\nSection 2 conclusion.');
});

test('extractInteractionCitations deduplicates URLs, filters unsafe schemes, and extracts search queries', () => {
  const interaction = {
    steps: [
      {
        type: 'google_search_call',
        arguments: { queries: ['AI benchmarks 2026', 'ai benchmarks 2026', 'Gemini embeddings'] },
      },
      {
        type: 'google_search_result',
        result: [
          { url: 'https://www.example.com/report', title: 'Example Report' },
          { url: 'javascript:alert(1)', title: 'Malicious' },
        ],
      },
      {
        type: 'model_output',
        content: [
          {
            type: 'text',
            text: 'Findings summary.',
            annotations: [
              {
                type: 'url_citation',
                url: 'https://www.example.com/report',
                title: 'Example Report Detailed',
                cited_text: 'Key benchmark number.',
              },
              {
                type: 'url_citation',
                url: 'https://docs.python.org/3/',
                title: 'Python Docs',
              },
            ],
          },
        ],
      },
    ],
  };

  const queries = extractSearchQueries(interaction);
  assert.deepEqual(queries, ['AI benchmarks 2026', 'Gemini embeddings']);

  const citations = extractInteractionCitations(interaction);
  assert.equal(citations.length, 2);
  assert.equal(citations[0].url, 'https://www.example.com/report');
  assert.equal(citations[0].domain, 'example.com');
  assert.equal(citations[0].citedText, 'Key benchmark number.');
  assert.equal(citations[1].domain, 'docs.python.org');
});

test('normalizeMotionPlan clamps out-of-range fields and validates aspect ratios', () => {
  assert.equal(isValidAspectRatio('16:9'), true);
  assert.equal(isValidAspectRatio('9:16'), true);
  assert.equal(isValidAspectRatio('4:3'), false);
  assert.equal(ANIMATE_ASPECT_DIMENSIONS['16:9'].width, 1280);
  assert.equal(ANIMATE_ASPECT_DIMENSIONS['9:16'].height, 1280);

  const plan = normalizeMotionPlan({
    title: 'Sunset Drift',
    focalX: 2.5,
    focalY: -1,
    startScale: 0.5,
    endScale: 3.0,
    panX: 0.9,
    panY: -0.9,
    rotationDeg: 45,
    effect: 'golden-glow',
    accentColor: '#f59e0b',
  });
  assert.equal(plan.title, 'Sunset Drift');
  assert.equal(plan.focalX, 0.85);
  assert.equal(plan.focalY, 0.15);
  assert.equal(plan.startScale, 1.0);
  assert.equal(plan.endScale, 1.45);
  assert.equal(plan.panX, 0.18);
  assert.equal(plan.panY, -0.18);
  assert.equal(plan.rotationDeg, 4);
  assert.equal(plan.effect, 'golden-glow');
  assert.equal(plan.accentColor, '#f59e0b');
});

test('parseLooseJsonObject extracts JSON from fenced or prefixed model responses', () => {
  const parsed = parseLooseJsonObject('```json\n{"title":"Ocean","steps":["A","B"]}\n```');
  assert.deepEqual(parsed, { title: 'Ocean', steps: ['A', 'B'] });
  assert.equal(parseLooseJsonObject('not valid json'), null);
});
