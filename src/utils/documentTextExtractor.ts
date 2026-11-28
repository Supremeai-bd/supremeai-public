/**
 * বাংলা মন্তব্য: শূন্য খরচে ব্রাউজার ও এজ-বান্ধব ডকুমেন্ট, স্প্রেডশিট, আর্কাইভ ও PDF এক্সট্রাক্টর।
 * CSV/TSV ডেটাসেট (সংখ্যাগত পরিসংখ্যানসহ), DOCX, XLSX, PPTX, ZIP কোডবেস এবং PDF ফাইল থেকে
 * পরিষ্কার টেক্সট ও স্ট্রাকচার্ড টেবিল বের করে যাতে সব মডেল বড় ডকুমেন্ট বুঝতে পারে।
 */

export const MAX_EXTRACTED_DOC_CHARS = 16_000;
const MAX_PRUNED_EXTRACTED_CHARS = 8_000;

const TEXT_CODE_EXT_RE =
  /\.(?:txt|md|markdown|rst|log|csv|tsv|json|jsonl|yaml|yml|toml|ini|cfg|xml|svg|sql|py|js|jsx|ts|tsx|mjs|cjs|rs|go|java|kt|c|cpp|h|hpp|cs|php|rb|sh|bash|zsh|css|scss|html|htm)$/i;

function decodeUtf8(bytes: Uint8Array): string {
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(parseInt(code, 10) || 32))
    .replace(/&amp;/g, '&');
}

/**
 * বাংলা মন্তব্য: ব্রাউজারের নিজস্ব `DecompressionStream` দিয়ে raw deflate বা zlib স্ট্রিম ডিকম্প্রেস করে।
 */
async function inflateBytes(
  compressed: Uint8Array,
  format: 'deflate-raw' | 'deflate'
): Promise<Uint8Array | null> {
  if (typeof DecompressionStream === 'undefined') return null;
  try {
    const ds = new DecompressionStream(format);
    const writer = ds.writable.getWriter();
    const copy = new Uint8Array(compressed.byteLength);
    copy.set(compressed);
    void writer.write(copy).then(() => writer.close()).catch(() => {});
    const reader = ds.readable.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    const maxBytes = 4 * 1024 * 1024; // 4 MB safety cap against zip bombs
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) break;
        chunks.push(value);
      }
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      merged.set(c, offset);
      offset += c.byteLength;
    }
    return merged;
  } catch {
    return null;
  }
}

interface ZipEntryData {
  name: string;
  bytes: Uint8Array;
}

/**
 * বাংলা মন্তব্য: হালকা ও নিরাপদ ZIP লোকাল/সেন্ট্রাল হেডার পার্সার (DOCX, XLSX, PPTX ও কোড ZIP-এর জন্য)।
 */
export async function extractZipEntries(
  buffer: Uint8Array,
  maxEntries = 32
): Promise<ZipEntryData[]> {
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const entries: ZipEntryData[] = [];

  // Locate End of Central Directory (EOCD: 0x06054b50) for reliable sizes even with data descriptors
  let eocdOffset = -1;
  const minEocdSearch = Math.max(0, buffer.byteLength - 65557);
  for (let pos = buffer.byteLength - 22; pos >= minEocdSearch; pos--) {
    if (view.getUint32(pos, true) === 0x06054b50) {
      eocdOffset = pos;
      break;
    }
  }

  if (eocdOffset >= 0) {
    const totalEntries = view.getUint16(eocdOffset + 10, true);
    let cdOffset = view.getUint32(eocdOffset + 16, true);
    for (let idx = 0; idx < totalEntries && entries.length < maxEntries; idx++) {
      if (cdOffset + 46 > buffer.byteLength) break;
      if (view.getUint32(cdOffset, true) !== 0x02014b50) break;
      const method = view.getUint16(cdOffset + 10, true);
      const compSize = view.getUint32(cdOffset + 20, true);
      const uncompSize = view.getUint32(cdOffset + 24, true);
      const nameLen = view.getUint16(cdOffset + 28, true);
      const extraLen = view.getUint16(cdOffset + 30, true);
      const commentLen = view.getUint16(cdOffset + 32, true);
      const localHdrOffset = view.getUint32(cdOffset + 42, true);

      const nameBytes = buffer.subarray(cdOffset + 46, cdOffset + 46 + nameLen);
      const name = decodeUtf8(nameBytes);
      cdOffset += 46 + nameLen + extraLen + commentLen;

      if (name.endsWith('/') || uncompSize > 4 * 1024 * 1024) continue;
      if (localHdrOffset + 30 > buffer.byteLength) continue;
      if (view.getUint32(localHdrOffset, true) !== 0x04034b50) continue;

      const localNameLen = view.getUint16(localHdrOffset + 26, true);
      const localExtraLen = view.getUint16(localHdrOffset + 28, true);
      const dataStart = localHdrOffset + 30 + localNameLen + localExtraLen;
      if (dataStart + compSize > buffer.byteLength) continue;

      const rawSlice = buffer.subarray(dataStart, dataStart + compSize);
      if (method === 0) {
        entries.push({ name, bytes: rawSlice });
      } else if (method === 8) {
        const inflated = await inflateBytes(rawSlice, 'deflate-raw');
        if (inflated) entries.push({ name, bytes: inflated });
      }
    }
    return entries;
  }

  return entries;
}

/**
 * বাংলা মন্তব্য: কোট-সচেতন CSV / TSV পার্সার এবং অটোমেটিক কলাম পরিসংখ্যান জেনারেটর।
 */
export function parseDelimitedTableSummary(raw: string, delimiter: ',' | '\t'): string {
  const rows: string[][] = [];
  let curRow: string[] = [];
  let curCell = '';
  let inQuotes = false;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (inQuotes) {
      if (ch === '"') {
        if (raw[i + 1] === '"') {
          curCell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        curCell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      curRow.push(curCell.trim());
      curCell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && raw[i + 1] === '\n') i++;
      curRow.push(curCell.trim());
      if (curRow.some((c) => c.length > 0)) {
        rows.push(curRow);
      }
      curRow = [];
      curCell = '';
      if (rows.length >= 2500) break;
    } else {
      curCell += ch;
    }
  }
  if (curCell.length > 0 || curRow.length > 0) {
    curRow.push(curCell.trim());
    if (curRow.some((c) => c.length > 0)) rows.push(curRow);
  }

  if (rows.length === 0) return '';
  const headers = rows[0];
  const dataRows = rows.slice(1);
  const colStats: string[] = [];

  for (let colIdx = 0; colIdx < Math.min(headers.length, 16); colIdx++) {
    const colName = headers[colIdx] || `col_${colIdx + 1}`;
    const nums: number[] = [];
    for (const r of dataRows) {
      const val = r[colIdx];
      if (val !== undefined && val !== '' && /^-?\d+(?:\.\d+)?$/.test(val)) {
        nums.push(Number(val));
      }
    }
    if (nums.length >= 2 && nums.length >= Math.floor(dataRows.length * 0.5)) {
      const min = Math.min(...nums);
      const max = Math.max(...nums);
      const mean = nums.reduce((a, b) => a + b, 0) / nums.length;
      colStats.push(`- ${colName}: numeric (count=${nums.length}, min=${min}, max=${max}, mean=${mean.toFixed(2)})`);
    }
  }

  const previewRows = rows.slice(0, 26);
  const mdLines: string[] = [
    `Dataset Summary: ${dataRows.length} data row(s) × ${headers.length} column(s) [${headers.join(', ')}]`,
  ];
  if (colStats.length > 0) {
    mdLines.push(`Numeric Column Stats:\n${colStats.join('\n')}`);
  }
  if (previewRows.length > 0) {
    const safeCell = (s: string) => s.replace(/\\/g, '\\\\').replace(/\|/g, '\\|').slice(0, 80);
    mdLines.push('');
    mdLines.push(`| ${headers.map(safeCell).join(' | ')} |`);
    mdLines.push(`| ${headers.map(() => '---').join(' | ')} |`);
    for (const r of previewRows.slice(1)) {
      const padded = headers.map((_, idx) => safeCell(r[idx] ?? ''));
      mdLines.push(`| ${padded.join(' | ')} |`);
    }
  }

  return mdLines.join('\n').slice(0, MAX_EXTRACTED_DOC_CHARS);
}

function extractDocxXmlText(xml: string): string {
  const paragraphs = xml.split(/<\/w:p>/i);
  const lines: string[] = [];
  for (const p of paragraphs) {
    const runs = p.match(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/gi) || [];
    if (runs.length === 0) continue;
    const text = runs
      .map((r) => decodeXmlEntities(r.replace(/<\/?w:t(?:\s[^>]*)?>/gi, '')))
      .join('')
      .trim();
    if (text) lines.push(text);
  }
  return lines.join('\n');
}

function extractXlsxText(entries: ZipEntryData[]): string {
  const sharedEntry = entries.find((e) => e.name === 'xl/sharedStrings.xml');
  const sharedStrings: string[] = [];
  if (sharedEntry) {
    const xml = decodeUtf8(sharedEntry.bytes);
    const siList = xml.match(/<si>[\s\S]*?<\/si>/gi) || [];
    for (const si of siList) {
      const tMatches = si.match(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/gi) || [];
      sharedStrings.push(
        tMatches.map((m) => decodeXmlEntities(m.replace(/<\/?t(?:\s[^>]*)?>/gi, ''))).join('')
      );
    }
  }

  const sheetEntries = entries
    .filter((e) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(e.name))
    .slice(0, 4);
  const sections: string[] = [];

  for (const sheet of sheetEntries) {
    const xml = decodeUtf8(sheet.bytes);
    const rowXmls = xml.match(/<row\b[\s\S]*?<\/row>/gi) || [];
    const tableRows: string[][] = [];
    for (const rXml of rowXmls.slice(0, 40)) {
      const cellXmls = rXml.match(/<c\b[\s\S]*?(?:\/>|<\/c>)/gi) || [];
      const rowVals: string[] = [];
      for (const cXml of cellXmls) {
        const typeAttr = cXml.match(/\bt="([^"]+)"/i)?.[1] || '';
        const vMatch = cXml.match(/<v>([\s\S]*?)<\/v>/i)?.[1];
        const inlineMatch = cXml.match(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/i)?.[1];
        if (typeAttr === 's' && vMatch !== undefined) {
          const idx = parseInt(vMatch, 10);
          rowVals.push(sharedStrings[idx] ?? vMatch);
        } else if (inlineMatch !== undefined) {
          rowVals.push(decodeXmlEntities(inlineMatch));
        } else if (vMatch !== undefined) {
          rowVals.push(decodeXmlEntities(vMatch));
        }
      }
      if (rowVals.some((v) => v.trim().length > 0)) {
        tableRows.push(rowVals);
      }
    }
    if (tableRows.length > 0) {
      sections.push(
        `[${sheet.name}]\n` +
          tableRows.map((r) => r.join(' | ')).join('\n')
      );
    }
  }
  return sections.join('\n\n').slice(0, MAX_EXTRACTED_DOC_CHARS);
}

function decodePdfLiteralString(raw: string): string {
  return raw
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '\r')
    .replace(/\\t/g, '\t')
    .replace(/\\\(/g, '(')
    .replace(/\\\)/g, ')')
    .replace(/\\\\/g, '\\');
}

function extractTextOperatorsFromPdfContent(content: string): string[] {
  const chunks: string[] = [];
  const btBlocks = content.match(/BT[\s\S]*?ET/g) || [content];
  for (const block of btBlocks) {
    const literalMatches = block.matchAll(/\((?:\\.|[^\\()])*\)\s*Tj/g);
    for (const m of literalMatches) {
      const inner = m[0].replace(/\)\s*Tj$/, '').slice(1);
      const clean = decodePdfLiteralString(inner).trim();
      if (clean) chunks.push(clean);
    }
    const arrayMatches = block.matchAll(/\[([\s\S]*?)\]\s*TJ/g);
    for (const m of arrayMatches) {
      const subLiterals = m[1].match(/\((?:\\.|[^\\()])*\)/g) || [];
      const joined = subLiterals
        .map((lit) => decodePdfLiteralString(lit.slice(1, -1)))
        .join('')
        .trim();
      if (joined) chunks.push(joined);
    }
  }
  return chunks;
}

/**
 * বাংলা মন্তব্য: ব্রাউজারে PDF ফাইল থেকে আনকম্প্রেসড এবং FlateDecode কম্প্রেসড টেক্সট স্ট্রিম উদ্ধার করে।
 */
export async function extractPdfText(bytes: Uint8Array): Promise<string> {
  const latin = new TextDecoder('latin1').decode(bytes);
  const collected: string[] = [...extractTextOperatorsFromPdfContent(latin)];

  // Inspect up to 24 FlateDecode streams for compressed PDF text pages
  const streamRegex = /<<[\s\S]{0,400}?\/FlateDecode[\s\S]{0,400}?>>\s*stream\r?\n/g;
  let match: RegExpExecArray | null;
  let count = 0;
  while ((match = streamRegex.exec(latin)) !== null && count < 24) {
    count += 1;
    const startIdx = match.index + match[0].length;
    const endIdx = latin.indexOf('endstream', startIdx);
    if (endIdx <= startIdx) continue;
    let sliceEnd = endIdx;
    if (latin[sliceEnd - 1] === '\n') sliceEnd -= 1;
    if (latin[sliceEnd - 1] === '\r') sliceEnd -= 1;
    const streamBytes = bytes.subarray(startIdx, sliceEnd);
    const inflated =
      (await inflateBytes(streamBytes, 'deflate')) ||
      (await inflateBytes(streamBytes, 'deflate-raw'));
    if (inflated) {
      const decoded = new TextDecoder('latin1').decode(inflated);
      collected.push(...extractTextOperatorsFromPdfContent(decoded));
    }
  }

  return collected
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_EXTRACTED_DOC_CHARS);
}

/**
 * বাংলা মন্তব্য: আপলোড করা যেকোনো ডকুমেন্ট ফাইল থেকে নিরাপদ টেক্সট/টেবিল এক্সট্রাক্ট করে।
 */
export async function extractDocumentTextFromFile(file: File): Promise<string | undefined> {
  const name = String(file.name || '').toLowerCase();
  const mime = String(file.type || '').toLowerCase();

  try {
    if (name.endsWith('.csv') || mime === 'text/csv') {
      const raw = await file.text();
      const parsed = parseDelimitedTableSummary(raw, ',');
      return parsed || undefined;
    }

    if (name.endsWith('.tsv') || mime === 'text/tab-separated-values') {
      const raw = await file.text();
      const parsed = parseDelimitedTableSummary(raw, '\t');
      return parsed || undefined;
    }

    if (
      TEXT_CODE_EXT_RE.test(name) ||
      mime.startsWith('text/') ||
      mime === 'application/json' ||
      mime === 'application/xml'
    ) {
      const raw = (await file.text()).trim();
      return raw ? raw.slice(0, MAX_EXTRACTED_DOC_CHARS) : undefined;
    }

    if (name.endsWith('.pdf') || mime === 'application/pdf') {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const pdfText = await extractPdfText(bytes);
      return pdfText || undefined;
    }

    if (
      name.endsWith('.docx') ||
      name.endsWith('.xlsx') ||
      name.endsWith('.pptx') ||
      name.endsWith('.zip') ||
      mime.includes('officedocument') ||
      mime === 'application/zip'
    ) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const entries = await extractZipEntries(bytes, 36);
      if (entries.length === 0) return undefined;

      if (name.endsWith('.docx') || mime.includes('wordprocessingml')) {
        const docEntry = entries.find((e) => e.name === 'word/document.xml');
        if (!docEntry) return undefined;
        const text = extractDocxXmlText(decodeUtf8(docEntry.bytes));
        return text ? text.slice(0, MAX_EXTRACTED_DOC_CHARS) : undefined;
      }

      if (name.endsWith('.xlsx') || mime.includes('spreadsheetml')) {
        const text = extractXlsxText(entries);
        return text || undefined;
      }

      if (name.endsWith('.pptx') || mime.includes('presentationml')) {
        const slides = entries
          .filter((e) => /^ppt\/slides\/slide\d+\.xml$/i.test(e.name))
          .map((e, i) => {
            const xml = decodeUtf8(e.bytes);
            const texts = (xml.match(/<a:t>([\s\S]*?)<\/a:t>/gi) || []).map((t) =>
              decodeXmlEntities(t.replace(/<\/?a:t>/gi, ''))
            );
            return `[Slide ${i + 1}] ${texts.join(' ').trim()}`;
          })
          .filter(Boolean);
        return slides.length > 0
          ? slides.join('\n\n').slice(0, MAX_EXTRACTED_DOC_CHARS)
          : undefined;
      }

      // Generic ZIP codebase archive summary + readable source snippets
      const fileList = entries.map((e) => e.name);
      const snippets: string[] = [`ZIP Archive Contents (${fileList.length} files): ${fileList.join(', ')}`];
      for (const entry of entries.slice(0, 12)) {
        if (TEXT_CODE_EXT_RE.test(entry.name) && entry.bytes.byteLength <= 64_000) {
          snippets.push(`--- ${entry.name} ---\n${decodeUtf8(entry.bytes).slice(0, 1600)}`);
        }
      }
      return snippets.join('\n\n').slice(0, MAX_EXTRACTED_DOC_CHARS);
    }
  } catch {
    return undefined;
  }

  return undefined;
}

export function trimExtractedTextForStorage(text?: string): string | undefined {
  if (!text) return undefined;
  const trimmed = text.trim();
  return trimmed ? trimmed.slice(0, MAX_PRUNED_EXTRACTED_CHARS) : undefined;
}
