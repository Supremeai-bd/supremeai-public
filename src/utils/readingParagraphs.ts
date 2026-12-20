/**
 * বাংলা মন্তব্য: রিড-অ্যালাউড highlight-এর জন্য মেসেজকে পড়ার ইউনিটে (অনুচ্ছেদে)
 * ভাগ এবং চলমান TTS সেগমেন্ট থেকে কোন ইউনিটটা পড়া হচ্ছে তা খোঁজা।
 *
 * - ভাগ: markdown ব্লক-বাউন্ডারি (ফাঁকা লাইন) ধরে, কিন্তু ``` code fence-এর ভেতরের
 *   ফাঁকা লাইন বাদ দেয় না (নাহলে fence ভেঙে যেত)।
 * - সক্রিয় ইউনিট: TTS chunk-এর প্রথম কয়েকটা শব্দ দিয়ে অনুচ্ছেদে খোঁজ — শব্দগুলো
 *   sanitize/normalize-এর পরেও টিকে থাকে বলে markdown প্রতীক ও লিংক-লেবেল বাধা হয় না।
 */

function normalizeForMatch(text: string): string {
  return text
    .toLowerCase()
    .replace(/[#*_>~`|]/g, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Fence-aware split of message content into read-aloud units (blank-line blocks). */
export function splitReadingParagraphs(content: string): string[] {
  const paragraphs: string[] = [];
  let current: string[] = [];
  let inFence = false;
  for (const line of content.split('\n')) {
    if (/^\s*```/.test(line)) inFence = !inFence;
    current.push(line);
    if (!inFence && line.trim() === '') {
      const block = current.join('\n').trim();
      if (block) paragraphs.push(block);
      current = [];
    }
  }
  const tail = current.join('\n').trim();
  if (tail) paragraphs.push(tail);
  return paragraphs;
}

/**
 * Index of the paragraph currently being read, or -1 when unknown.
 * Tries progressively shorter word prefixes so mid-sentence chunks still match.
 */
export function findActiveParagraph(
  paragraphs: readonly string[],
  segment: string | null | undefined
): number {
  if (!segment) return -1;
  const words = normalizeForMatch(segment).split(' ').filter(Boolean);
  if (words.length === 0) return -1;

  const candidates: string[] = [];
  for (const n of [8, 5, 3, words.length]) {
    const needle = words.slice(0, Math.min(n, words.length)).join(' ');
    if (needle && !candidates.includes(needle)) candidates.push(needle);
  }

  for (const needle of candidates) {
    for (let i = 0; i < paragraphs.length; i++) {
      if (normalizeForMatch(paragraphs[i]).includes(needle)) return i;
    }
  }
  return -1;
}
