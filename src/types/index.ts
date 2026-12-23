export type UserRole = 'admin' | 'user';

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  avatar?: string;
  isAdminEligible: boolean;
  isDeveloperEligible?: boolean;
  adminUserId?: string;
  rbacRole?: 'admin' | 'super_admin' | 'developer' | 'user';
  role: UserRole;
  plan: 'Free' | 'Pro' | 'Enterprise';
  createdAt: string;
}

export interface TrustedBrowserInfo {
  isTrusted: boolean;
  trustedUntil: number | null;
  daysRemaining: number;
  authorizedAt: number | null;
  userAgent?: string;
}

export interface ChatAttachment {
  name: string;
  mimeType: string;
  data: string; // base64 or URL
  /** বাংলা মন্তব্য: PDF, DOCX, XLSX, CSV বা ZIP ফাইল থেকে ক্লায়েন্টে এক্সট্রাক্ট করা স্ট্রাকচার্ড টেক্সট/টেবিল */
  extractedText?: string;
  /**
   * বাংলা মন্তব্য: আপলোডের সময়ই ছবির পিক্সেল থেকে মাপা তথ্য (রঙ/উজ্জ্বলতা/কনট্রাস্ট/
   * প্রান্ত-ঘনত্ব/সম্ভাব্য ধরন)। এখানে রাখার কারণ — ওই মুহূর্তে ছবি ইতিমধ্যেই ডিকোড করা
   * (canvas warm), তাই মেসেজ পাঠানোর পথে কোনো অতিরিক্ত ডিকোড/দেরি লাগে না।
   */
  visualFacts?: string;
}

export interface BrowserNavigationMetadata {
  url: string;
  hostname: string;
  title?: string;
  statusCode?: number | null;
  isAuthWalled?: boolean;
  proxyStatus?: 'loaded' | 'blocked' | 'error' | 'loading';
  textPreview?: string;
}

export interface GroundingSource {
  title: string;
  uri: string;
}

export interface TokenUsageSummary {
  promptTokens: number;
  candidateTokens: number;
  totalTokens: number;
  thoughtTokens?: number;
}

export interface AgentExecutionStep {
  id: string;
  label: string;
  tool: string;
  status: 'running' | 'done' | 'error';
  detail?: string;
  durationMs?: number;
}

export type WorkbenchThinkingLevel = 'LOW' | 'MEDIUM' | 'HIGH' | 'XHIGH';

export interface ChatRouteMeta {
  provider?: string;
  poolType?: 'api-pool' | 'webhook' | 'local';
  engine?: string;
  badge?: string;
  servedModel?: string;
  /** বাংলা মন্তব্য: ব্যবহারকারী যে brand বেছে নিয়েছিল — `servedModel` এখন আসল engine,
   *  তাই "Spark বেছেছিলাম, flash চলল" কথাটা UI সৎভাবে দেখাতে পারে। */
  requestedBrand?: string;
  firstTokenMs?: number;
  thinkingLevel?: WorkbenchThinkingLevel;
  reasoningEffort?: 'low' | 'medium' | 'high';
}

export interface WorkbenchRunSettings {
  thinkingLevel: WorkbenchThinkingLevel;
  enableSearchGrounding: boolean;
  responseMimeType: 'text/plain' | 'application/json';
  jsonSchemaText: string;
  agentLoopEnabled: boolean;
  moaVerify?: boolean;
  thinkingMode?: 'auto' | 'manual';
  searchMode?: 'auto' | 'manual';
}

export type { ClassifiedVisionError, VisionErrorCategory } from '../shared/visionRouting';

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  timestamp: number;
  model?: string;
  roleName?: string;
  attachment?: ChatAttachment;
  attachments?: ChatAttachment[];
  researchReport?: import('../services/researchService').ResearchReport;
  browserNavigation?: BrowserNavigationMetadata;
  groundingSources?: GroundingSource[];
  tokenUsage?: TokenUsageSummary;
  agentSteps?: AgentExecutionStep[];
  routeMeta?: ChatRouteMeta;
  /** Tracks whether a long-running assistant turn finished or stopped early. */
  completionStatus?: 'complete' | 'truncated' | 'stopped' | 'interrupted';
  /** Short diagnostic reason when completionStatus is 'interrupted'. */
  interruptedReason?: string;
  /** Number of seamless continuation passes appended to this message. */
  continuationCount?: number;
}

export interface ChatSession {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  model: string;
  roleId: string;
  customSystemInstruction?: string;
  messages: ChatMessage[];
  projectId?: string;
  parentSessionId?: string;
  isPinned?: boolean;
}

export interface RolePersona {
  id: string;
  name: string;
  badge: string;
  tagline: string;
  description: string;
  systemInstruction: string;
  suggestedModel: string;
  quickPrompts: string[];
}

export interface ModelDetail {
  id: string;
  name: string;
  alias: string;
  badge: string;
  tagline: string;
  description: string;
  idealFor: string;
  latencyRating: 'Ultra-Fast' | 'Balanced' | 'Deep-Compute';
  contextTokens: string;
  reasoningCapability: 'Standard' | 'High' | 'Extreme';
  tier: 'standard' | 'advanced';
}

export type ProjectBuildStatus = 'passing' | 'failing' | 'building' | 'unknown';

export interface UserProject {
  id: string;
  name: string;
  repoUrl: string;
  branch: string;
  description: string;
  language: string;
  /** বাংলা মন্তব্য: GitHub থেকে পাওয়া ভাষার শতাংশ (TypeScript 92%, CSS 8%) — শুধু নাম নয়। */
  languageShares?: Array<{ language: string; percent: number }>;
  stars: number;
  lastSynced: number;
  aiReviewStatus: 'idle' | 'reviewed' | 'pending';
  buildStatus?: ProjectBuildStatus;
  buildUrl?: string;
  lastBuildCheckedAt?: number;
  forkedFrom?: string;
}

export interface PluginItem {
  id: string;
  name: string;
  tagline: string;
  description: string;
  category: 'developer' | 'ai-grounding' | 'productivity' | 'security';
  isEnabled: boolean;
  version: string;
  author: string;
}

export type WorkspaceContentLayout = 'compact' | 'fluid' | 'maximized';
export type AppLanguage =
  'en' | 'bn' | 'es' | 'fr' | 'ar' | 'hi' | 'zh' | 'ja' | 'de' | 'pt' | (string & {});

export interface UserAccountSettings {
  name: string;
  email: string;
  role: UserRole;
  plan: 'Pro' | 'Free' | 'Enterprise';
  monthlyTokensUsed: number;
  monthlyTokensLimit: number;
  streamResponses: boolean;
  defaultModel: string;
  language?: AppLanguage;
  layoutMode?: 'sidebar-focus' | 'classic';
  contentLayout?: WorkspaceContentLayout;
  autoModelRouting?: boolean;
  enableKnowledgeGrounding?: boolean;
  showWorkspaceTips?: boolean;
  customInstructions?: string;
  temperature?: number;
  topP?: number;
  maxTokens?: number;
  thinkingBudget?: number;
}

export type { CustomerRecord } from '../contracts';

export interface McpServiceLog {
  id: string;
  timestamp: string;
  level: 'INFO' | 'WARN' | 'ERROR';
  message: string;
  details?: string;
  stackTrace?: string;
}

export interface McpTowerService {
  id: string;
  name: string;
  displayName: string;
  category: 'core' | 'ai' | 'integration' | 'telemetry';
  port: number;
  status: 'healthy' | 'degraded' | 'unhealthy' | 'rebooting';
  uptime: string;
  latencyMs: number;
  /** null = মাপা হয়নি (রিমোট সার্ভিস; edge থেকে CPU মাপা যায় না) */
  cpuPercent: number | null;
  /** null = মাপা হয়নি */
  memoryMb: number | null;
  lastChecked: string;
  version: string;
  endpoint: string;
  errorCount: number;
  logs: McpServiceLog[];
  // Live Tower telemetry (optional, honest)
  deployStatus?: string;
  monthlyBuildMinutes?: number;
  freeLimitRemainingMinutes?: number;
  freeLimitExhausted?: boolean;
  deployAgeDays?: number;
  commitSha?: string;
  freshness?: 'live-current' | 'live-stale' | 'deploying' | 'failed';
}

// --- Customer Workspace Expansion Types ---

export type AiProviderId =
  | 'supremeai'
  | 'google_ai_studio'
  | 'vertex_ai'
  | 'openai'
  | 'anthropic'
  | 'groq'
  | 'deepseek'
  | 'mistral';

export type ApiKeyType =
  | 'unified'
  | 'vision'
  | 'task-coding'
  | 'task-chat'
  | 'task-audit-lowtoken'
  | 'train';

export interface ApiKeyItem {
  id: string;
  name: string;
  provider?: AiProviderId | string;
  /** Server-declared typed key preset (#2596 E3); omitted when server does not report one. */
  keyType?: ApiKeyType;
  keyPrefix: string;
  secretMasked: string;
  createdAt: string;
  lastUsed: string;
  rateLimitRpm: number;
  status: 'active' | 'revoked' | 'expired' | 'unsupported';
  expiresAt?: number | null;
  hasSecret?: boolean;
  healthStatus?: 'healthy' | 'degraded' | 'unhealthy' | 'untested';
  lastChecked?: string;
  permissions: ('chat:write' | 'models:read' | 'knowledge:read' | 'agents:invoke')[];
}

export interface GatewayProviderLatency {
  provider: string;
  displayName: string;
  avgLatencyMs: number;
  p95LatencyMs: number;
  /** বাংলা মন্তব্য: মাপা সফলতার হার; কোনো নমুনা নেই = `null` (100% দাবি নয়)। */
  successRate: number | null;
  sampleCount: number;
  provenance?: string;
  status: 'healthy' | 'degraded' | 'unhealthy';
  updatedAt: string;
}

export interface WebhookItem {
  id: string;
  name: string;
  url: string;
  events: string[];
  secret: string;
  active: boolean;
  lastTriggered: string;
  failureCount: number;
}

export interface KnowledgeDoc {
  id: string;
  title: string;
  type: 'pdf' | 'markdown' | 'code' | 'url';
  sizeBytes: number;
  tokenCount: number;
  chunkCount: number;
  status: 'indexed' | 'indexing' | 'error';
  lastIndexed: string;
  isGroundingActive: boolean;
  contentPreview: string;
}

export interface TeamMember {
  id: string;
  name: string;
  email: string;
  avatar: string;
  role: 'Owner' | 'Developer' | 'Reviewer' | 'Viewer';
  joinedDate: string;
  twoFactorEnabled: boolean;
  status: 'active' | 'invited';
}

export interface BillingInvoice {
  id: string;
  invoiceNumber: string;
  date: string;
  amountUsd: number;
  status: 'paid' | 'pending' | 'failed';
  planName: string;
  pdfDownloadUrl?: string;
}

// --- Admin Studio Expansion Types ---

export interface SwarmWorker {
  id: string;
  name: string;
  type: 'solver' | 'verifier' | 'ecosystem-scout' | 'rules-breaker';
  status: 'active' | 'idle' | 'paused' | 'error';
  currentTask: string;
  currentIssueOrPr: string;
  processedCount: number;
  successRate: number;
  cpuPercent: number;
  memoryMb: number;
  uptime: string;
  logs: string[];
}

export interface TaskQueueJob {
  id: string;
  queueName: 'ai-reasoning' | 'github-sync' | 'code-audit' | 'vector-embedding';
  taskType: string;
  payloadSummary: string;
  status: 'active' | 'waiting' | 'completed' | 'failed' | 'dlq';
  attempts: number;
  maxAttempts: number;
  latencyMs: number;
  createdAt: string;
  errorDetails?: string;
}

export interface SchemaParityTable {
  id: string;
  tableName: string;
  localColumns: number;
  stagingColumns: number;
  prodColumns: number;
  driftDetected: boolean;
  driftSummary?: string;
  rlsEnabled: boolean;
  lastMigrated: string;
}

export interface LlmGatewayRoute {
  id: string;
  modelId: string;
  displayName: string;
  primaryProvider: string;
  fallbackProvider: string;
  currentLatencyMs: number;
  errorRatePercent: number;
  requestsPerMin: number;
  costPer1MIn: number;
  costPer1MOut: number;
  customerPricePer1M: number;
  autoFailoverActive: boolean;
}

export interface SecurityEventLog {
  id: string;
  timestamp: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  category: 'prompt_injection' | 'rate_limit_exceeded' | 'suspicious_ip' | 'token_spike';
  sourceIp: string;
  customerEmail: string;
  description: string;
  blocked: boolean;
}

export interface SystemAuditRecord {
  id: string;
  timestamp: string;
  actor: string;
  action: string;
  resource: string;
  details: string;
  ipAddress: string;
}

export interface FeatureFlagItem {
  key: string;
  name: string;
  description: string;
  enabled: boolean;
  category: 'models' | 'multimodal' | 'agents' | 'security' | 'infra';
}

export interface ProviderKeyItem {
  id: string;
  provider: AiProviderId | string;
  displayName: string;
  maskedKey: string;
  status: 'healthy' | 'degraded' | 'unhealthy' | 'untested';
  latencyMs: number;
  avgLatencyMs?: number;
  p95LatencyMs?: number;
  priority: number;
  lastChecked: string;
  rateLimitTpm: string;
  infisicalPath?: string;
  infisicalEnv?: 'prod' | 'staging' | 'dev';
  vaultVersion?: number;
  region?: string;
}

export interface InfisicalVaultKeyLatency {
  id: string;
  secretName: string;
  infisicalPath: string;
  environment: 'prod' | 'staging' | 'dev';
  provider: string;
  providerDisplayName: string;
  maskedKey: string;
  version: number;
  status: 'healthy' | 'degraded' | 'unhealthy' | 'untested';
  latencyMs: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
  lastChecked: string;
  lastSyncedAt: string;
}

export interface PromptTemplateItem {
  id: string;
  title: string;
  category: 'code' | 'architecture' | 'security' | 'review' | 'general' | 'writing' | 'research';
  description: string;
  template: string;
  tags: string[];
}

export interface WebhookDeliveryLog {
  id: string;
  webhookId: string;
  eventType: string;
  timestamp: string;
  statusCode: number;
  latencyMs: number;
  payloadJson: string;
  success: boolean;
}

export type PlanTier = 'Free' | 'Pro' | 'Enterprise';

export interface AnnouncementBanner {
  active: boolean;
  message: string;
  level: 'info' | 'warning' | 'critical';
}

export interface ModelPolicy {
  enabled: boolean;
  minTier: PlanTier;
}

export interface PlatformConfig {
  maintenanceMode: boolean;
  maintenanceMessage: string;
  announcementBanner: AnnouncementBanner;
  allowNewSignups: boolean;
  defaultModelId: string;
  featureFlags: Record<string, boolean>;
  modelPolicies: Record<string, ModelPolicy>;
}

export interface BlockedIpRecord {
  ip: string;
  reason: string;
  date: string;
}
