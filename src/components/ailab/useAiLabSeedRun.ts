import { useEffect, useRef } from 'react';

// বাংলা মন্তব্য: chat থেকে AI Lab panel-এ seed এলে nonce অনুযায়ী একবারই run হয় —
// একই seed বারবার run হয় না (দ্বিতীয়বার effect চললেও guard ধরে রাখে)।
export function useAiLabSeedRun(
  seedNonce: number | undefined,
  seedValue: string | undefined,
  run: (value: string) => void
): void {
  const lastNonceRef = useRef<number | undefined>(undefined);
  const runRef = useRef(run);
  runRef.current = run;
  useEffect(() => {
    if (seedNonce === undefined || lastNonceRef.current === seedNonce) return;
    lastNonceRef.current = seedNonce;
    if (seedValue) runRef.current(seedValue);
  }, [seedNonce, seedValue]);
}
