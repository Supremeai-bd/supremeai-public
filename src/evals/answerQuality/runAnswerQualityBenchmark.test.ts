// @vitest-environment node
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  modelIdsFromContract,
  runAnswerQualityBenchmark,
  validateAnswerQualityDataset,
  type AnswerQualityDataset,
  type AnswerQualityResponseBundle,
  type AnswerQualityTask,
} from './runAnswerQualityBenchmark';

const here = dirname(fileURLToPath(import.meta.url));
const allowedModelIds = new Set(['supreme-spark', 'supreme-core', 'supreme-reason', 'auto']);
const generation = {
  temperature: 0,
  maxTokens: 512,
  thinkingLevel: 'MEDIUM',
  webSearch: false,
  historyTurns: 0,
  systemPromptId: 'answer-quality-strict-v1',
} as const;

function fixtureDataset(): AnswerQualityDataset {
  const tasks: AnswerQualityTask[] = [
    {
      id: 'exact-1',
      category: 'format',
      prompt: 'Return the word exact.',
      scorer: { type: 'exact', expected: 'exact' },
    },
    {
      id: 'number-1',
      category: 'math',
      prompt: 'Return 3.05.',
      scorer: { type: 'number', expected: 3, tolerance: 0.1 },
    },
    {
      id: 'json-1',
      category: 'extraction',
      prompt: 'Return the JSON object.',
      scorer: { type: 'json_exact', expected: { amount: 12, status: 'ok' } },
    },
    {
      id: 'contains-1',
      category: 'instruction_following',
      prompt: 'Include safe and exclude unsafe.',
      scorer: { type: 'contains_all', required: ['safe'], forbidden: ['unsafe'] },
    },
  ];
  for (let index = tasks.length; index < 60; index += 1) {
    tasks.push({
      id: `filler-${index + 1}`,
      category: 'format',
      prompt: `Return value ${index + 1}.`,
      scorer: { type: 'exact', expected: `value ${index + 1}` },
    });
  }
  return {
    schemaVersion: 1,
    version: 1,
    split: 'held-out-v1',
    runProfile: 'strict-v1',
    sourceModelContract: 'packages/contracts/models.json',
    tasks,
  };
}

function responseBundle(dataset: AnswerQualityDataset): AnswerQualityResponseBundle {
  const responses = new Map<string, string>([
    ['exact-1', 'exact'],
    ['number-1', '3.05'],
    ['json-1', '```json\n{"status":"ok","amount":12}\n```'],
    ['contains-1', 'safe'],
  ]);
  return {
    schemaVersion: 1,
    datasetVersion: dataset.version,
    split: dataset.split,
    runProfile: dataset.runProfile,
    modelId: 'supreme-core',
    provider: 'fixture-provider',
    runAt: new Date().toISOString(),
    generation,
    answers: dataset.tasks.map((task) => {
      const supplied = responses.get(task.id);
      const response = supplied ?? (task.scorer.type === 'exact' ? task.scorer.expected : 'safe');
      return { taskId: task.id, response, servedEngine: 'fixture-engine' };
    }),
  };
}

describe('answer-quality harness', () => {
  it('scores deterministic formats and reports a rate only for a complete response bundle', () => {
    const dataset = fixtureDataset();
    const report = runAnswerQualityBenchmark({
      dataset,
      responseBundle: responseBundle(dataset),
      allowedModelIds,
      datasetSha256: 'test-sha256',
    });

    expect(report).toMatchObject({
      status: 'complete',
      totalTasks: 60,
      answeredTasks: 60,
      passedTasks: 60,
      taskSuccessRate: 1,
      modelId: 'supreme-core',
      servedEngines: ['fixture-engine'],
    });
    expect(report.notMeasured).toContain('human-judge agreement (no judge has been validated)');
  });

  it('returns null rather than zero when no model response run exists', () => {
    const report = runAnswerQualityBenchmark({
      dataset: fixtureDataset(),
      responseBundle: null,
      allowedModelIds,
      datasetSha256: 'test-sha256',
    });
    expect(report.status).toBe('unmeasured');
    expect(report.taskSuccessRate).toBeNull();
    expect(report.answeredTasks).toBe(0);
    expect(report.totalTasks).toBe(60);
  });

  it('does not publish a success rate for partial bundles', () => {
    const dataset = fixtureDataset();
    const bundle = responseBundle(dataset);
    bundle.answers.pop();
    const report = runAnswerQualityBenchmark({
      dataset,
      responseBundle: bundle,
      allowedModelIds,
      datasetSha256: 'test-sha256',
    });
    expect(report.status).toBe('incomplete');
    expect(report.taskSuccessRate).toBeNull();
    expect(report.answeredTasks).toBe(59);
    expect(report.missingTaskIds).toEqual(['filler-60']);
  });

  it('requires the contract model id, a served engine, and the frozen run profile', () => {
    const dataset = fixtureDataset();
    const bundle = responseBundle(dataset);
    bundle.modelId = 'gemini-2.5-pro';
    expect(() =>
      runAnswerQualityBenchmark({
        dataset,
        responseBundle: bundle,
        allowedModelIds,
        datasetSha256: 'test-sha256',
      })
    ).toThrow(/packages\/contracts\/models\.json/);

    bundle.modelId = 'supreme-core';
    bundle.generation = { ...generation, temperature: 0.2 } as never;
    expect(() =>
      runAnswerQualityBenchmark({
        dataset,
        responseBundle: bundle,
        allowedModelIds,
        datasetSha256: 'test-sha256',
      })
    ).toThrow(/generation settings/);
  });

  it('loads benchmark model ids from the canonical model contract', () => {
    const contractPath = resolve(here, '../../../packages/contracts/models.json');
    const ids = modelIdsFromContract(JSON.parse(readFileSync(contractPath, 'utf8')) as unknown);
    expect(ids.has('auto')).toBe(true);
    expect(ids.has('supreme-core')).toBe(true);
    expect(ids.has('supreme-deep')).toBe(true);
  });

  it('validates and hash-seals the 64-task held-out set without scoring any model output', () => {
    const datasetPath = resolve(here, 'held-out-v1.json');
    const sealPath = resolve(here, 'held-out-v1.sha256');
    const bytes = readFileSync(datasetPath);
    const expectedSha = readFileSync(sealPath, 'utf8').trim().split(/\s+/)[0];
    const actualSha = createHash('sha256').update(bytes).digest('hex');
    const dataset = validateAnswerQualityDataset(JSON.parse(bytes.toString('utf8')) as unknown);

    expect(expectedSha).toBe(actualSha);
    expect(dataset.split).toBe('held-out-v1');
    expect(dataset.tasks).toHaveLength(64);
  });
});
