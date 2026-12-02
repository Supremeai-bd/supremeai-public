import { logger } from './logger';

// বাংলা মন্তব্য: Promise.allSettled-এর রিজেক্টেড প্রমিসগুলো যেন নীরবে হারিয়ে না যায়, সেজন্য কেন্দ্রীয় ডায়াগনস্টিক রিপোর্টার।
export function logSettledRejections(
  scope: string,
  results: readonly PromiseSettledResult<unknown>[]
): void {
  const rejected = results.filter(
    (entry): entry is PromiseRejectedResult => entry.status === 'rejected'
  );
  if (rejected.length > 0) {
    logger.debug(
      `${scope}: ${rejected.length}/${results.length} parallel task(s) rejected`,
      rejected[0].reason
    );
  }
}
