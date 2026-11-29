/**
 * বাংলা মন্তব্য: W3 হার্ড-কাট — `/api/user/memories/*` এর ক্যানোনিক্যাল উৎস এখন `supremeai-core-edge`।
 * এখানে কেবল সেশন/UUID যাচাই ও প্রাইভেট এজ গেটওয়ে রিলে রাখা হয়েছে।
 */

import {
  relayUuidSessionViaEdgeGateway,
  type UpstreamSessionVerification,
} from './edgeHelpers';

export type MemoryKind = 'fact' | 'decision' | 'task' | 'preference' | 'contact' | 'doc_chunk';
export type MemoryStatus = 'candidate' | 'confirmed';

export interface UserMemoryDto {
  id: string;
  content: string;
  kind: MemoryKind;
  source: string;
  sourceRef: string | null;
  createdBy: string;
  status: MemoryStatus;
  createdAt: string;
  updatedAt: string;
}

export interface MemoryDeps {
  fetchImpl?: typeof fetch;
  verify: (request: Request) => Promise<UpstreamSessionVerification>;
}

export function handleUserMemoriesRequest(
  request: Request,
  env: Record<string, string | undefined> | undefined,
  deps: MemoryDeps
): Promise<Response> {
  return relayUuidSessionViaEdgeGateway(request, env, deps, 'Sign in to access AI Memory.');
}
