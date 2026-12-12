import { safeStorage } from '../../../utils/safeStorage';

export interface LocalScratchpadFile {
  id: string;
  name: string;
  lang: string;
  content: string;
  updatedAt: string;
}

export const CODE_SCRATCHPAD_STORAGE_KEY = 'supremeai_code_scratchpad_v1';
export const CODE_SCRATCHPAD_ACTIVE_KEY = 'supremeai_code_scratchpad_active_v1';

export const LANG_EXTENSION_MAP: Record<string, string> = {
  php: 'php',
  html: 'html',
  tsx: 'tsx',
  jsx: 'jsx',
  javascript: 'js',
  typescript: 'ts',
  mermaid: 'mmd',
  css: 'css',
  json: 'json',
  markdown: 'md',
  python: 'py',
  java: 'java',
  bash: 'sh',
  go: 'go',
  rust: 'rs',
  sql: 'sql',
  yaml: 'yml',
};

const EXTENSION_LANG_MAP: Record<string, string> = {
  php: 'php',
  phtml: 'php',
  html: 'html',
  htm: 'html',
  tsx: 'tsx',
  jsx: 'jsx',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  ts: 'typescript',
  mts: 'typescript',
  mmd: 'mermaid',
  mermaid: 'mermaid',
  css: 'css',
  scss: 'css',
  json: 'json',
  md: 'markdown',
  markdown: 'markdown',
  py: 'python',
  java: 'java',
  sh: 'bash',
  bash: 'bash',
  zsh: 'bash',
  go: 'go',
  rs: 'rust',
  sql: 'sql',
  yml: 'yaml',
  yaml: 'yaml',
};

export const CODE_LANGUAGE_OPTIONS = [
  'html',
  'tsx',
  'jsx',
  'javascript',
  'typescript',
  'css',
  'mermaid',
  'json',
  'markdown',
  'php',
  'python',
  'bash',
] as const;

export function inferLanguageFromFilename(fileName: string, fallback: string = 'html'): string {
  const parts = fileName.trim().toLowerCase().split('.');
  if (parts.length < 2) return fallback;
  const ext = parts[parts.length - 1];
  return EXTENSION_LANG_MAP[ext] || fallback;
}

function persistLocalScratchpadFiles(files: LocalScratchpadFile[]): void {
  try {
    safeStorage.setItem(CODE_SCRATCHPAD_STORAGE_KEY, JSON.stringify(files));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadActiveScratchpadId(): string {
  try {
    return safeStorage.getItem(CODE_SCRATCHPAD_ACTIVE_KEY) || '';
  } catch {
    return '';
  }
}

export function saveActiveScratchpadId(id: string): void {
  try {
    if (id) {
      safeStorage.setItem(CODE_SCRATCHPAD_ACTIVE_KEY, id);
    } else {
      safeStorage.removeItem(CODE_SCRATCHPAD_ACTIVE_KEY);
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function loadLocalScratchpadFiles(): LocalScratchpadFile[] {
  try {
    const raw = safeStorage.getItem(CODE_SCRATCHPAD_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (f): f is LocalScratchpadFile =>
        Boolean(f) &&
        typeof f.id === 'string' &&
        typeof f.name === 'string' &&
        typeof f.content === 'string'
    );
  } catch {
    return [];
  }
}

export function createLocalScratchpadFile(
  list: LocalScratchpadFile[],
  name: string,
  lang?: string,
  content: string = ''
): { files: LocalScratchpadFile[]; created: LocalScratchpadFile } {
  const fallbackLang = lang || 'html';
  const baseRaw =
    name.trim().slice(0, 60) || `untitled.${LANG_EXTENSION_MAP[fallbackLang] || 'txt'}`;
  let uniqueName = baseRaw;
  let counter = 2;
  const dotIdx = baseRaw.lastIndexOf('.');
  const stem = dotIdx > 0 ? baseRaw.slice(0, dotIdx) : baseRaw;
  const ext = dotIdx > 0 ? baseRaw.slice(dotIdx) : '';
  while (list.some((f) => f.name.toLowerCase() === uniqueName.toLowerCase())) {
    uniqueName = `${stem}-${counter++}${ext}`;
  }

  const resolvedLang = inferLanguageFromFilename(uniqueName, fallbackLang).toLowerCase();
  const created: LocalScratchpadFile = {
    id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: uniqueName,
    lang: resolvedLang,
    content,
    updatedAt: new Date().toISOString(),
  };
  const files = [created, ...list.slice(0, 29)];
  persistLocalScratchpadFiles(files);
  return { files, created };
}

export function saveLocalScratchpadFile(
  list: LocalScratchpadFile[],
  name: string,
  lang: string,
  content: string
): { files: LocalScratchpadFile[]; saved: LocalScratchpadFile } {
  const cleanName =
    name.trim().slice(0, 60) || `scratch-${list.length + 1}.${LANG_EXTENSION_MAP[lang] || 'txt'}`;
  const existingIdx = list.findIndex((f) => f.name.toLowerCase() === cleanName.toLowerCase());
  const resolvedLang = inferLanguageFromFilename(cleanName, (lang || 'html').toLowerCase());
  const saved: LocalScratchpadFile = {
    id:
      existingIdx >= 0
        ? list[existingIdx].id
        : `local-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: cleanName,
    lang: resolvedLang,
    content,
    updatedAt: new Date().toISOString(),
  };
  const files =
    existingIdx >= 0
      ? list.map((item, i) => (i === existingIdx ? saved : item))
      : [saved, ...list.slice(0, 29)];
  persistLocalScratchpadFiles(files);
  return { files, saved };
}

export function renameLocalScratchpadFile(
  list: LocalScratchpadFile[],
  id: string,
  newName: string
): { files: LocalScratchpadFile[]; renamed: LocalScratchpadFile | null } {
  const trimmed = newName.trim().slice(0, 60);
  if (!trimmed) return { files: list, renamed: null };
  const target = list.find((f) => f.id === id);
  if (!target) return { files: list, renamed: null };

  // Prevent colliding with another file's name
  let finalName = trimmed;
  let counter = 2;
  const dotIdx = trimmed.lastIndexOf('.');
  const stem = dotIdx > 0 ? trimmed.slice(0, dotIdx) : trimmed;
  const ext = dotIdx > 0 ? trimmed.slice(dotIdx) : '';
  while (list.some((f) => f.id !== id && f.name.toLowerCase() === finalName.toLowerCase())) {
    finalName = `${stem}-${counter++}${ext}`;
  }

  const nextLang = inferLanguageFromFilename(finalName, target.lang);
  const renamed: LocalScratchpadFile = {
    ...target,
    name: finalName,
    lang: nextLang,
    updatedAt: new Date().toISOString(),
  };
  const files = list.map((item) => (item.id === id ? renamed : item));
  persistLocalScratchpadFiles(files);
  return { files, renamed };
}

export function updateLocalScratchpadContent(
  list: LocalScratchpadFile[],
  id: string,
  content: string,
  lang?: string
): LocalScratchpadFile[] {
  let changed = false;
  const files = list.map((item) => {
    if (item.id !== id) return item;
    const nextLang = lang || item.lang;
    if (item.content === content && item.lang === nextLang) return item;
    changed = true;
    return {
      ...item,
      content,
      lang: nextLang,
      updatedAt: new Date().toISOString(),
    };
  });
  if (changed) {
    persistLocalScratchpadFiles(files);
  }
  return files;
}

export function deleteLocalScratchpadFile(
  list: LocalScratchpadFile[],
  id: string
): LocalScratchpadFile[] {
  const next = list.filter((f) => f.id !== id);
  persistLocalScratchpadFiles(next);
  return next;
}
