/**
 * বাংলা মন্তব্য: মাল্টি-ফাইল কোড ব্লক (`file="src/..."`) পার্সার ও পাথ-ট্রাভার্সাল সেফটি ভ্যালিডেটর।
 * Cursor / Windsurf-এর মতো এক ক্লিকে একাধিক ফাইলে নিরাপদ `WorkspaceEdit` প্রয়োগের কোর মডিউল।
 */

export interface ExtractedWorkspaceFilePatch {
  relativePath: string;
  language: string;
  content: string;
}

const FORBIDDEN_PATCH_TARGET_RE =
  /(?:^|\/)(?:\.env(?:\..+)?|\.git(?:\/|$)|id_rsa|.*\.pem$|.*\.key$|.*\.pfx$)/i;

export function sanitizeWorkspaceRelativePath(rawPath: string): string | null {
  const normalized = String(rawPath || '')
    .trim()
    .replace(/^['"]+|['"]+$/g, '')
    .replace(/\\/g, '/');

  if (!normalized) return null;
  // Block absolute paths, drive letters, and parent traversal
  if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) return null;

  const segments = normalized.split('/').filter(Boolean);
  if (segments.length === 0) return null;
  if (segments.some((seg) => seg === '.' || seg === '..')) return null;

  const joined = segments.join('/');
  if (FORBIDDEN_PATCH_TARGET_RE.test(joined)) return null;
  return joined;
}

export function extractMultiFilePatchesFromMarkdown(
  markdown: string
): ExtractedWorkspaceFilePatch[] {
  const patches = new Map<string, ExtractedWorkspaceFilePatch>();
  const fenceRegex = /```([^\r\n`]*)\r?\n([\s\S]*?)```/g;

  let match: RegExpExecArray | null;
  while ((match = fenceRegex.exec(markdown)) !== null) {
    const info = match[1].trim();
    const body = match[2].replace(/\r?\n$/, '');
    const attrMatch =
      info.match(/(?:file|path|filename)\s*=\s*["']([^"']+)["']/i) ||
      info.match(/(?:file|path|filename)\s*=\s*([^\s"']+)/i);

    let candidatePath = attrMatch?.[1] || '';
    if (!candidatePath) {
      const firstLine = body.split(/\r?\n/)[0]?.trim() || '';
      const commentPath = firstLine.match(
        /^(?:\/\/|#|--|\/\*)\s*(?:filepath|file|path):\s*([^\s*]+)\s*(?:\*\/)?$/i
      );
      if (commentPath?.[1]) {
        candidatePath = commentPath[1];
      }
    }

    const safePath = sanitizeWorkspaceRelativePath(candidatePath);
    if (!safePath) continue;

    const language = info.split(/\s+/)[0] || 'plaintext';
    patches.set(safePath, {
      relativePath: safePath,
      language,
      content: body,
    });
  }

  return Array.from(patches.values());
}
