#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  formatAnswerQualityReport,
  modelIdsFromContract,
  runAnswerQualityBenchmark,
  validateAnswerQualityDataset,
} from './runAnswerQualityBenchmark';

const here = dirname(fileURLToPath(import.meta.url));

function parseArgs(args: string[]): { responsesPath: string | null; json: boolean } {
  let responsesPath: string | null = null;
  let json = false;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--json') {
      json = true;
      continue;
    }
    if (arg === '--responses') {
      const next = args[index + 1];
      if (!next || next.startsWith('--')) throw new Error('--responses requires a file path.');
      responsesPath = next;
      index += 1;
      continue;
    }
    if (arg.startsWith('--responses=')) {
      responsesPath = arg.slice('--responses='.length);
      if (!responsesPath) throw new Error('--responses requires a file path.');
      continue;
    }
    throw new Error(`Unknown argument ${JSON.stringify(arg)}.`);
  }
  return { responsesPath, json };
}

function readSealedDataset(): {
  dataset: ReturnType<typeof validateAnswerQualityDataset>;
  sha256: string;
} {
  const dataPath = resolve(here, 'held-out-v1.json');
  const sealPath = resolve(here, 'held-out-v1.sha256');
  const raw = readFileSync(dataPath);
  const actualSha256 = createHash('sha256').update(raw).digest('hex');
  const sealText = readFileSync(sealPath, 'utf8').trim();
  const expectedSha256 = sealText.split(/\s+/)[0]?.toLowerCase();
  if (!expectedSha256 || expectedSha256 !== actualSha256) {
    throw new Error(
      'held-out-v1.json does not match its SHA-256 seal. Do not tune a held-out set; create held-out-v2 instead.'
    );
  }
  const parsed = JSON.parse(raw.toString('utf8')) as unknown;
  return { dataset: validateAnswerQualityDataset(parsed), sha256: actualSha256 };
}

function readModelContractIds(): Set<string> {
  const path = resolve(here, '../../../packages/contracts/models.json');
  return modelIdsFromContract(JSON.parse(readFileSync(path, 'utf8')) as unknown);
}

function main(): void {
  const { responsesPath, json } = parseArgs(process.argv.slice(2));
  const { dataset, sha256 } = readSealedDataset();
  const responseBundle = responsesPath
    ? (JSON.parse(readFileSync(resolve(process.cwd(), responsesPath), 'utf8')) as unknown)
    : null;
  const report = runAnswerQualityBenchmark({
    dataset,
    responseBundle,
    allowedModelIds: readModelContractIds(),
    datasetSha256: sha256,
  });
  console.log(json ? JSON.stringify(report, null, 2) : formatAnswerQualityReport(report));
}

try {
  main();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`[answer-quality-eval] ${message}`);
  console.error('Usage: npm run eval:answer-quality -- [--responses path/to/run.json] [--json]');
  process.exitCode = 2;
}
