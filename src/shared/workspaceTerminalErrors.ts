import { KnownThreatUrlError } from './urlThreatFeed';

export function getKnownThreatUrlCommandFailure(error: unknown): {
  body: { exitCode: 1; stderr: string; code: 'known_threat_url' };
  status: 403;
} | null {
  if (!(error instanceof KnownThreatUrlError)) return null;
  return {
    body: { exitCode: 1, stderr: error.message, code: error.code },
    status: 403,
  };
}
