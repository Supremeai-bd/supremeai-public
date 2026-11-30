/**
 * বাংলা মন্তব্য: `supremeai-core-edge` (`/api/admin/*` ও `/api/packages`) জেসন ওয়্যার কন্ট্রাক্টের
 * একীভূত ক্লায়েন্ট TypeScript DTO সংজ্ঞা (Batch 5 — P1)।
 */

type IdentityFlags = { isOwner: boolean; isSelf: boolean };

export type TeamRole = 'admin' | 'user';
export type TeamStatus = 'active' | 'invited' | 'suspended';
export type TeamMember = IdentityFlags & {
  id: string;
  name: string;
  email: string;
  provider: string;
  role: TeamRole;
  status: TeamStatus;
  lastSignInAt: string | null;
  createdAt: string | null;
};
export type TeamSummary = Record<'total' | 'admins' | 'users' | 'invited' | 'suspended', number>;

export type SessionClient = 'studio-server' | 'cli' | 'browser' | 'unknown';
export type AdminSession = {
  id: string;
  client: SessionClient;
  current: boolean;
  mfa: boolean;
  ip: string | null;
  device: string | null;
  createdAt: string;
  lastActiveAt: string;
};
export type AdminSessionUser = IdentityFlags & {
  userId: string;
  email: string;
  sessions: AdminSession[];
};
export type AdminSessionsState = {
  summary: Record<'liveSessions' | 'usersOnline' | 'pendingCleanup', number>;
  users: AdminSessionUser[];
};

export type BackupHealth = 'ok' | 'stale' | 'failing' | 'never' | 'not-deployed';
export type BackupArtifact = {
  id: number;
  runId: number | null;
  sizeBytes: number;
  commit: string | null;
  createdAt: string;
  expiresAt: string | null;
};
export type BackupRun = {
  id: number;
  event: string;
  url: string;
  status: string;
  conclusion: string | null;
  createdAt: string;
};
export type BackupState = {
  workflowUrl: string;
  schedule: string;
  encryption: string;
  retentionDays: number;
  health: BackupHealth;
  lastSuccessAt: string | null;
  lastRun: BackupRun | null;
  backups: BackupArtifact[];
};

export type AlertSeverity = 'info' | 'warning' | 'critical';
export type AlertChannelKind = 'telegram' | 'discord' | 'slack' | 'webhook';
export type AlertChannel = {
  id: string;
  label: string;
  kind: AlertChannelKind;
  enabled: boolean;
  minSeverity: AlertSeverity;
  lastStatus: 'ok' | 'failed' | 'untested';
  targetHint: string | null;
  lastSentAt: string | null;
  lastError: string | null;
};
export type AlertEvent = {
  id: string;
  source: string;
  title: string;
  severity: AlertSeverity;
  body: string | null;
  createdAt: string;
  delivered: number;
  failed: number;
  acknowledgedBy: string | null;
  acknowledgedAt: string | null;
};
export type AlertsState = { events: AlertEvent[]; channels: AlertChannel[] };
export type AlertChannelSecret = { url?: string; chatId?: string; botToken?: string };
export type ChannelSaveResult = {
  verification?: { ok: boolean; error?: string };
  channel: AlertChannel | null;
};

export type FinOpsLimitKey = 'userDailyTokens' | 'userRpm' | 'globalDailyTokens';
export type FinOpsSettings = Record<FinOpsLimitKey, number> & {
  enforce: boolean;
  updatedAt: string | null;
  updatedBy: string | null;
};
export type FinOpsUsage = {
  date: string;
  available: boolean;
  globalTokens: number;
  topUsers: Array<{ tokens: number; userId: string }>;
};
export type FinOpsState = { usage: FinOpsUsage; settings: FinOpsSettings };
export type FinOpsPatch = Partial<Pick<FinOpsSettings, 'enforce' | FinOpsLimitKey>>;

export type ModelRouterProvider = {
  id: string;
  latencyMs: number;
  status: string;
  models: string[];
};
export type ModelRouterOverride = {
  model: string;
  provider: string;
  remainingRequests: number;
  setAt: string | null;
  setBy: string | null;
};
export type ModelRouterState = {
  providersError?: string;
  fallbackChain: string[];
  providers: ModelRouterProvider[];
  override: ModelRouterOverride | null;
};

export type PackageKind = 'plan' | 'topup';
export type BillingPeriod = 'one_time' | 'monthly' | 'yearly';
export type CreditPackage = {
  id: string;
  name: string;
  kind: PackageKind;
  billingPeriod: BillingPeriod;
  credits: number;
  priceUsd: number;
  sortOrder: number;
  active: boolean;
  badge: string | null;
  description: string | null;
  updatedAt: string | null;
};
export type CreditPackageInput = Pick<
  CreditPackage,
  'kind' | 'name' | 'credits' | 'priceUsd' | 'billingPeriod'
> &
  Partial<Pick<CreditPackage, 'description' | 'badge' | 'sortOrder' | 'active'>>;
