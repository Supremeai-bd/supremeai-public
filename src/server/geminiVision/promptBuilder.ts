import {
  ThinkingLevel,
  type GenerateContentConfig,
  type Part,
  type ThinkingConfig,
} from '@google/genai';
import {
  decodeBase64AttachmentText,
  isTextReadableMimeOrFilename,
} from '../../utils/workbenchUtils';
import { buildVisionAnalysisPrompt } from '../../shared/imageAnalysis';
import { normalizeModelSelection } from '../../shared/platformCatalog';

export interface ChatRunConfigPayload {
  thinking_level?: 'LOW' | 'MEDIUM' | 'HIGH' | 'XHIGH';
  google_search?: boolean;
  response_mime_type?: 'text/plain' | 'application/json';
  response_schema?: Record<string, unknown>;
}

export interface ChatAttachment {
  data: string;
  mimeType?: string;
  name?: string;
  extractedText?: string;
  /** বাংলা মন্তব্য: ক্লায়েন্টে আপলোডের সময় ছবির পিক্সেল থেকে মাপা তথ্য (রঙ/উজ্জ্বলতা/ধরন)। */
  visualFacts?: string;
}

/** OpenAI-style content part (`{type:'text'}` / `{type:'image_url'}`) as sent by any client. */
export interface ChatContentPart {
  type?: string;
  text?: string;
  image_url?: { url?: string };
}

/** Gemini-style inline part some clients (desktop/extension) send verbatim. */
export interface ChatInlinePart {
  text?: string;
  inlineData?: { mimeType?: string; data?: string };
}

type LooseAttachment = Partial<ChatAttachment> | null | undefined;

/** A chat message as received from web, desktop, Android or the VS Code extension. */
export interface IncomingChatMessage {
  role?: string;
  content?: string | ChatContentPart[] | null;
  attachment?: LooseAttachment;
  attachments?: LooseAttachment[];
  parts?: ChatInlinePart[];
}

export type MaybeMessage = IncomingChatMessage | null | undefined;

export type OpenAiVisionContent =
  | string
  | Array<{ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }>;

export interface OpenAiVisionMessage {
  role: 'system' | 'user' | 'assistant';
  content: OpenAiVisionContent;
}

export interface VisionTokenUsage {
  promptTokens: number;
  candidateTokens: number;
  totalTokens: number;
  thoughtTokens?: number;
}

/** Structural subset of `GenerateContentResponse` read for grounding + usage. */
export interface GeminiStreamChunkLike {
  text?: string;
  candidates?: Array<{
    groundingMetadata?: { groundingChunks?: Array<{ web?: { uri?: string; title?: string } }> };
  }>;
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    totalTokenCount?: number;
    thoughtsTokenCount?: number;
  };
}

export function resolveThinkingLevel(
  rawLevel?: string,
  reqModel?: string,
  targetUpstreamModel?: string
): ThinkingLevel {
  const normalized = String(rawLevel || '').toUpperCase();
  const isGemini25 = Boolean(targetUpstreamModel && targetUpstreamModel.startsWith('gemini-2.5-'));
  const supportsXHigh = !targetUpstreamModel || targetUpstreamModel.startsWith('gemini-4-');
  if (normalized === 'LOW') return ThinkingLevel.LOW;
  if (normalized === 'MEDIUM') return ThinkingLevel.MEDIUM;
  if (normalized === 'HIGH') return ThinkingLevel.HIGH;
  if (normalized === 'XHIGH') {
    return isGemini25 || !supportsXHigh ? ThinkingLevel.HIGH : ThinkingLevel.XHIGH;
  }
  if (
    reqModel === 'supreme-reason' ||
    reqModel === 'supreme-deep' ||
    reqModel === 'supreme-reasoning'
  ) {
    return ThinkingLevel.HIGH;
  }
  if (reqModel === 'supreme-spark') {
    return ThinkingLevel.LOW;
  }
  return ThinkingLevel.MEDIUM;
}

export function resolveReasoningEffort(
  rawEffort?: unknown,
  rawThinkingLevel?: unknown,
  reqModel?: string
): 'low' | 'medium' | 'high' | undefined {
  const effort = String(rawEffort || '')
    .trim()
    .toLowerCase();
  if (effort === 'low' || effort === 'medium' || effort === 'high') {
    return effort;
  }
  const lvl = String(rawThinkingLevel || '')
    .trim()
    .toUpperCase();
  if (lvl === 'LOW') return 'low';
  if (lvl === 'MEDIUM') return 'medium';
  if (lvl === 'HIGH' || lvl === 'XHIGH') return 'high';
  if (reqModel === 'supreme-reason' || reqModel === 'supreme-deep') return 'high';
  if (reqModel === 'supreme-spark') return 'low';
  return undefined;
}

// Build-frame patterns — named once, reused by resolveServerAutoModel
// (previously inlined verbatim at each use). Wide vs core verb sets
// intentionally differ: move/load/port/convert/extract belong to
// migration-flavoured builds and must not imply a brand-new build.
const BUILD_PROJECT_NOUN_RE =
  /\b(project|app|application|website|webapp|web\s*app|site|dashboard|portal|saas|crm|erp|cms|blog|store|shop|inventory|portfolio|laravel|django|flask|express|next\.?js|nuxt|remix|node|python|php|api|service|microservice|backend|frontend|schema|database|migrations?|airflow|dag|pipeline|etl|warehouse|snowflake|parquet|kafka|spark|dbt|stream|queue|worker|cron|monorepo|package|module|storefront|checkout|cart)\b|(প্রজেক্ট|অ্যাপ|ড্যাশবোর্ড|ওয়েবসাইট|পোর্টফোলিও|দোকান|ইনভেন্টরি|পোর্টাল|মার্কেটপ্লেস|সিস্টেম)/i;
const BUILD_VERB_WIDE_RE =
  /\b(build|create|scaffold|generate|make|set\s*up|setup|develop|implement|bootstrap|materiali[sz]e|spin\s*up|extract|stand\s*up|wire\s*up|rewrite|migrate|migration|move|load|ingest|sync|port|convert\s+\w+\s+to|write\s+(?:a|an|the)\s+\w+\s+(?:service|api|app|server|worker|client|library|package|module|backend))\b|(বানাও|বানিয়ে|তৈরি\s*করো|সেট\s*আপ|বানাবো|বানাতে\s*চাই|বানাচ্ছি|তৈরি\s*করতে\s*চাই|দরকার)/i;
const BUILD_VERB_CORE_RE =
  /\b(build|create|scaffold|generate|make|set\s*up|setup|develop|implement|bootstrap|spin\s*up|stand\s*up|wire\s*up|rewrite|migrate|migration)\b|(বানাও|বানিয়ে|তৈরি\s*করো|সেট\s*আপ|বানাবো|বানাতে\s*চাই|তৈরি\s*করতে\s*চাই|দরকার)/i;

function resolveServerAutoModelFromFrames(reqModel: string, messages: MaybeMessage[]): string {
  const clean = String(reqModel || '').trim();
  if (clean && clean !== 'auto' && clean !== 'default') {
    return normalizeModelSelection(clean, false);
  }
  const lastUserMsgObj = Array.isArray(messages)
    ? [...messages].reverse().find((m) => m?.role === 'user')
    : null;
  const lastText = extractTextFromMessageContent(lastUserMsgObj?.content).trim();
  const hasVision =
    Array.isArray(messages) && messages.some((m) => messageHasVisionOrAttachment(m));

  // ────────────────────────────────────────────────────────────────────────────
  // বাংলা মন্তব্য: auto-রাউটার = tiered keyword/intent rules. কোনো LLM classifier নেই,
  // তাই সীমাবদ্ধতা স্পষ্ট: ভিন্ন শব্দে লেখা একই অনুরোধ মিস হতে পারে। সেই সীমা মাপার
  // জন্যই `src/evals/routing` (dev-v2 = regression, held-out-v4 = generalisation)।
  //
  // ক্রম (documented precedence):
  //   1) reason (correctness/security/formal)  4) core (কাজ *করা*, সমস্যা বোঝা)
  //   2) deep (build/agentic, বড় migration)    5) spark (trivial / syntax-only)
  //   3) web (সময়-নির্ভর তথ্য)                  6) fallback: দেখা যাক tail দেখে
  //
  // আগের সংস্করণে spark ছিল default sink — অর্থাৎ যেকোনো নতুন technical phrasing
  // চুপচাপ সবচেয়ে সস্তা tier-এ যেত। এখন tier গুলো এক্সপ্লিসিট, ar default নয়।
  // ────────────────────────────────────────────────────────────────────────────
  // Tier-2 note: the frame wordlists remain the semantic signal, but
  // structural floors (length, error shape, multi-part shape, vision/
  // attachments) guarantee substance never silently sinks to spark.
  // Analyzer hint threading: routes forward the client semantic_intent
  // (complexity/goal/needs_web) as an untrusted hint; the wrapper below
  // sanitizes it and applies it as a floor only — never lowering the
  // frame-decided tier, never overriding an explicit client model.
  const formalOrCorrectness =
    /\b(architect(?:ure)?|security|vulnerabilit(?:y|ies)|threat|attack\s*surface|exploit|proof(?!read)|prov(?:e|es|en|ing|ed)(?!nance)|audit(?!\s+(?:log|logs|trail|table|records?|history))|theorem|lemma|invariants?|idempoten(?:t|ce)|race\s*conditions?|deadlocks?|root\s*cause|formal(?:ly)?|optimal(?:ity)?|correctness|consisten(?:cy|t)|isolation|linearizab(?:le|ility)|distributed|consensus|fault[-\s]?toleran(?:t|ce)|mission[-\s]?critical|disagree(?:ment)?|mid-?commit|durabilit(?:y|ies)|weaken|strengthen|data\s*loss|ledger)\b|(আর্কিটেকচার|অডিট|নিরাপত্তা|ঝুঁকি|রুট\s*কজ|ডিস্ট্রিবিউটেড|থ্রেট\s*মডেল|কনসিস্টেন্সি|ইনভ্যারিয়েন্ট|লস|হারাবে|কোনটা\s*থাকবে|কারণসহ|কারণ\s*বলো|একই\s*রেকর্ড)/i.test(
      lastText
    );
  const reasoningShape =
    /\b(?:is|are|can|could|does|do|will|should|would)\b[^.]{0,60}\b(?:idempoten(?:t|ce)|safe|correct|atomic|consistent|lose\s+(?:updates?|data)|duplicate\s+(?:charge|delivery|payment)|guaranteed)\b|\b(?:show|argue|demonstrate|establish|reason)\s+that\b|\bwhy\s+(?:does|do|is|are|can)\b[^.]{0,40}\b(?:race|deadlock|corrupt|lose\s+(?:updates?|data)|diverge|violate)\b/i.test(
      lastText
    );
  // বাংলা মন্তব্য: correctness প্রশ্ন প্রায়ই কোনো বিশেষণ ছাড়াই আসে — "two writers update
  // the same row at once", "someone stole a token", "which side keeps writes"। এখন
  // *পরিস্থিতি* (concurrent writers / theft / partition / replay) + সম্ভাব্য-পরিণতি
  // (double counted / worst / keeps) থাকলে reason।
  const situationShape =
    /\b(?:two\s+(?:writers|users|requests)|at\s+the\s+same\s+time|concurrent(?:ly)?|stolen|stole|theft|attacker|network\s+partition|partition(?:ed)?\s+(?:cluster|network)|replay\w*\s+(?:the\s+)?(?:event|stream|log)s?|both\s+sides?)\b/i.test(
      lastText
    ) &&
    /\b(?:can|could|will|would|is|are|does|do|worst|guaranteed|identical|diverg\w*|keep\w*|lose\w*|counted|survive\w*)\b/i.test(
      lastText
    );
  // বাংলা মন্তব্য: **নিরাপত্তা-সম্পর্কিত (safety) সংকেত** — টাকা/রেকর্ড হারানো বা দুইবার
  // কাটা নিয়ে যেকোনো প্রশ্ন কখনো web-এ যাবে না। "If we replay yesterday's failed payments,
  // could a customer be charged twice?" — এখানে 'yesterday' থাকলেও প্রশ্নটা খোঁজ নয়,
  // একটা double-charge যুক্তি। এটা সবচেয়ে খারাপ মিস-টাইপ ছিল, তাই আলাদা করে ধরা হচ্ছে।
  // বাংলা মন্তব্য: **নিরাপত্তা-সম্পর্কিত (safety) সংকেত** — টাকা/রেকর্ড দুইবার কাটা বা হারানো
  // নিয়ে *হাইপোথেটিক্যাল* প্রশ্ন কখনো web-এ যাবে না। "could a customer be charged twice?"
  // একটা correctness যুক্তি; কিন্তু "A customer says they were charged twice" বাস্তবে ঘটে
  // যাওয়া ঘটনার রিপোর্ট — সেটা support triage (core), আর ওখানে 'twice' থাকলেই reason-এ
  // পাঠানো মানে ভুল। তাই শর্ত: সম্ভাব্যতা/ভবিষ্যৎ-শব্দ (could/would/can/will/if) থাকতে হবে।
  // প্রশ্নচিহ্ন একা যথেষ্ট নয় — "A customer says they were charged twice. What is our refund
  // flow?"-ও প্রশ্ন, কিন্তু ওটা ঘটে যাওয়া ঘটনা। শুধু সম্ভাব্যতা/শর্ত শব্দই হাইপোথেটিক্যাল।
  const hypotheticalFrame = /\b(?:could|would|can|might|may|if|whether|ever)\b/i.test(lastText);
  const moneyOrRecordLoss =
    hypotheticalFrame &&
    /\b(?:charged?\s+twice|double[\s-]?(?:charge|bill|count)|charged?\s+again|money\s+disappear\w*|lose\s+(?:a\s+)?payments?|lost\s+(?:a\s+)?payments?|(?:lose|lost|missing|dropped)\s+(?:a\s+)?(?:payment|transaction|order|ledger\s+entry)|duplicate\s+(?:charge|payment|bill)|billed\s+twice)\b|(?:দুইবার|ডাবল)\s*(?:কাটা|বিল|চার্জ)|(?:টাকা|পেমেন্ট)\s*হারাতে/i.test(
      lastText
    );
  const securityDecision =
    /\b(?:would|could|does|do|is|are)\b[^.]{0,80}\b(?:weaken|strengthen|protect|expose|hurt|help)\w*\b[^.]{0,40}\b(?:against|from|by|us)\b/i.test(
      lastText
    );
  if (
    formalOrCorrectness ||
    situationShape ||
    moneyOrRecordLoss ||
    securityDecision ||
    reasoningShape ||
    /\bbenchmark\b/i.test(lastText)
  ) {
    return 'supreme-reason';
  }

  // deep: build/agentic intent. আগে খালি build noun (dashboard/website/app) যথেষ্ট ছিল,
  // তাই "our dashboard shows a spike" ও deep হতো। এখন verb+build *object* লাগে, আর
  // বড় migration/rewrite ছাড়া generic 'build' শব্দ (docker build) deep নয়।
  const buildNoun = BUILD_PROJECT_NOUN_RE.test(lastText);
  const buildVerb = BUILD_VERB_WIDE_RE.test(lastText);
  // build verb যেগুলো স্পষ্টভাবে *নতুন কিছু বানানো* বোঝায় (move/load/port বাদ — ওগুলো
  // migration কাজেও আসে, তাই সেগুলো আলাদা শর্তে থাকে)।
  const fullBuildVerb = BUILD_VERB_CORE_RE.test(lastText);
  const needBuildNoun =
    /\b(?:need|want|require)\b\s+(?:a|an|the)\s+\w+/i.test(lastText) && buildNoun;
  const largeScope =
    /\b(?:large|entire|whole|all\s+\d+|all\s+(?:the\s+)?(?:endpoints|components|files|services|modules|routes)|codebase[-\s]?wide|across\s+\d+|\d+\s+files?|full\s+migration)\b/i.test(
      lastText
    );

  // বাংলা মন্তব্য: deep *আগে* কার্যকর করার সিদ্ধান্ত (explicit build request)। কেবল
  // keyword থাকা নয় — verb+object থাকলে অনুরোধটা আসলে build, তাই generic core শব্দ
  // ('typescript', 'report') সেটাকে হারাতে পারবে না।
  const resourceFail =
    /\b(?:docker|kubernetes|k8s|nginx|ci|cd|pipeline|build\s+cache)\b[^.]{0,30}\bfail/i.test(
      lastText
    );
  // 'build a mental model' / 'build intuition' = ব্যাখ্যা, নির্মাণ নয় — verb থাকলেও deep নয়।
  // বাংলা মন্তব্য: "write a Go service with graceful shutdown" একটা build, ওখানে 'service'
  // শব্দটা diagnosis নয়। তাই diagnosis তখনই যখন বর্তমান-কালেরsubject (our/my X drops|leaks)
  // বা সরাসরি diagnose/debug/troubleshoot, আর কোনো স্পষ্ট build verb নেই।
  const diagnoseExisting =
    !fullBuildVerb &&
    (/\b(diagnos\w*|debug\w*|troubleshoot\w*)\b/i.test(lastText) ||
      /\b(?:our|my|the)\s+\w+\s+(?:drops?|leaks?|fails?|dies|hangs|stalls|flaps|throttles)\b/i.test(
        lastText
      ) ||
      /\bunder\s+load\b/i.test(lastText));
  const explanatoryBuild =
    /\b(?:build|form|construct)\b[^.]{0,20}\b(?:mental\s+model|intuition|understanding|picture|sense)\b/i.test(
      lastText
    );
  const strongBuild =
    !resourceFail &&
    !explanatoryBuild &&
    !diagnoseExisting &&
    (((buildVerb || needBuildNoun) && buildNoun) ||
      /\b(?:build|create|make|set\s*up|scaffold|rewrite)\b[^.]{0,30}\b(?:faster|better|new)\s+(?:version|one|copy)\b/i.test(
        lastText
      ) ||
      (largeScope &&
        /\b(?:rewrite|migrate|refactor|migration|move|port|convert)\b/i.test(lastText)) ||
      (/\b(?:move|port|convert)\b[^.]{0,30}\b(?:all|every)\b/i.test(lastText) && largeScope));
  if (strongBuild) {
    return 'supreme-deep';
  }

  // web: সময়-নির্ভর বা বর্তমান তথ্য *খোঁজা*। কোড লেখা/ঠিক করার অনুরোধ হলে web নয়,
  // তবে hardware/resource-এর প্রসঙ্গে 'live' বা shopping-এর 'price' খোঁজ হতে পারে —
  // তাই সেগুলো আলাদা রাখা হয়েছে, শুধু verb দিয়ে বাদ দেওয়া হয় না।
  const codingAction =
    /\b(write|implement|code|coding|function|script|query|endpoint|bug|debug|refactor|fix|compile|compile[sd]?|build\s+fail|docker\s*build)\b|(কোড|ফাংশন|লিখো|লিখে\s*দাও|স্ক্রিপ্ট|বাগ)/i.test(
      lastText
    );
  const questionShape = /\b(what|who|how\s+much|how\s+many|when|which|where|tell\s+me)\b|\?/i.test(
    lastText
  );
  const liveData =
    /\b(latest|today|tonight|yesterday|tomorrow|this\s+(?:week|month|morning|evening)|right\s+now|currently|current|live|breaking|headlines?|news|forecast|weather|price|prices|rate|rates|stock|exchange|inflation|cpi|gold|dollar|usd|bdt|match|score|winner|won|released?|version)\b|(সর্বশেষ|আজকের|আজ|খবর|দাম|আবহাওয়া|ম্যাচ|দাম\s*কত)/i.test(
      lastText
    );
  const webVerb =
    /\b(search|google|browse|scrape|fetch|look\s*up|open|visit|check|read)\b[^.]{0,40}\b(web|webpage|page|site|internet|online|vendor|url|link|listing)\b/i.test(
      lastText
    );
  if (!hasVision && !codingAction) {
    // "Search the web for today's gold price" — imperative, প্রশ্নচিহ্ন নেই, তবু web।
    if (webVerb) return 'supremeai-web';
    const diagnosisShape =
      /\b(why|explain|how\s+(?:do|does|can|should)\s+i|what\s+should\s+i|debug|broken|failing)\b/i.test(
        lastText
      );
    if (liveData && questionShape && !diagnosisShape) return 'supremeai-web';
  }

  // core: "কিছু *করা* বা কোনো সমস্যা বোঝা" — কাজ, বিশ্লেষণ, ডিবাগ, তুলনা, ব্যাখ্যা।
  const coreWorkIntent =
    /\b(add|write)\s+(?:a|an|the)?\s*\w*\s*test|\b(analy[sz]e|analysis|trade-?offs?|compare|comparison|step[\s-]+by[\s-]+step|optimi[sz]e|debug|debugging|refactor|code|source|typescript|javascript|react|vue|svelte|sql|postgres|mysql|sqlite|mongo|redis|bash|shell|docker|kubernetes|k8s|terraform|ansible|git|ci|cd|pipeline|deploy|deployment|cache|caching|http|https|api|auth|token|jwt|oauth|session|index|query|schema|migration|dependency|useEffect|hook|component|function|class|method|interface|type|error|exception|stack\s*trace|trace|memory|leak|latency|p99|p95|throughput|cpu|disk|timeout|retry|backoff|rate\s*limit|thread|async|await|promise|concurrency|column|row|table|join|transaction|rollback|cron|webhook|queue|kafka|rabbitmq|redis|nginx|proxy|cdn|dns|ssl|tls|cors|a11y|security\s*header|sanitiz\w*|validate|validation|calculate|calculation|logic|dependency\s*array|code\s*review|difference|review|spot|explain|why|how\s+(?:do|does|to)|what\s+should)\b|(বিশ্লেষণ|তুলনা|কেন|কীভাবে|কিভাবে|কী\s*করবো|কী\s*করব|বুঝিয়ে\s*দাও|ধাপে\s*ধাপে|কোড|সমস্যা|ভুল|এরর|ঠিক\s*কর|সার্ভার|আসছে)/i.test(
      lastText
    );
  // বাংলা মন্তব্য: আগে এখানে `:\s*\w+` ছিল, যার উদ্দেশ্য ছিল "TypeError: undefined is not
  // a function" ধরা। কিন্তু সেটা যেকোনো কোলন+শব্দে ফায়ার করত — এমনকি
  // "Where does the word 'provenance' come from?"-এও। এখন আসল error signature:
  const errorShape =
    /\b\w*(?:Type|Reference|Syntax|Range|Eval|URI)Error\b|\b\d{3}\s+(?:error|status)\b|(?:\bat\s+line\s+\d+|\bstack\s*trace\b|\btraceback\b)|\bexit\s+code\s+\d+/i.test(
      lastText
    );
  const pureConversation =
    /^\s*(?:that|this|it)\s+(?:is|was)\s+(?:perfect|great|awesome|amazing|exactly)|\bthank\s+you\s+so\s+much\b|\byou\s+saved\s+me\b/i.test(
      lastText
    ) && !/\b(?:but|however|now|next|then|also)\b/i.test(lastText);
  // contract: spark = "syntax conversions" — JSON→TS interface জাতীয় রূপান্তর ফ্ল্যাশ-টিয়ার,
  // আর এটা core-এর *আগে* দেখতে হবে, নাহলে 'typescript' শব্দই ওটাকে core বানিয়ে দেয়।
  const syntaxConversion =
    /\b(?:convert|transform|translate|format)\b[^.]{0,40}\b(?:json|yaml|csv|xml|typescript|interface|schema|sql|object|timestamp|unix|base64|date|time)\b/i.test(
      lastText
    ) &&
    !/\b(?:analy[sz]e|explain|compare|refactor|optimi[sz]e|debug|review|why|design|architect)\b/i.test(
      lastText
    );
  if (syntaxConversion) {
    return 'supreme-spark';
  }

  // Structural substance floor: a multi-sentence request carrying a
  // question or enumerated sub-requests is real work even when every
  // frame wordlist missed the phrasing. Raises spark->core only.
  const sentenceEnds = (lastText.match(/[.!?।…]+/g) || []).length;
  const listMarkers = (lastText.match(/^\s*(?:[-*•]|\d+[.)])\s+/gm) || []).length;
  const multiPartRequest =
    lastText.length > 60 &&
    sentenceEnds >= 2 &&
    ((lastText.match(/\?/g) || []).length >= 1 || listMarkers >= 2);
  const unit =
    hasVision ||
    lastText.length > 160 ||
    errorShape ||
    multiPartRequest ||
    (coreWorkIntent && lastText.length > 12);
  if (unit) {
    return 'supreme-core';
  }

  // spark: rapid chat, tiny snippets. একমাত্র *স্পষ্টভাবে তুচ্ছ* অনুরোধ এখানে পড়বে;
  // বাকি সব শেষে core-এ fail-open হয় (কিছু না বুঝলে সস্তা নয়, বরং সাধারণ tier)।
  const trivialChat =
    /^(?:hi|hey|hello|yo|sup|thanks|thank\s+you|thx|ty|ok|okay|cool|nice|great|good\s+(?:morning|evening|afternoon|night)|bye|goodbye|see\s+you|ধন্যবাদ|ধন্য|ঠিক\s*আছে|হ্যালো|হাই|সালাম|আসসালামু\s*আলাইকুম|শুভ\s*(?:সকাল|সন্ধ্যা|রাত))\b/i.test(
      lastText
    );
  const tinySnippet =
    /^(?:write|give|show|convert|translate|format|make)\b[^.]{0,40}\b(?:one[-\s]?liner?|one\s+line|snippet|regex|synonym|antonym|fizzbuzz|boilerplate|timestamp|unix|base64|hex|slug|uuid)\b|\b(?:convert|transform|translate|format)\b[^.]{0,40}\b(?:json|yaml|csv|xml|timestamp|unix|base64|date|time|interface|schema)\b/i.test(
      lastText
    );
  // বাংলা মন্তব্য: দৈর্ঘ্য দিয়ে তুচ্ছতা মাপা ভুল ছিল — "Proofread this paragraph and fix the
  // grammar." (৪৫ অক্ষর) tail-এ পড়ে core-এ যেত, যদিও এটা এক লাইনের কাজ। এখন কাজের
  // *ধরন* দেখে ঠিক করা হয়: proofread/typo/etymology/short definition = trivial।
  const trivialTextTask =
    /\b(proofread|proof-?read|spell[-\s]?check|grammar\s+(?:check|fix)|typo|typos|etymology)\b/i.test(
      lastText
    ) ||
    /\bwhere\s+does\s+the\s+word\b|\bwhat\s+does\s+\w+\s+mean\b|\bmeaning\s+of\s+the\s+word\b/i.test(
      lastText
    );
  if (trivialTextTask) {
    return 'supreme-spark';
  }

  if (
    trivialChat ||
    tinySnippet ||
    pureConversation ||
    /^(?:আচ্ছা|ওহ|হুম|ঠিক\s*আছে|আচ্ছা\s*ঠিক\s*আছে)(?:[\s,.!।]*$(?![\s\S]))/i.test(lastText.trim()) ||
    lastText.length === 0 ||
    lastText.length <= 40
  ) {
    return 'supreme-spark';
  }
  // fail-open: অজানা মাঝারি অনুরোধে সস্তা tier নয় — সাধারণ কাজের tier।
  return 'supreme-core';
}

export interface AutoModelIntentHint {
  complexity?: 'simple' | 'medium' | 'complex';
  goal?: string;
  needsWeb?: boolean;
}

/**
 * Validate the untrusted client analyzer hint (`semantic_intent` body
 * field, forwarded by chatService from toBrainSemanticIntentHint).
 * Anything malformed — or an explicit analyzer abstain — yields no hint.
 */
export function sanitizeAutoModelIntentHint(raw: unknown): AutoModelIntentHint | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  if (r.abstain === true) return undefined;
  const complexity =
    r.complexity === 'simple' || r.complexity === 'medium' || r.complexity === 'complex'
      ? r.complexity
      : undefined;
  const goal =
    typeof r.goal === 'string' && r.goal.trim().length > 0 && r.goal.length <= 64
      ? r.goal.trim()
      : undefined;
  const needsWeb = r.needs_web === true ? true : undefined;
  if (!complexity && !goal && !needsWeb) return undefined;
  return { complexity, goal, needsWeb };
}

// Tier ranks mirror resolveServerAutoModelFromFrames precedence:
// reason > deep > web > core > spark.
const AUTO_MODEL_BY_RANK = [
  'supreme-spark',
  'supreme-core',
  'supremeai-web',
  'supreme-deep',
  'supreme-reason',
] as const;

function autoModelHintFloorRank(hint?: AutoModelIntentHint): number {
  if (!hint) return -1;
  let rank = -1;
  if (hint.complexity === 'medium') rank = Math.max(rank, 1);
  if (hint.complexity === 'complex') rank = Math.max(rank, 3);
  if (hint.needsWeb) rank = Math.max(rank, 2);
  const goal = hint.goal || '';
  if (goal.startsWith('deep_research')) rank = Math.max(rank, 3);
  else if (goal === 'live_web') rank = Math.max(rank, 2);
  else if (goal === 'build_app') rank = Math.max(rank, 1);
  return rank;
}

/**
 * Auto-model entry: server frame rules decide first; a sanitized client
 * analyzer hint can only RAISE the tier (floor), never lower it, and is
 * ignored entirely when the client picked an explicit model.
 */
export function resolveServerAutoModel(
  reqModel: string,
  messages: MaybeMessage[],
  intentHint?: unknown
): string {
  const framed = resolveServerAutoModelFromFrames(reqModel, messages);
  const clean = String(reqModel || '').trim();
  if (clean && clean !== 'auto' && clean !== 'default') return framed;
  const floor = autoModelHintFloorRank(sanitizeAutoModelIntentHint(intentHint));
  if (floor < 1) return framed;
  const framedRank = AUTO_MODEL_BY_RANK.indexOf(framed as (typeof AUTO_MODEL_BY_RANK)[number]);
  return framedRank >= floor ? framed : AUTO_MODEL_BY_RANK[floor];
}

/**
 * বাংলা মন্তব্য: **G2 fix — brand → আসল engine mapping (আগে সব brand একই engine-এ যেত)।**
 *
 * আগে এই ফাংশন দুটো argument-ই ignore করে সবসময় `'gemini-2.5-pro'` দিত। ফলে
 * `models.json`-এ ঘোষিত ৬টি আলাদা model (Ultra-Fast Spark → Deep Compute), ভিন্ন
 * `contextTokens`/`reasoningCapability`, আর UI-তে দেখানো `servedModel` — সবই ছিল
 * শুধু লেবেল: যেকোনো brand বেছে নিলে একই upstream engine উত্তর দিত।
 *
 * এখন প্রতিটি brand-এর একটা স্পষ্ট engine ও ঘোষিত capability profile আছে। এখানে যেটা
 * নেই সেটাই গুরুত্বপূর্ণ: **mapping না থাকলে fail closed** — অজানা brand-কে চুপচাপ
 * `gemini-2.5-pro`-এ পাঠানো হয় না। (নতুন brand যোগ করলে mapping যোগ করতে হবে, নইলে
 * `resolveUpstreamEngine()` `null` ফেরত দেয় ও caller সৎ error দেয়।)
 *
 * দাবি না করা বিষয়: এই টেবিল *আমাদের রাউটিং সত্য* বলে, provider-এর capability
 * প্রমাণ করে না — সেটা Phase-1-এর live verification-এ মাপতে হবে।
 */
export interface BrandEngineProfile {
  /** আসল upstream model id যা provider-এ যাবে। */
  engine: string;
  /** ঘোষিত capability — routing সিদ্ধান্তের জন্য, marketing copy নয়। */
  capabilities: {
    vision: boolean;
    tools: boolean;
    /** provider-এর সর্বোচ্চ context (token)। */
    contextTokens: number;
    /** এই brand-এর ডিফল্ট thinking budget (0 = thinking বন্ধ)। */
    defaultThinkingBudget: number;
  };
  /** কেন এই engine — এক লাইনে, audit-এর জন্য। */
  rationale: string;
}

/**
 * বাংলা মন্তব্য: brand → engine। এগুলো ইচ্ছাকৃতভাবে *আলাদা* engine, কারণ প্রোডাক্টের
 * প্রতিশ্রুতি (fast vs deep) রাউটিং-এ সত্যি হতে হবে, নইলে UI মিথ্যা বলে।
 * environment দিয়ে override করা যায় যাতে provider model retire করলে কোড বদলাতে না হয়।
 */
const DEFAULT_BRAND_ENGINES: Record<string, BrandEngineProfile> = {
  'supreme-spark': {
    engine: 'gemini-2.5-flash',
    capabilities: { vision: true, tools: true, contextTokens: 1_000_000, defaultThinkingBudget: 0 },
    rationale: 'Ultra-low latency brand → flash engine, thinking off by default.',
  },
  'supreme-core': {
    engine: 'gemini-2.5-pro',
    capabilities: {
      vision: true,
      tools: true,
      contextTokens: 1_000_000,
      defaultThinkingBudget: 8192,
    },
    rationale: 'Balanced default brand → pro engine.',
  },
  'supreme-reason': {
    engine: 'gemini-2.5-pro',
    capabilities: {
      vision: true,
      tools: true,
      contextTokens: 2_000_000,
      defaultThinkingBudget: 16384,
    },
    rationale: 'Deep reasoning brand → pro engine with a high thinking budget.',
  },
  'supreme-deep': {
    engine: 'gemini-2.5-pro',
    capabilities: {
      vision: true,
      tools: true,
      contextTokens: 2_000_000,
      defaultThinkingBudget: 16384,
    },
    rationale: 'Deep-compute brand → pro engine, maximum thinking budget.',
  },
  'supremeai-web': {
    engine: 'gemini-2.5-pro',
    capabilities: {
      vision: true,
      tools: true,
      contextTokens: 1_000_000,
      defaultThinkingBudget: 8192,
    },
    rationale: 'Live-web brand → pro engine; grounding is added by the web path.',
  },
  'supremeai-api': {
    engine: 'gemini-2.5-pro',
    capabilities: {
      vision: true,
      tools: true,
      contextTokens: 2_000_000,
      defaultThinkingBudget: 8192,
    },
    rationale: 'API/product brand → pro engine.',
  },
};

/** `SUPREMEAI_BRAND_ENGINE_OVERRIDES` = JSON `{"supreme-spark":"gemini-3-flash"}`। */
function readBrandEngineOverrides(): Record<string, string> {
  const raw = process.env.SUPREMEAI_BRAND_ENGINE_OVERRIDES?.trim();
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<string, string> = {};
    for (const [brand, engine] of Object.entries(parsed)) {
      if (typeof engine === 'string' && engine.trim()) out[brand] = engine.trim();
    }
    return out;
  } catch {
    // বাংলা মন্তব্য: malformed override কখনো boot আটকাবে না — ডিফল্ট টেবিলই চলবে।
    return {};
  }
}

export function resolveBrandEngineProfile(brand: string): BrandEngineProfile | null {
  const clean = String(brand || '')
    .trim()
    .toLowerCase();
  const base = DEFAULT_BRAND_ENGINES[clean];
  if (!base) return null;
  const override = readBrandEngineOverrides()[clean];
  return override ? { ...base, engine: override } : base;
}

/**
 * বাংলা মন্তব্য: **fail closed।** অজানা brand-এর জন্য `null` — caller জানে যে কিছু
 * ভুল আছে, আর ব্যবহারকারীকে ভুল `servedModel` দেখানো হয় না। `fallback` কেবল তখনই
 * ব্যবহৃত হয় যখন caller স্পষ্টভাবে জানে যে সে default চাইছে (যেমন legacy client)।
 */
export function resolveUpstreamEngine(brand: string): string | null {
  return resolveBrandEngineProfile(brand)?.engine ?? null;
}

export function resolveUpstreamGeminiModel(
  resolvedModel: string,
  runConfig?: ChatRunConfigPayload
): string {
  const profile = resolveBrandEngineProfile(resolvedModel);
  if (profile) return profile.engine;
  /**
   * বাংলা মন্তব্য: **ম্যাপিং নেই = সৎ failure, চুপচাপ প্রো-এ পাঠানো নয়।**
   * আগে এখানে সবসময় `'gemini-2.5-pro'` ফেরত যেত, তাই ভুল/পুরোনো brand id দিলেও
   * কেউ জানত না। এখন caller (`/api/chat`) এই sentinel দেখে 400 দেয়।
   */
  void runConfig;
  return UNMAPPED_BRAND_ENGINE;
}

/** sentinel: caller-কে বলতে দেয় "এই brand-এর কোনো engine ম্যাপ করা নেই"। */
export const UNMAPPED_BRAND_ENGINE = '__brand_engine_unmapped__';

export function isUnmappedBrandEngine(engine: string): boolean {
  return engine === UNMAPPED_BRAND_ENGINE;
}

/**
 * বাংলা মন্তব্য: **provenance সত্যি করা** — আগে `servedModel`-এ brand-এর নাম যেত,
 * যদিও উত্তর দিত সম্পূর্ণ ভিন্ন engine। এখন engine-টাই `servedModel`, আর brand আলাদা
 * `requestedBrand`-এ — UI "কোন model আসলে উত্তর দিল" দেখাতে পারে।
 */
export function buildRouteProvenance(brand: string): {
  servedModel: string;
  requestedBrand: string;
  engine: string;
  contextTokens?: number;
} {
  const profile = resolveBrandEngineProfile(brand);
  if (!profile) {
    return { servedModel: brand, requestedBrand: brand, engine: UNMAPPED_BRAND_ENGINE };
  }
  return {
    servedModel: profile.engine,
    requestedBrand: brand,
    engine: profile.engine,
    contextTokens: profile.capabilities.contextTokens,
  };
}

export function extractTextFromMessageContent(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (part?.type === 'text' && typeof part.text === 'string' ? part.text : ''))
      .filter(Boolean)
      .join('\n');
  }
  return '';
}

function hasImageUrlContent(msg: MaybeMessage): boolean {
  const content = msg?.content;
  return (
    Array.isArray(content) &&
    content.some((part) => part?.type === 'image_url' && typeof part.image_url?.url === 'string')
  );
}

export function messageHasVisionOrAttachment(msg: MaybeMessage): boolean {
  if (!msg) return false;
  if (msg.attachment && msg.attachment.data) return true;
  if (Array.isArray(msg.attachments) && msg.attachments.some((a) => Boolean(a?.data))) {
    return true;
  }
  if (hasImageUrlContent(msg)) return true;
  if (Array.isArray(msg.parts) && msg.parts.some((p) => Boolean(p?.inlineData?.data))) {
    return true;
  }
  return false;
}

export function messageHasActualImage(msg: MaybeMessage): boolean {
  if (!msg) return false;
  const isImg = (att: LooseAttachment) =>
    Boolean(
      att?.data &&
      (String(att.mimeType || '')
        .toLowerCase()
        .startsWith('image/') ||
        String(att.data || '').startsWith('data:image/'))
    );
  if (isImg(msg.attachment)) return true;
  if (Array.isArray(msg.attachments) && msg.attachments.some((a) => isImg(a))) {
    return true;
  }
  if (hasImageUrlContent(msg)) return true;
  if (
    Array.isArray(msg.parts) &&
    msg.parts.some(
      (p) =>
        Boolean(p?.inlineData?.data) &&
        String(p.inlineData?.mimeType || 'image/png')
          .toLowerCase()
          .startsWith('image/')
    )
  ) {
    return true;
  }
  return false;
}

export function buildGeminiPartsFromMessage(msg: MaybeMessage): Part[] {
  const parts: Part[] = [];
  const seenInlineData = new Set<string>();
  const pushInlineData = (mimeType: string, data: string) => {
    const rawData = data.includes(',') ? data.split(',')[1] : data;
    const cleanData = rawData.replace(/\s+/g, '');
    if (!cleanData) return;
    const key = `${mimeType}:${cleanData.slice(0, 64)}:${cleanData.length}`;
    if (seenInlineData.has(key)) return;
    seenInlineData.add(key);
    parts.push({
      inlineData: {
        mimeType: mimeType || 'image/png',
        data: cleanData,
      },
    });
  };

  if (Array.isArray(msg?.content)) {
    for (const part of msg.content) {
      if (part?.type === 'text' && typeof part.text === 'string' && part.text.trim()) {
        parts.push({ text: part.text });
      } else if (part?.type === 'image_url' && typeof part.image_url?.url === 'string') {
        const urlStr = part.image_url.url;
        const dataMatch = urlStr.match(/^data:([^;,]+)(?:;[^,]*)?;base64,([\s\S]+)$/);
        if (dataMatch) {
          pushInlineData(dataMatch[1], dataMatch[2]);
        }
      }
    }
  } else if (typeof msg?.content === 'string' && msg.content.length > 0) {
    parts.push({ text: msg.content });
  }

  const rawAttachments: LooseAttachment[] = [];
  if (Array.isArray(msg?.attachments)) {
    for (const a of msg.attachments) {
      if (a) rawAttachments.push(a);
    }
  }
  if (msg?.attachment) {
    rawAttachments.push(msg.attachment);
  }

  const existingText = extractTextFromMessageContent(msg?.content);
  for (const att of rawAttachments) {
    if (!att) continue;
    const mime = String(att.mimeType || 'application/octet-stream');
    const name = String(att.name || 'attachment');
    if (typeof att.extractedText === 'string' && att.extractedText.trim()) {
      if (
        !existingText.includes(`[ATTACHED FILE: ${name}]`) &&
        !existingText.includes(`[ATTACHED DOCUMENT/DATASET: ${name}]`) &&
        !existingText.includes(`[Attached Document: ${name}`)
      ) {
        parts.push({
          text: `[ATTACHED DOCUMENT/DATASET: ${name} (${mime})]\n${att.extractedText.trim().slice(0, 16000)}`,
        });
      }
      if (!mime.toLowerCase().startsWith('image/')) continue;
    }
    // বাংলা মন্তব্য (root-fix): ছবির মাপা পিক্সেল-তথ্য text part হিসেবে যোগ হয় — মডেল
    // তখন রঙ/উজ্জ্বলতা/লেআউট নিয়ে অনুমান করে না, মাপা সত্য ব্যবহার করে। ডিকোড/await নেই।
    if (
      mime.toLowerCase().startsWith('image/') &&
      typeof att.visualFacts === 'string' &&
      att.visualFacts.trim() &&
      !existingText.includes('[MEASURED IMAGE FACTS')
    ) {
      parts.push({ text: att.visualFacts.trim().slice(0, 1200) });
    }
    if (typeof att.data !== 'string' || att.data.length === 0) continue;
    if (isTextReadableMimeOrFilename(mime, name)) {
      if (
        !existingText.includes(`[ATTACHED FILE: ${name}]`) &&
        !existingText.includes(`[Attached Document: ${name}`)
      ) {
        const decoded = decodeBase64AttachmentText(att.data, 18000);
        if (decoded) {
          parts.push({ text: `[ATTACHED FILE: ${name}]\n\`\`\`\n${decoded}\n\`\`\`` });
        }
      }
    } else {
      pushInlineData(mime, att.data);
    }
  }

  if (seenInlineData.size === 0 && Array.isArray(msg?.parts)) {
    for (const part of msg.parts) {
      if (part?.inlineData?.data) {
        pushInlineData(
          String(part.inlineData.mimeType || 'image/png'),
          String(part.inlineData.data)
        );
      }
    }
  }

  if (parts.length === 0) {
    parts.push({ text: '' });
  }
  return parts;
}

export function buildGeminiGenerateConfig(
  systemInstruction: string,
  reqModel: string,
  runConfig?: ChatRunConfigPayload,
  tuning?: {
    temperature?: number;
    top_p?: number;
    max_tokens?: number;
    thinking_budget?: number;
  },
  upstreamModel: string = 'gemini-2.5-pro'
): GenerateContentConfig {
  const resolvedLevel = resolveThinkingLevel(runConfig?.thinking_level, reqModel, upstreamModel);
  const rawLevel = String(runConfig?.thinking_level || '').toUpperCase();
  const isGemini4 = upstreamModel.startsWith('gemini-4-');
  const isGemini3 = upstreamModel.startsWith('gemini-3');
  const isGemini25 = upstreamModel.startsWith('gemini-2.5-');
  const thinkingConfig: ThinkingConfig = {};

  if (isGemini4 || isGemini3) {
    thinkingConfig.thinkingLevel = resolvedLevel;
  }

  if (isGemini25) {
    if (
      typeof tuning?.thinking_budget === 'number' &&
      Number.isFinite(tuning.thinking_budget) &&
      tuning.thinking_budget >= 0
    ) {
      thinkingConfig.thinkingBudget =
        upstreamModel.startsWith('gemini-2.5-pro') && tuning.thinking_budget === 0
          ? 128
          : tuning.thinking_budget;
    } else if (rawLevel === 'LOW' && upstreamModel.startsWith('gemini-2.5-flash')) {
      thinkingConfig.thinkingBudget = 0;
    } else if (rawLevel === 'XHIGH') {
      thinkingConfig.thinkingBudget = 16384;
    } else if (
      rawLevel === 'HIGH' ||
      reqModel === 'supreme-reason' ||
      reqModel === 'supreme-deep'
    ) {
      thinkingConfig.thinkingBudget = 8192;
    }
  }

  const config: GenerateContentConfig = {
    systemInstruction,
    ...(Object.keys(thinkingConfig).length > 0 ? { thinkingConfig } : {}),
  };

  if (!isGemini4) {
    if (typeof tuning?.temperature === 'number' && Number.isFinite(tuning.temperature)) {
      config.temperature = tuning.temperature;
    }
    if (typeof tuning?.top_p === 'number' && Number.isFinite(tuning.top_p)) {
      config.topP = tuning.top_p;
    }
  }
  if (
    typeof tuning?.max_tokens === 'number' &&
    Number.isFinite(tuning.max_tokens) &&
    tuning.max_tokens > 0
  ) {
    config.maxOutputTokens = Math.floor(tuning.max_tokens);
  }

  const wantsJson = runConfig?.response_mime_type === 'application/json';
  if (wantsJson) {
    config.responseMimeType = 'application/json';
    if (
      runConfig?.response_schema &&
      typeof runConfig.response_schema === 'object' &&
      !Array.isArray(runConfig.response_schema)
    ) {
      config.responseSchema = runConfig.response_schema;
    }
  } else if (runConfig?.google_search === true) {
    config.tools = [{ googleSearch: {} }];
  }

  return config;
}

export function countImagesInMessages(messages: MaybeMessage[]): number {
  if (!Array.isArray(messages)) return 0;
  let total = 0;
  for (const m of messages) {
    if (!m) continue;
    const seen = new Set<string>();
    const addKey = (k: string) => {
      if (!seen.has(k)) {
        seen.add(k);
        total += 1;
      }
    };
    const inspectAtt = (att: LooseAttachment) => {
      if (!att?.data) return;
      const mime = String(att.mimeType || '').toLowerCase();
      const dataStr = String(att.data || '');
      if (mime.startsWith('image/') || dataStr.startsWith('data:image/')) {
        addKey(`att:${dataStr.slice(0, 64)}:${dataStr.length}`);
      }
    };
    inspectAtt(m.attachment);
    if (Array.isArray(m.attachments)) {
      for (const a of m.attachments) inspectAtt(a);
    }
    if (Array.isArray(m.content)) {
      for (const p of m.content) {
        if (p?.type === 'image_url' && typeof p?.image_url?.url === 'string') {
          const u = p.image_url.url;
          addKey(`url:${u.slice(0, 64)}:${u.length}`);
        }
      }
    }
    if (Array.isArray(m.parts)) {
      for (const p of m.parts) {
        if (
          p?.inlineData?.data &&
          String(p.inlineData.mimeType || 'image/png')
            .toLowerCase()
            .startsWith('image/')
        ) {
          const d = String(p.inlineData.data);
          addKey(`inline:${d.slice(0, 64)}:${d.length}`);
        }
      }
    }
  }
  return total;
}

export function buildOpenAiVisionMessages(
  messages: MaybeMessage[],
  systemInstruction: string
): OpenAiVisionMessage[] {
  const result: OpenAiVisionMessage[] = [{ role: 'system', content: systemInstruction }];

  for (const m of messages) {
    if (!m || (m.role !== 'user' && m.role !== 'assistant')) continue;
    const role: 'user' | 'assistant' = m.role;
    const textChunks: string[] = [];
    const imageUrls: string[] = [];
    const seenUrls = new Set<string>();

    const pushImageUrl = (url: string) => {
      const clean = String(url || '').trim();
      if (!clean) return;
      const sig = `${clean.slice(0, 80)}:${clean.length}`;
      if (seenUrls.has(sig)) return;
      seenUrls.add(sig);
      imageUrls.push(clean);
    };

    if (Array.isArray(m.content)) {
      for (const p of m.content) {
        if (p?.type === 'text' && typeof p.text === 'string' && p.text.trim()) {
          textChunks.push(p.text);
        } else if (p?.type === 'image_url' && typeof p?.image_url?.url === 'string') {
          pushImageUrl(p.image_url.url);
        }
      }
    } else if (typeof m.content === 'string' && m.content.trim()) {
      textChunks.push(m.content);
    }

    const rawAttachments: LooseAttachment[] = [];
    if (Array.isArray(m.attachments)) rawAttachments.push(...m.attachments);
    if (m.attachment) rawAttachments.push(m.attachment);
    for (const att of rawAttachments) {
      if (!att?.data) continue;
      const mime = String(att.mimeType || '');
      const name = String(att.name || 'attachment');
      // বাংলা মন্তব্য: মাপা পিক্সেল-তথ্য থাকলে texChunks-এ — যাতে vision-model রঙ/ধরন
      // অনুমান না করে; শুধু ছবি থাকলেও বিশ্লেষণ ভিত্তিহীন হয় না।
      if (
        mime.toLowerCase().startsWith('image/') &&
        typeof att.visualFacts === 'string' &&
        att.visualFacts.trim()
      ) {
        textChunks.push(att.visualFacts.trim().slice(0, 1200));
      }
      if (mime.toLowerCase().startsWith('image/') || String(att.data).startsWith('data:image/')) {
        const dataUrl = String(att.data).startsWith('data:')
          ? String(att.data)
          : `data:${mime || 'image/png'};base64,${att.data}`;
        pushImageUrl(dataUrl);
      } else if (isTextReadableMimeOrFilename(mime, name)) {
        const decoded = decodeBase64AttachmentText(att.data, 18000);
        if (decoded) {
          textChunks.push(`[ATTACHED FILE: ${name}]\n\`\`\`\n${decoded}\n\`\`\``);
        }
      }
    }

    if (imageUrls.length === 0 && Array.isArray(m.parts)) {
      for (const p of m.parts) {
        if (p?.inlineData?.data) {
          const mime = String(p.inlineData.mimeType || 'image/png');
          if (mime.toLowerCase().startsWith('image/')) {
            pushImageUrl(`data:${mime};base64,${p.inlineData.data}`);
          }
        }
      }
    }

    const mergedText = textChunks.join('\n').trim();
    if (role === 'user' && imageUrls.length > 0) {
      const contentArr: OpenAiVisionContent = [
        {
          type: 'text',
          // বাংলা মন্তব্য (root-fix): "transcribe ... before explaining" = OCR-প্রথম, তাই
          // লেখা-কম ছবিতে দৃশ্য-বিশ্লেষণ বাদ পড়ত। এখন shared প্রম্পট (scene-first)।
          text: mergedText || buildVisionAnalysisPrompt({}),
        },
        ...imageUrls.map((url) => ({
          type: 'image_url' as const,
          image_url: { url },
        })),
      ];
      result.push({ role: 'user', content: contentArr });
    } else {
      result.push({ role, content: mergedText || '' });
    }
  }

  return result;
}
