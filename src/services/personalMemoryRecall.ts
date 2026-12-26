import { memorySourceFor } from '../constants/memorySources';
import type { UserMemoryProfile } from './intentOrchestrator';
import type { SavedMemory } from './userMemoryService';

/**
 * বাংলা মন্তব্য: "তুমি আমার সম্পর্কে কী জানো?" জাতীয় ব্যক্তিগত recall প্রশ্ন।
 * আগে এই প্রশ্ন সাধারণ chat হিসেবে gateway-তে যেত — gateway 500 দিলে ব্যবহারকারী
 * raw error banner দেখত, অথচ তার সব memory এই ডিভাইসেই ছিল। এখন: (১) প্রশ্নটি
 * চেনা যায়, (২) local memory থেকে focused grounding তৈরি হয়, (৩) gateway ব্যর্থ
 * হলেও local সারাংশই উত্তর হিসেবে দেওয়া হয় — কখনো ভুয়া "failed" নয়।
 */

const PERSONAL_RECALL_PATTERNS: RegExp[] = [
  /\bwhat\s+(?:do\s+)?(?:you|u)\s+know\s+about\s+me\b/i,
  /\bwhat\s+(?:do\s+)?(?:you|u)\s+remember\s+about\s+me\b/i,
  /\bdo\s+(?:you|u)\s+(?:know|remember)\s+(?:anything\s+about\s+me|me)\b/i,
  /\b(?:list|show|tell\s+me)\s+(?:everything\s+)?(?:you|u)\s+(?:know|remember)\s+about\s+me\b/i,
  /\bknow\s+anything\s+about\s+me\b/i,
  /\bwhat\s+have\s+you\s+learn(?:ed|t)\s+about\s+me\b/i,
  /\bwho\s+am\s+i\s+to\s+you\b/i,
  /আমার সম্পর্কে[^।.!?\n]{0,48}(?:জানো|জানেন|মনে আছে|মনে রেখেছ)/u,
  /তুমি আমার[^।.!?\n]{0,32}(?:কী জানো|কিছু জানো|মনে রেখেছ)/u,
  /(?:তুমি|আপনি)\s+কি\s+আমাকে\s+চেন(ো|েন)/u,
  /\bamar\s+somporke\s+(?:ki\s+)?jan(?:o|en)\b/i,
  /\btumi\s+amar\s+(?:ki\s+)?jan(?:o)?\b/i,
  /\bamar\s+kotha\s+ki\s+mone\s+(?:ache|ase)\b/i,
  /\btumi\s+ki\s+amake\s+cheno\b/i,
];

/** True when the user is asking what the system remembers about them. */
export function detectPersonalMemoryQuestion(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length < 4) return false;
  return PERSONAL_RECALL_PATTERNS.some((re) => re.test(trimmed));
}

const RECALL_MAX_ITEMS = 120;
const RECALL_MAX_CHARS = 9000;

function confirmedMemories(memories: SavedMemory[]): SavedMemory[] {
  return memories.filter((m) => m.status === 'confirmed' && m.content.trim().length > 0);
}

function groupBySource(memories: SavedMemory[]): Array<{ label: string; items: string[] }> {
  const groups = new Map<string, string[]>();
  for (const m of memories) {
    const label = memorySourceFor(m.source).label;
    const line = m.content.replace(/\s+/g, ' ').trim();
    const list = groups.get(label) ?? [];
    list.push(line);
    groups.set(label, list);
  }
  return [...groups.entries()].map(([label, items]) => ({ label, items }));
}

function profileFacts(profile: UserMemoryProfile | null): string[] {
  if (!profile) return [];
  const facts: string[] = [];
  if (profile.preferredLanguage === 'bn') facts.push('পছন্দের ভাষা: বাংলা');
  else if (profile.preferredLanguage === 'banglish')
    facts.push('Preferred language: Banglish (Bengali + English)');
  if (profile.preferredResponseStyle) {
    facts.push(
      `উত্তরের স্টাইল: ${profile.preferredResponseStyle === 'concise' ? 'সংক্ষিপ্ত' : 'বিস্তারিত'}`
    );
  }
  if (profile.recentTopics.length > 0) {
    facts.push(`সাম্প্রতিক বিষয়: ${profile.recentTopics.join(', ')}`);
  }
  return facts;
}

/**
 * Focused grounding block for the model when the user explicitly asks what is
 * remembered about them: fuller than the ambient prompt block (this question
 * is ABOUT the memories), grouped by source, with an honest empty state.
 */
export function buildPersonalRecallGrounding(
  memories: SavedMemory[],
  profile: UserMemoryProfile | null
): string {
  const confirmed = confirmedMemories(memories);
  const facts = profileFacts(profile);
  if (confirmed.length === 0 && facts.length === 0) {
    return [
      '[PERSONAL RECALL — the user is asking what you remember about them.]',
      'No saved memories and no learned profile facts exist yet. Answer honestly in the ' +
        "user's language: nothing is saved yet, and briefly say they can add memories via " +
        'the AI Memory tab, by saying "remember that …", or by importing from another AI.',
    ].join('\n');
  }

  const lines: string[] = [
    '[PERSONAL RECALL — the user is asking what you remember about them. Answer ONLY ' +
      "from the data below, in the user's language, grouped by source. Do not invent " +
      'anything beyond it; if a section is empty, say so.]',
  ];
  let used = 0;
  let shown = 0;
  for (const group of groupBySource(confirmed)) {
    if (shown >= RECALL_MAX_ITEMS || used >= RECALL_MAX_CHARS) break;
    lines.push(`\nSaved memories from ${group.label}:`);
    for (const item of group.items) {
      if (shown >= RECALL_MAX_ITEMS || used + item.length > RECALL_MAX_CHARS) break;
      lines.push(`- ${item}`);
      used += item.length + 3;
      shown += 1;
    }
  }
  if (confirmed.length > shown) {
    lines.push(`\n(${confirmed.length - shown} more saved memories exist in the AI Memory tab.)`);
  }
  if (facts.length > 0) {
    lines.push('\nLearned profile facts about the user:');
    for (const fact of facts) lines.push(`- ${fact}`);
  }
  return lines.join('\n');
}

const LOCAL_MAX_ITEMS = 60;

/**
 * Deterministic local answer used only when the gateway fails mid-turn for a
 * personal-recall question: the user still gets their own memories instead of
 * an error banner. Honest empty state when nothing is saved.
 */
export function buildLocalPersonalRecallAnswer(
  memories: SavedMemory[],
  profile: UserMemoryProfile | null,
  lang: 'en' | 'bn'
): string {
  const confirmed = confirmedMemories(memories);
  const facts = profileFacts(profile);
  const bn = lang === 'bn';

  if (confirmed.length === 0 && facts.length === 0) {
    return bn
      ? 'আমি তোমার সম্পর্কে এখনো কিছু সেভ করিনি — কোনো confirmed memory নেই।\n\n' +
          'তুমি এভাবে যোগ করতে পারো:\n' +
          '• AI Memory ট্যাব থেকে অন্য AI (ChatGPT, Claude…) থেকে import করে\n' +
          '• চ্যাটে বলো: "মনে রেখো যে …"\n' +
          '• AI Memory ট্যাবে নিজে memory যোগ করে'
      : "I haven't saved anything about you yet — there are no confirmed memories.\n\n" +
          'You can add some by:\n' +
          '• Importing from another AI (ChatGPT, Claude…) in the AI Memory tab\n' +
          '• Saying "remember that …" in chat\n' +
          '• Adding a memory yourself in the AI Memory tab';
  }

  const lines: string[] = [
    bn
      ? 'আমি তোমার সম্পর্কে যা জানি (সেভ করা memory থেকে):'
      : "Here's what I know about you (from your saved memories):",
  ];
  let shown = 0;
  for (const group of groupBySource(confirmed)) {
    if (shown >= LOCAL_MAX_ITEMS) break;
    lines.push(`\n${group.label}:`);
    for (const item of group.items) {
      if (shown >= LOCAL_MAX_ITEMS) break;
      lines.push(`- ${item}`);
      shown += 1;
    }
  }
  if (confirmed.length > shown) {
    lines.push(
      bn
        ? `\n…আরো ${confirmed.length - shown}টি memory আছে — সবগুলো AI Memory ট্যাবে দেখতে পারো।`
        : `\n…plus ${confirmed.length - shown} more in the AI Memory tab.`
    );
  }
  if (facts.length > 0) {
    lines.push(bn ? '\nআমি যা শিখেছি:' : '\nThings I have learned:');
    for (const fact of facts) lines.push(`- ${fact}`);
  }
  return lines.join('\n');
}
