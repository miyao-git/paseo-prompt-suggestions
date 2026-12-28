const MAX_CHARS = 200;
const MAX_WORDS = 30;
const MIN_WORDS = 2;

/** Single-word replies people really send to a coding agent. */
const SHORT_REPLIES = new Set([
  "yes",
  "yep",
  "sure",
  "ok",
  "okay",
  "continue",
  "proceed",
  "commit",
  "push",
  "deploy",
  "好",
  "好的",
  "可以",
  "继续",
  "提交",
  "推送",
]);

const SENTENCE_BREAK = /[.!?]\s+\S|[。！？]\s*\S/g;
/** Consent that names no action: "好的", "好的，继续", "OK". The developer never sent one. */
const VAGUE_CONSENT =
  /^(?:好的?|可以|行|嗯|ok|okay|sure|收到|明白|当然)[\s，,、。.!！]*(?:那|那就)?(?:继续|接着|然后|往下|开始|执行|好|吧)?[\s。.!！]*$/i;
/** Shorter than this is a phrase people really send, which the agent's reply may well contain. */
const MIN_ECHO_CHARS = 16;
const SENTENCE_BREAKS = /[\n。！？!?；;]+|\.\s+/;
const WRAPPING_TAG = /^<([a-z_-]+)>([\s\S]*)<\/\1>$/i;
const LEADING_LABEL =
  /^(suggestion|suggested (message|prompt|reply)|next message|reply|response|answer|建议|下一句|回复)\s*[:：]\s*/i;
const WRAPPING_QUOTES = /^(["'`“”‘’「」『』])([\s\S]*)\1$|^“([\s\S]*)”$|^「([\s\S]*)」$/;

const REJECTIONS: ReadonlyArray<readonly [string, (text: string, lower: string) => boolean]> = [
  ["no-suggestion", (_, lower) => /^(none|nothing|n\/a|no suggestion|no reply|silence)\b/.test(lower)],
  ["no-suggestion", (text) => /^(无|没有|不需要|暂无)/.test(text)],
  ["multi-line", (text) => /\n/.test(text)],
  ["formatting", (text) => /\*|^[-•#]\s/.test(text)],
  ["too-long", (text) => text.length > MAX_CHARS],
  ["question", (text) => /[?？]$/.test(text)],
  // Two short sentences are a common way to write a follow-up ("Fix it. Nothing else.").
  ["too-many-sentences", (text) => (text.match(SENTENCE_BREAK) ?? []).length > 1],
  ["agent-voice", (_, lower) => /^(i'll|i will|let me|here's|here is|i can|i've)\b/.test(lower)],
  ["agent-voice", (_, lower) => /^(sure|ok|okay)[,!]\s+i\b/.test(lower)],
  ["agent-voice", (text) => /^(我来|我会|我将|好的，我|下面我)/.test(text)],
  [
    "evaluative",
    (_, lower) =>
      /\b(thanks|thank you|looks good|sounds good|great|perfect|nice|awesome|well done)\b/.test(lower),
  ],
  ["evaluative", (text) => /(谢谢|感谢|很好|完美|不错|太棒)/.test(text)],
  ["label", (text) => /^\w+:\s/.test(text)],
  ["vague-consent", (text) => VAGUE_CONSENT.test(text)],
];

export interface SuggestionContext {
  /** The agent's last reply, to catch a prediction that only repeats what it just said. */
  lastAssistantText?: string | null;
}

/**
 * Cleans a raw model reply into one short next prompt, or returns null when the reply is not
 * something the user would plausibly send as-is.
 */
export function normalizeSuggestion(
  raw: string | null,
  context: SuggestionContext = {},
): string | null {
  if (raw === null) return null;
  const text = unwrap(raw.trim());
  if (text.length === 0) return null;
  const lower = text.toLowerCase();
  if (REJECTIONS.some(([, rejects]) => rejects(text, lower))) return null;
  if (!hasSensibleLength(text, lower)) return null;
  if (echoesAssistant(text, context.lastAssistantText)) return null;
  return text;
}

/** A prediction copied from the agent's own reply is the agent talking, not the developer. */
function echoesAssistant(text: string, assistantText: string | null | undefined): boolean {
  if (!assistantText) return false;
  const needle = squash(text);
  if (needle.length === 0) return false;
  // A whole sentence or line of the reply, or a long stretch of it. Short quotes of an offer
  // ("run the tests") are how people answer, so they stay.
  if (needle.length >= MIN_ECHO_CHARS && squash(assistantText).includes(needle)) return true;
  return assistantText.split(SENTENCE_BREAKS).some((sentence) => squash(sentence) === needle);
}

/** Case, spacing and punctuation aside, so a copy still matches. */
export function squash(text: string): string {
  return text.toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, "");
}

function unwrap(text: string): string {
  let current = text;
  for (let pass = 0; pass < 3; pass += 1) {
    const next = current
      .replace(WRAPPING_TAG, (_, __, inner: string) => inner)
      .replace(LEADING_LABEL, "")
      .replace(WRAPPING_QUOTES, (_, __, a?: string, b?: string, c?: string) => a ?? b ?? c ?? "")
      .trim();
    if (next === current) return next;
    current = next;
  }
  return current;
}

function hasSensibleLength(text: string, lower: string): boolean {
  if (text.startsWith("/")) return true;
  const words = countWords(text);
  if (words > MAX_WORDS) return false;
  if (words >= MIN_WORDS) return true;
  return SHORT_REPLIES.has(lower.replace(/[.!。！]$/, ""));
}

const segmenter = new Intl.Segmenter(undefined, { granularity: "word" });

/** Word count that also works for Chinese and Japanese, which do not separate words with spaces. */
export function countWords(text: string): number {
  let words = 0;
  for (const segment of segmenter.segment(text)) {
    if (segment.isWordLike) words += 1;
  }
  return words;
}
