// বাংলা মন্তব্য: VS Code এক্সটেনশন রানটাইম ও Node টেস্ট উভয় পরিবেশে নিরাপদ ডায়াগনস্টিক লগার।

export function formatDiagError(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

export function isAbortLikeError(err: unknown): boolean {
  if (!err) return false;
  if (err instanceof Error && (err.name === 'AbortError' || /abort/i.test(err.message))) {
    return true;
  }
  return false;
}

export function warnVsix(scope: string, message: string, err?: unknown): void {
  if (err !== undefined && isAbortLikeError(err)) return;
  const detail = err !== undefined ? `: ${formatDiagError(err)}` : '';
  console.warn(`[supremeai-vsix:${scope}] ${message}${detail}`);
}

export function reportSettledRejections(
  scope: string,
  operation: string,
  results: readonly PromiseSettledResult<unknown>[]
): void {
  const rejected = results.filter(
    (r): r is PromiseRejectedResult => r.status === 'rejected'
  );
  if (rejected.length > 0) {
    warnVsix(
      scope,
      `${operation} had ${rejected.length}/${results.length} rejected task(s)`,
      rejected[0].reason
    );
  }
}
