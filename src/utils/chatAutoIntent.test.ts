import { describe, it, expect } from 'vitest';
import {
  resolveAutoModel,
  resolveAutoGroundingDocs,
  parseSmartIntent,
  resolveThinkingParams,
} from './chatAutoIntent';
import { SUPREMEAI_MODELS } from '../data/models';
import { KnowledgeDoc, PlatformConfig } from '../types';

const DEFAULT_FALLBACK = SUPREMEAI_MODELS[1]; // supreme-core

const ATTACHMENT = {
  name: 'arch.png',
  mimeType: 'image/png',
  data: 'data:image/png;base64,abc',
};

describe('chatAutoIntent', () => {
  describe('resolveAutoModel', () => {
    it('routes attachment turns to the reasoning/deep tier', () => {
      const result = resolveAutoModel({
        promptText: 'Analyze this diagram',
        attachment: ATTACHMENT,
        models: SUPREMEAI_MODELS,
        fallbackModel: DEFAULT_FALLBACK,
      });
      expect(result.id).toBe('supreme-reason');
    });

    it('routes short everyday queries to supreme-spark and long prompts to supreme-core', () => {
      const shortPrompt = resolveAutoModel({
        promptText: 'Explain what a closure is in simple terms.',
        models: SUPREMEAI_MODELS,
        fallbackModel: DEFAULT_FALLBACK,
      });
      expect(shortPrompt.id).toBe('supreme-spark');

      const longPrompt = resolveAutoModel({
        promptText: 'Summarize the following operational checklist carefully. '.repeat(8),
        models: SUPREMEAI_MODELS,
        fallbackModel: DEFAULT_FALLBACK,
      });
      expect(longPrompt.id).toBe('supreme-core');
    });

    it('respects platform model policies for non-admin users', () => {
      const config: PlatformConfig = {
        maintenanceMode: false,
        maintenanceMessage: '',
        announcementBanner: { active: false, message: '', level: 'info' },
        allowNewSignups: true,
        defaultModelId: 'supreme-core',
        featureFlags: {},
        modelPolicies: {
          'supreme-reason': { enabled: true, minTier: 'Enterprise' },
          'supreme-deep': { enabled: false, minTier: 'Free' },
        },
      };

      const freeUser = resolveAutoModel({
        promptText: 'Look at this architecture diagram',
        attachment: ATTACHMENT,
        models: SUPREMEAI_MODELS,
        platformConfig: config,
        userTier: 'Free',
        currentRole: 'user',
        fallbackModel: DEFAULT_FALLBACK,
      });
      expect(freeUser.id).toBe('supreme-core');

      const adminUser = resolveAutoModel({
        promptText: 'Look at this architecture diagram',
        attachment: ATTACHMENT,
        models: SUPREMEAI_MODELS,
        platformConfig: config,
        userTier: 'Free',
        currentRole: 'admin',
        fallbackModel: DEFAULT_FALLBACK,
      });
      expect(adminUser.id).toBe('supreme-reason');
    });
  });

  describe('resolveAutoGroundingDocs', () => {
    const sampleDocs: KnowledgeDoc[] = [
      {
        id: 'doc-1',
        title: 'API Authentication Spec',
        type: 'markdown',
        sizeBytes: 2048,
        tokenCount: 512,
        chunkCount: 8,
        status: 'indexed',
        lastIndexed: '2026-01-01',
        isGroundingActive: false,
        contentPreview: 'OAuth & Bearer token spec',
      },
      {
        id: 'doc-2',
        title: 'Pricing Playbook',
        type: 'pdf',
        sizeBytes: 1024,
        tokenCount: 256,
        chunkCount: 5,
        status: 'indexed',
        lastIndexed: '2026-01-02',
        isGroundingActive: false,
        contentPreview: 'Enterprise discounts & tiers',
      },
    ];

    it('prioritizes explicitly active grounding docs', () => {
      const docs = [{ ...sampleDocs[0], isGroundingActive: true }, sampleDocs[1]];
      const selected = resolveAutoGroundingDocs('hello', docs, false);
      expect(selected).toHaveLength(1);
      expect(selected[0].id).toBe('doc-1');
    });

    it('matches knowledge documents mentioned by title in the prompt', () => {
      const selected = resolveAutoGroundingDocs(
        'Check our Pricing Playbook for enterprise discounts',
        sampleDocs,
        true
      );
      expect(selected).toHaveLength(1);
      expect(selected[0].id).toBe('doc-2');
    });

    it('attaches docs on explicit RAG / uploaded document references when enabled', () => {
      const selected = resolveAutoGroundingDocs(
        'Answer this from my uploaded doc and knowledge base',
        sampleDocs,
        true
      );
      expect(selected).toHaveLength(2);
    });

    it('returns empty array when nothing matches and no docs are active', () => {
      const selected = resolveAutoGroundingDocs('Write a poem about clouds', sampleDocs, true);
      expect(selected).toHaveLength(0);
    });
  });

  describe('parseSmartIntent', () => {
    const docs: KnowledgeDoc[] = [
      {
        id: 'doc-rag-1',
        title: 'SupremeAI Security Architecture',
        type: 'markdown',
        sizeBytes: 4096,
        tokenCount: 800,
        chunkCount: 12,
        status: 'indexed',
        lastIndexed: '2026-05-01',
        isGroundingActive: false,
        contentPreview: 'Zero-trust gateway HMAC signing and RBAC rules',
      },
    ];

    it('auto-enables RAG on topic/title match without any manual toggle', () => {
      const res = parseSmartIntent({
        promptText: 'Summarize SupremeAI Security Architecture from docs',
        knowledgeDocs: docs,
        enableKnowledgeGroundingPref: true,
      });
      expect(res.enableRag).toBe(true);
      expect(res.matchedDocs).toHaveLength(1);
      expect(res.matchedDocs[0].id).toBe('doc-rag-1');
    });

    it('detects explicitly named project runtimes without enabling the builder locally', () => {
      const php = parseSmartIntent({ promptText: 'create a php project', knowledgeDocs: docs });
      expect(php.projectRuntimeHint).toBe('php');
      expect(php.enableProjectBuilder).toBe(false);
      expect(php.enableLiveArtifactSync).toBe(false);

      expect(
        parseSmartIntent({ promptText: 'Build a python Flask script' }).projectRuntimeHint
      ).toBe('python');
      expect(
        parseSmartIntent({ promptText: 'Build a node.js express API' }).projectRuntimeHint
      ).toBe('node');
      expect(
        parseSmartIntent({ promptText: 'Create a React task manager app' }).projectRuntimeHint
      ).toBe('react');
    });

    it('keeps intent-bearing flags neutral for the semantic analyzer to decide', () => {
      for (const promptText of [
        'Return only valid JSON with today latest price',
        'What is the latest news and weather in Dhaka today?',
        'Do deep research on WebAssembly vs containers in 2026',
        'Build a calculator app',
        'আজকের আবহাওয়ার সর্বশেষ খবর কী?',
      ]) {
        const res = parseSmartIntent({ promptText });
        expect(res.enableJsonOutput).toBe(false);
        expect(res.enableSearchGrounding).toBe(false);
        expect(res.enableDeepResearch).toBe(false);
        expect(res.enableProjectBuilder).toBe(false);
      }
    });

    it('uses deterministic thinking/model defaults from length and attachments only', () => {
      const short = parseSmartIntent({ promptText: 'What is HTTP 200?' });
      expect(short.recommendedThinkingLevel).toBe('LOW');
      expect(short.recommendedModelId).toBe('supreme-spark');

      const long = parseSmartIntent({ promptText: 'Explain '.repeat(30) });
      expect(long.recommendedThinkingLevel).toBe('MEDIUM');

      const withAttachment = parseSmartIntent({
        promptText: 'Inspect this screenshot',
        attachment: ATTACHMENT,
      });
      expect(withAttachment.recommendedThinkingLevel).toBe('MEDIUM');
    });
  });

  describe('resolveThinkingParams', () => {
    it('maps LOW/MEDIUM/HIGH/XHIGH to gateway reasoning_effort and low-latency budgets', () => {
      expect(resolveThinkingParams('LOW')).toEqual({
        thinkingLevel: 'LOW',
        reasoningEffort: 'low',
        defaultThinkingBudget: 0,
        highThinkingEnabled: false,
      });
      expect(resolveThinkingParams('MEDIUM')).toEqual({
        thinkingLevel: 'MEDIUM',
        reasoningEffort: 'medium',
        defaultThinkingBudget: 2048,
        highThinkingEnabled: false,
      });
      expect(resolveThinkingParams('HIGH')).toEqual({
        thinkingLevel: 'HIGH',
        reasoningEffort: 'high',
        defaultThinkingBudget: 8192,
        highThinkingEnabled: true,
      });
      expect(resolveThinkingParams('XHIGH')).toEqual({
        thinkingLevel: 'XHIGH',
        reasoningEffort: 'high',
        defaultThinkingBudget: 16384,
        highThinkingEnabled: true,
      });
    });
  });
});
