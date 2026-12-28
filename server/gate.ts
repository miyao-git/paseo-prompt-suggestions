/**
 * Whether the agent's last reply asks for something, judged locally so that a turn nobody is
 * expected to answer costs no model call. A prediction is a guess about a reply the developer
 * is about to write; after a plain report of finished work there is nothing to guess from, and a
 * guess there is noise (see the plugin's history: suggestions after reports were never sent).
 */

/** Option lists run longer than the closing line, so they are read from further up. */
const LIST_TAIL_CHARS = 1_200;
const MIN_OPTION_LINES = 2;
/** A remark this short after a list still belongs to it ("以上，你选哪个？"). */
const TRAILING_CHARS = 120;

const QUESTION = /[?？]/;
const OFFER = /要不要|是否|需要我|要继续|继续吗|还是|或者|请确认|确认一下|选哪个|哪一个|哪种|哪个|建议|下一步/;
const OPTION_LINE = /^[ \t]*(?:[-*•·]|\d+[.)、]|[①②③④⑤⑥⑦⑧⑨⑩]|[A-Za-z][.)])[ \t]*\S/;

/**
 * True when `assistantText` closes on a question or an offer, or ends in a list of options to
 * choose from. Only the closing line counts for a question: one asked earlier and answered by
 * the rest of the reply is closed, not open. A list counts only when it is introduced or closed
 * by an offer or a question, so the bullet list of a report of what changed does not.
 */
export function invitesReply(assistantText: string | null): boolean {
  if (!assistantText) return false;
  const text = assistantText.trim();
  if (text.length === 0) return false;
  const lines = text.split("\n");
  if (asks(lastWithText(lines))) return true;
  return endsWithOptions(lines.slice(-LIST_TAIL_CHARS));
}

function asks(line: string): boolean {
  return QUESTION.test(line) || OFFER.test(line);
}

function endsWithOptions(lines: string[]): boolean {
  const options: number[] = [];
  lines.forEach((line, index) => {
    if (OPTION_LINE.test(line)) options.push(index);
  });
  const last = options.at(-1);
  const first = options[0];
  if (last === undefined || first === undefined || options.length < MIN_OPTION_LINES) return false;
  // A paragraph after the list is the conclusion; the list is then a record, not a choice.
  const after = lines.slice(last + 1).join("\n").trim();
  if (after.length > TRAILING_CHARS) return false;
  const before = lastWithText(lines.slice(0, first));
  return asks(after) || asks(before) || asks(lines[last]!);
}

/** The last line that has text in it. */
function lastWithText(lines: string[]): string {
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index]!.trim();
    if (line.length > 0) return line;
  }
  return "";
}
