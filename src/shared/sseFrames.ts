// বাংলা মন্তব্য: SSE `data:` ফ্রেম স্ক্যানের একমাত্র উৎস — edge MCP client
// (functions/_lib/edge/mcp.ts) ও server health collector (src/server/mcpHealthCollector.ts)
// উভয় এখান থেকে import করে (#2238, #2230 Phase 0 dedup)। সরাসরি JSON ব্রাঞ্চের
// try/catch-vs-throw সিদ্ধান্ত কলারের দায়িত্বে; এখানে শুধু শেষ বৈধ `data:` ফ্রেম ফেরত।

export function findLastSseJsonFrame(trimmed: string): unknown {
  const dataLines = trimmed
    .split(/\r?\n/)
    .filter((l) => l.startsWith('data:'))
    .map((l) => l.slice(5).trim())
    .filter(Boolean);
  for (let i = dataLines.length - 1; i >= 0; i--) {
    try {
      return JSON.parse(dataLines[i]);
    } catch {
      // continue checking prior frames
    }
  }
  return null;
}
