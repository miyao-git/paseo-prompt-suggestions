/**
 * Whether the agent's last reply asks for something, judged locally so that a turn nobody is
 * expected to answer costs no model call. A prediction is a guess about a reply the developer
 * is about to write; after a plain report of finished work there is nothing to guess from, and a
 * guess there is noise (see the plugin's history: suggestions after reports were never sent).
 */

/** Option lists run longer than the closing line, so they are read from further up. */
const LIST_TAIL_CHARS = 1_200;
const MIN_OPTION_LINES = 2;

const QUESTION = /[?？]/;
const OFFER = /要不要|是否|需要我|要继续|继续吗|还是|或者|请确认|确认一下|选哪个|哪一个|哪种|哪个|建议|下一步/;
const OPTION_LINE = /^[ \t]*(?:[-*•·]|\d+[.)、]|[①②③④⑤⑥⑦⑧⑨⑩]|[A-Za-z][.)])[ \t]*\S/gm;

/**
 * True when `assistantText` closes on a question or an offer, or ends in a list of options to
 * choose from. Only the closing line counts for a question: one asked earlier and answered by
 * the rest of the reply is closed, not open.
 */
export function invitesReply(assistantText: string | null): boolean {
  if (!assistantText) return false;
  const text = assistantText.trim();
  if (text.length === 0) return false;
  const closing = closingLine(text);
  if (QUESTION.test(closing) || OFFER.test(closing)) return true;
  const list = text.slice(-LIST_TAIL_CHARS);
  return (list.match(OPTION_LINE) ?? []).length >= MIN_OPTION_LINES;
}

/** The last line that has text in it. */
function closingLine(text: string): string {
  const lines = text.split("\n");
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index]!.trim();
    if (line.length > 0) return line;
  }
  return "";
}
