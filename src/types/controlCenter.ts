// বাংলা মন্তব্য: স্টুডিও কন্ট্রাক্ট সারফেস (`src/contracts.ts`) রি-এক্সপোর্ট এবং স্টেপ-আপ ও টপোলজি অ্যাকশন টাইপস।
import type { GatewayTrafficPoint, SafetyGateContext as BaseSafetyGateContext } from '../contracts';
import type {
  TopologyActionId,
  TopologyActionMode,
  TopologyActionRisk,
} from '../shared/topologyActions';

export * from '../contracts';

// বাংলা মন্তব্য: #1088 mirror sync-এ স্পেক থেকে GatewayTrafficSummary সরানো হয়েছে,
// কিন্তু পাবলিক স্টুডিও-র service/store এখনো এই টাইপ ব্যবহার করে — তাই কনট্রাক্ট
// সারফেসের বাইরে এখানে রাখা হলো (shape পুরনো generated টাইপের অনুরূপ)।
export interface GatewayTrafficSummary {
  rpm: number | null;
  avgLatencyMs: number | null;
  errorRatePercent: number | null;
  totalRequests: number | null;
  history: GatewayTrafficPoint[];
}

export interface SafetyGateContext extends BaseSafetyGateContext {
  stepUpToken?: string;
  operatorReason?: string;
}

export type AdminStepUpMethod = 'totp' | 'passkey';

export interface AdminStepUpSession {
  token: string;
  actor: string;
  method: AdminStepUpMethod;
  issuedAt: string;
  expiresAt: string;
  ttlSeconds: number;
}

export interface TopologyActionRequest {
  nodeId: string;
  nodeLabel?: string;
  actionId: TopologyActionId;
  reason?: string;
  targetUrl?: string;
  actor?: string;
}

export interface TopologyNodeAuditEvent {
  id: string;
  nodeId: string;
  actionId: TopologyActionId;
  risk: TopologyActionRisk;
  outcome: 'executed' | 'queued' | 'failed';
  actor: string;
  reason?: string;
  message: string;
  latencyMs?: number;
  createdAt: string;
}

export interface TopologyActionResponse {
  success: boolean;
  outcome: 'executed' | 'queued' | 'failed';
  mode: TopologyActionMode;
  nodeId: string;
  actionId: TopologyActionId;
  message: string;
  latencyMs?: number;
  httpStatus?: number;
  probeStatus?: 'healthy' | 'degraded' | 'offline';
  event: TopologyNodeAuditEvent;
}
