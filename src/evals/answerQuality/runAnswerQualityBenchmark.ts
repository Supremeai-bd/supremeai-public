/**
 * Frozen, mechanically scored task-success benchmark.
 *
 * This runner does not call a provider or decide if free-form prose "sounds good". It
 * scores a complete response bundle against deterministic checks and refuses to publish
 * a rate for a missing/partial bundle. The held-out task set is sealed separately.
 */

export type AnswerQualityScorer =
  | { type: 'exact'; expected: string }
  | { type: 'number'; expected: number; tolerance?: number }
  | { type: 'json_exact'; expected: unknown }
  | { type: 'contains_all'; required: string[]; forbidden?: string[] };

export interface AnswerQualityTask {
  id: string;
  category: string;
  prompt: string;
  scorer: AnswerQualityScorer;
}

export interface AnswerQualityDataset {
  schemaVersion: 1;
  version: number;
  split: string;
  runProfile: string;
  sourceModelContract: string;
  tasks: AnswerQualityTask[];
}

export interface AnswerQualityAnswer {
  taskId: string;
  response: string;
  servedEngine: string;
}

export interface AnswerQualityResponseBundle {
  schemaVersion: 1;
  datasetVersion: number;
  split: string;
  runProfile: string;
  modelId: string;
  provider: string;
  runAt: string;
  generation: {
    temperature: 0;
    maxTokens: 512;
    thinkingLevel: 'MEDIUM';
    webSearch: false;
    historyTurns: 0;
    systemPromptId: 'answer-quality-strict-v1';
  };
  answers: AnswerQualityAnswer[];
}

export interface AnswerQualityCaseResult {
  taskId: string;
  category: string;
  servedEngine: string;
  pass: boolean;
  detail: string;
}

export interface AnswerQualityReport {
  schemaVersion: 1;
  split: string;
  version: number;
  status: 'unmeasured' | 'incomplete' | 'complete';
  datasetSha256: string;
  modelId: string | null;
  provider: string | null;
  runAt: string | null;
  totalTasks: number;
  answeredTasks: number;
  passedTasks: number;
  missingTaskIds: string[];
  taskSuccessRate: number | null;
  servedEngines: string[];
  results: AnswerQualityCaseResult[];
  notMeasured: string[];
}

const notMeasured = [
  'open-ended answer correctness, usefulness, and completeness',
  'hallucination and citation quality on external facts',
  'human-judge agreement (no judge has been validated)',
  'general capability outside this frozen, constrained task set',
  'latency, reliability, and cost per successful task',
];

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function assertText(value: unknown, label: string, maxLength: number): asserts value is string {
  if (typeof value !== 'string' || !value.trim() || value.length > maxLength) {
    throw new Error(`${label} must be a non-empty string up to ${maxLength} characters.`);
  }
}

function validateScorer(value: unknown, taskId: string): asserts value is AnswerQualityScorer {
  if (!isPlainObject(value) || typeof value.type !== 'string') {
    throw new Error(`Task ${taskId} has an invalid scorer.`);
  }
  if (value.type === 'exact') {
    if (typeof value.expected !== 'string')
      throw new Error(`Task ${taskId} expected text is invalid.`);
    return;
  }
  if (value.type === 'number') {
    if (
      typeof value.expected !== 'number' ||
      !Number.isFinite(value.expected) ||
      (value.tolerance !== undefined &&
        (typeof value.tolerance !== 'number' ||
          !Number.isFinite(value.tolerance) ||
          value.tolerance < 0))
    ) {
      throw new Error(`Task ${taskId} numeric scorer is invalid.`);
    }
    return;
  }
  if (value.type === 'json_exact') {
    if (value.expected === undefined)
      throw new Error(`Task ${taskId} JSON expected value is missing.`);
    return;
  }
  if (value.type === 'contains_all') {
    if (
      !Array.isArray(value.required) ||
      value.required.length === 0 ||
      !value.required.every((item) => typeof item === 'string' && item.length > 0) ||
      (value.forbidden !== undefined &&
        (!Array.isArray(value.forbidden) ||
          !value.forbidden.every((item) => typeof item === 'string' && item.length > 0)))
    ) {
      throw new Error(`Task ${taskId} contains_all scorer is invalid.`);
    }
    return;
  }
  throw new Error(`Task ${taskId} uses unsupported scorer type ${value.type}.`);
}

/** Validate the frozen task set's shape without scoring any model responses. */
export function validateAnswerQualityDataset(value: unknown): AnswerQualityDataset {
  if (!isPlainObject(value)) throw new Error('Answer-quality dataset must be a JSON object.');
  if (value.schemaVersion !== 1)
    throw new Error('Unsupported answer-quality dataset schemaVersion.');
  if (!Number.isSafeInteger(value.version) || Number(value.version) < 1) {
    throw new Error('Answer-quality dataset version must be a positive integer.');
  }
  const expectedSplit = `held-out-v${value.version}`;
  if (value.split !== expectedSplit) {
    throw new Error(`Dataset version ${value.version} must use split name ${expectedSplit}.`);
  }
  assertText(value.runProfile, 'Dataset runProfile', 80);
  assertText(value.sourceModelContract, 'Dataset sourceModelContract', 200);
  if (!Array.isArray(value.tasks) || value.tasks.length < 60 || value.tasks.length > 100) {
    throw new Error('Held-out answer-quality datasets must contain 60–100 tasks.');
  }
  const ids = new Set<string>();
  const tasks: AnswerQualityTask[] = [];
  for (const rawTask of value.tasks) {
    if (!isPlainObject(rawTask)) throw new Error('Dataset contains a non-object task.');
    assertText(rawTask.id, 'Task id', 100);
    assertText(rawTask.category, `Task ${rawTask.id} category`, 80);
    assertText(rawTask.prompt, `Task ${rawTask.id} prompt`, 12_000);
    if (ids.has(rawTask.id)) throw new Error(`Dataset contains duplicate task id ${rawTask.id}.`);
    ids.add(rawTask.id);
    validateScorer(rawTask.scorer, rawTask.id);
    tasks.push(rawTask as unknown as AnswerQualityTask);
  }
  return value as unknown as AnswerQualityDataset;
}

/** Load model ids from the canonical contract, including its explicit Auto option. */
export function modelIdsFromContract(value: unknown): Set<string> {
  if (!isPlainObject(value) || !Array.isArray(value.models)) {
    throw new Error('Canonical model contract is missing its models array.');
  }
  const ids = new Set<string>();
  for (const model of value.models) {
    if (!isPlainObject(model) || typeof model.id !== 'string' || !model.id.trim()) {
      throw new Error('Canonical model contract contains a model without an id.');
    }
    ids.add(model.id);
  }
  if (isPlainObject(value.autoOption) && typeof value.autoOption.id === 'string') {
    ids.add(value.autoOption.id);
  }
  if (!ids.size) throw new Error('Canonical model contract contains no model ids.');
  return ids;
}

function normalizeText(text: string): string {
  return text.normalize('NFKC').replace(/\r\n?/g, '\n').trim();
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (isPlainObject(value)) {
    const keys = Object.keys(value).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function parseJsonResponse(response: string): unknown {
  let source = normalizeText(response);
  const fenced = source.match(/^```(?:json)?\s*\n?([\s\S]*?)\n?```$/i);
  if (fenced) source = fenced[1].trim();
  return JSON.parse(source) as unknown;
}

function scoreResponse(
  scorer: AnswerQualityScorer,
  response: string
): { pass: boolean; detail: string } {
  const normalized = normalizeText(response);
  if (scorer.type === 'exact') {
    const pass = normalized === normalizeText(scorer.expected);
    return { pass, detail: pass ? 'exact output matched' : 'exact output did not match' };
  }
  if (scorer.type === 'number') {
    if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(normalized)) {
      return { pass: false, detail: 'response was not one plain numeric value' };
    }
    const actual = Number(normalized);
    const tolerance = scorer.tolerance ?? 0;
    const pass = Number.isFinite(actual) && Math.abs(actual - scorer.expected) <= tolerance;
    return {
      pass,
      detail: pass ? 'numeric result within tolerance' : 'numeric result outside tolerance',
    };
  }
  if (scorer.type === 'json_exact') {
    try {
      const actual = parseJsonResponse(response);
      const pass = canonicalJson(actual) === canonicalJson(scorer.expected);
      return { pass, detail: pass ? 'JSON value matched exactly' : 'JSON value did not match' };
    } catch {
      return { pass: false, detail: 'response was not valid JSON' };
    }
  }
  const haystack = normalized.toLocaleLowerCase('en-US');
  const missing = scorer.required.filter(
    (phrase) => !haystack.includes(normalizeText(phrase).toLocaleLowerCase('en-US'))
  );
  const presentForbidden = (scorer.forbidden || []).filter((phrase) =>
    haystack.includes(normalizeText(phrase).toLocaleLowerCase('en-US'))
  );
  const pass = missing.length === 0 && presentForbidden.length === 0;
  if (pass) return { pass: true, detail: 'required/forbidden phrase checks passed' };
  const reasons = [
    ...(missing.length ? [`missing ${missing.length} required phrase(s)`] : []),
    ...(presentForbidden.length ? [`included ${presentForbidden.length} forbidden phrase(s)`] : []),
  ];
  return { pass: false, detail: reasons.join('; ') };
}

function validateResponseBundle(
  value: unknown,
  dataset: AnswerQualityDataset,
  allowedModelIds: ReadonlySet<string>
): AnswerQualityResponseBundle {
  if (!isPlainObject(value)) throw new Error('Response bundle must be a JSON object.');
  if (value.schemaVersion !== 1) throw new Error('Unsupported response bundle schemaVersion.');
  if (value.datasetVersion !== dataset.version || value.split !== dataset.split) {
    throw new Error('Response bundle dataset version/split does not match the frozen dataset.');
  }
  if (value.runProfile !== dataset.runProfile) {
    throw new Error(`Response bundle must use runProfile ${dataset.runProfile}.`);
  }
  const generation = value.generation;
  if (
    !isPlainObject(generation) ||
    generation.temperature !== 0 ||
    generation.maxTokens !== 512 ||
    generation.thinkingLevel !== 'MEDIUM' ||
    generation.webSearch !== false ||
    generation.historyTurns !== 0 ||
    generation.systemPromptId !== 'answer-quality-strict-v1'
  ) {
    throw new Error(
      'Response bundle generation settings do not match the frozen strict-v1 profile.'
    );
  }
  assertText(value.modelId, 'Response bundle modelId', 100);
  if (!allowedModelIds.has(value.modelId)) {
    throw new Error(
      `Unknown modelId ${JSON.stringify(value.modelId)}; use an id from packages/contracts/models.json.`
    );
  }
  assertText(value.provider, 'Response bundle provider', 100);
  assertText(value.runAt, 'Response bundle runAt', 80);
  const parsedRunAt = Date.parse(value.runAt);
  if (!Number.isFinite(parsedRunAt) || new Date(parsedRunAt).toISOString() !== value.runAt) {
    throw new Error('Response bundle runAt must be a full UTC ISO timestamp.');
  }
  if (!Array.isArray(value.answers)) throw new Error('Response bundle answers must be an array.');
  const knownTaskIds = new Set(dataset.tasks.map((task) => task.id));
  const seenTaskIds = new Set<string>();
  for (const answer of value.answers) {
    if (!isPlainObject(answer)) throw new Error('Response bundle contains a non-object answer.');
    assertText(answer.taskId, 'Answer taskId', 100);
    if (!knownTaskIds.has(answer.taskId)) throw new Error(`Unknown task id ${answer.taskId}.`);
    if (seenTaskIds.has(answer.taskId))
      throw new Error(`Duplicate response for task ${answer.taskId}.`);
    seenTaskIds.add(answer.taskId);
    if (typeof answer.response !== 'string' || answer.response.length > 100_000) {
      throw new Error(`Response for task ${answer.taskId} must be text up to 100000 characters.`);
    }
    assertText(answer.servedEngine, `Answer ${answer.taskId} servedEngine`, 200);
  }
  return value as unknown as AnswerQualityResponseBundle;
}

export function runAnswerQualityBenchmark(params: {
  dataset: AnswerQualityDataset;
  responseBundle?: unknown | null;
  allowedModelIds: ReadonlySet<string>;
  datasetSha256: string;
}): AnswerQualityReport {
  const dataset = validateAnswerQualityDataset(params.dataset);
  const base = {
    schemaVersion: 1 as const,
    split: dataset.split,
    version: dataset.version,
    datasetSha256: params.datasetSha256,
    totalTasks: dataset.tasks.length,
    notMeasured: [...notMeasured],
  };
  if (params.responseBundle == null) {
    return {
      ...base,
      status: 'unmeasured',
      modelId: null,
      provider: null,
      runAt: null,
      answeredTasks: 0,
      passedTasks: 0,
      missingTaskIds: dataset.tasks.map((task) => task.id),
      taskSuccessRate: null,
      servedEngines: [],
      results: [],
    };
  }

  const bundle = validateResponseBundle(params.responseBundle, dataset, params.allowedModelIds);
  const answerById = new Map(bundle.answers.map((answer) => [answer.taskId, answer]));
  const results: AnswerQualityCaseResult[] = [];
  for (const task of dataset.tasks) {
    const answer = answerById.get(task.id);
    if (!answer) continue;
    const scored = scoreResponse(task.scorer, answer.response);
    results.push({
      taskId: task.id,
      category: task.category,
      servedEngine: answer.servedEngine,
      pass: scored.pass,
      detail: scored.detail,
    });
  }
  const missingTaskIds = dataset.tasks
    .filter((task) => !answerById.has(task.id))
    .map((task) => task.id);
  const passedTasks = results.filter((result) => result.pass).length;
  const complete = missingTaskIds.length === 0;
  return {
    ...base,
    status: complete ? 'complete' : 'incomplete',
    modelId: bundle.modelId,
    provider: bundle.provider,
    runAt: bundle.runAt,
    answeredTasks: results.length,
    passedTasks,
    missingTaskIds,
    taskSuccessRate: complete ? passedTasks / dataset.tasks.length : null,
    servedEngines: [...new Set(results.map((result) => result.servedEngine))].sort(),
    results,
  };
}

export function formatAnswerQualityReport(report: AnswerQualityReport): string {
  const score =
    report.status === 'complete' && report.taskSuccessRate !== null
      ? `${(report.taskSuccessRate * 100).toFixed(1)}% (${report.passedTasks}/${report.totalTasks})`
      : report.status === 'incomplete'
        ? `not measured — incomplete bundle (${report.answeredTasks}/${report.totalTasks} answers)`
        : 'not measured';
  const lines = [
    `answer-quality benchmark ${report.split} v${report.version}`,
    `status: ${report.status}`,
    `task success: ${score}`,
    `answers: ${report.answeredTasks}/${report.totalTasks}; passed: ${report.passedTasks}`,
    ...(report.modelId ? [`model contract id: ${report.modelId}`] : []),
    ...(report.provider ? [`provider: ${report.provider}`] : []),
    ...(report.runAt ? [`run at: ${report.runAt}`] : []),
    ...(report.servedEngines.length
      ? [`served engine(s): ${report.servedEngines.join(', ')}`]
      : []),
    `dataset SHA-256: ${report.datasetSha256}`,
  ];
  if (report.status === 'incomplete') {
    lines.push(`missing task ids: ${report.missingTaskIds.join(', ')}`);
  }
  lines.push('', 'not measured by this benchmark:');
  for (const item of report.notMeasured) lines.push(`  - ${item}`);
  return lines.join('\n');
}
