/**
 * বাংলা মন্তব্য: W3 হার্ড-কাট — `/api/user/team/*` এর ক্যানোনিক্যাল উৎস এখন `supremeai-core-edge`।
 * এখানে কেবল সেশন/UUID যাচাই ও প্রাইভেট এজ গেটওয়ে রিলে রাখা হয়েছে।
 */

import {
  relayUuidSessionViaEdgeGateway,
  type UpstreamSessionVerification,
} from './edgeHelpers';

export type TeamRole = 'Owner' | 'Developer' | 'Reviewer' | 'Viewer';
export type MemberRole = Exclude<TeamRole, 'Owner'>;

export interface TeamMemberDto {
  id: string;
  name: string;
  email: string;
  avatar: string;
  role: TeamRole;
  joinedDate: string;
  twoFactorEnabled: boolean;
  status: 'active' | 'invited';
}

export interface TeamDeps {
  fetchImpl?: typeof fetch;
  verify: (request: Request) => Promise<UpstreamSessionVerification>;
}

export const MAX_SEATS = 10;

export function handleUserTeamRequest(
  request: Request,
  env: Record<string, string | undefined> | undefined,
  deps: TeamDeps
): Promise<Response> {
  return relayUuidSessionViaEdgeGateway(request, env, deps, 'Sign in to manage your team.');
}
