export {
  resolveThinkingLevel,
  resolveReasoningEffort,
  resolveServerAutoModel,
  sanitizeAutoModelIntentHint,
  resolveBrandEngineProfile,
  resolveUpstreamEngine,
  resolveUpstreamGeminiModel,
  UNMAPPED_BRAND_ENGINE,
  isUnmappedBrandEngine,
  buildRouteProvenance,
  extractTextFromMessageContent,
  messageHasVisionOrAttachment,
  messageHasActualImage,
  buildGeminiPartsFromMessage,
  buildGeminiGenerateConfig,
  countImagesInMessages,
  buildOpenAiVisionMessages,
} from './promptBuilder';
export type {
  ChatAttachment,
  ChatContentPart,
  ChatInlinePart,
  IncomingChatMessage,
  MaybeMessage,
  OpenAiVisionContent,
  OpenAiVisionMessage,
  VisionTokenUsage,
  GeminiStreamChunkLike,
  BrandEngineProfile,
  AutoModelIntentHint,
} from './promptBuilder';
export { extractGeminiUsageForLedger, collectGroundingSourcesAndUsage } from './usageLedger';
export { extractSdkErrorMetadata } from './responseParser';
export {
  visionCooldownRegistry,
  writeVisionSseHeaders,
  runOpenAiCompatibleVisionRequest,
  executeFreeVisionCascade,
} from './client';
export type { ClassifiedVisionError } from '../../shared/visionRouting';
