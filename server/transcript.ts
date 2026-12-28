import type { PluginLifecycleEvents } from "@getpaseo/plugin/server";

export type TimelineItem = PluginLifecycleEvents["agent.turn_ended"]["timeline"][number];

/**
 * About 9k tokens of mixed Chinese, English and code, 18k of pure Chinese: well inside a 200k
 * context, and fast enough on a small model.
 */
export const DEFAULT_BUDGET_CHARS = 24_000;
const MAX_ENTRY_CHARS = 4_000;
/** The last reply is where options and follow-ups are offered, so it keeps the most. */
const MAX_LAST_ENTRY_CHARS = 12_000;
const HEAD_CHARS = 300;
const MAX_TASK_CHARS = 2_000;
const STYLE_SAMPLES = 8;
const MAX_SAMPLE_CHARS = 300;

interface Entry {
  role: "User" | "Assistant" | "Tool" | "Error";
  text: string;
}

export interface PromptContext {
  cwd?: string | null;
  title?: string | null;
  /** The session's first user message, when it is older than the items read. */
  firstUserMessage?: string | null;
}

export function countUserMessages(timeline: readonly TimelineItem[]): number {
  return timeline.filter((item) => item.type === "user_message").length;
}

/** The newest user message, which opened the turn that just ended. */
export function lastUserMessage(timeline: readonly TimelineItem[]): string | null {
  for (let index = timeline.length - 1; index >= 0; index -= 1) {
    const item = timeline[index]!;
    if (item.type === "user_message") return item.text;
  }
  return null;
}

/** The newest agent reply, its consecutive chunks joined; null when the agent has not spoken. */
export function lastAssistantMessage(timeline: readonly TimelineItem[]): string | null {
  const entries = toEntries(timeline);
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index]!;
    if (entry.role === "Assistant") return entry.text;
  }
  return null;
}

/**
 * Everything the model reads besides its instructions: the workspace, the task the session
 * started with and the developer's earlier wording when the recent window lost them, then the
 * recent conversation. Empty when there is no conversation.
 */
export function buildPrompt(
  timeline: readonly TimelineItem[],
  context: PromptContext = {},
  budgetChars = DEFAULT_BUDGET_CHARS,
): string {
  const entries = toEntries(timeline);
  const { lines, firstKept } = recentLines(entries, budgetChars);
  if (lines.length === 0) return "";

  const sections: string[] = [];
  const about = [
    context.cwd ? `Workspace: ${context.cwd}` : null,
    context.title ? `Session title: ${context.title}` : null,
  ].filter((line) => line !== null);
  if (about.length > 0) sections.push(about.join("\n"));

  const dropped = entries.slice(0, firstKept);
  const droppedUsers = dropped.filter((entry) => entry.role === "User");
  const task = context.firstUserMessage ?? droppedUsers[0]?.text ?? null;
  if (task && task.trim()) {
    sections.push(`Task this session started with:\n${clip(task.trim(), MAX_TASK_CHARS, HEAD_CHARS)}`);
  }
  // Samples come only from what the window dropped; kept messages already show the wording.
  const samples = droppedUsers
    .slice(context.firstUserMessage ? 0 : 1)
    .slice(-STYLE_SAMPLES)
    .map((entry) => `- ${oneLine(clip(entry.text.trim(), MAX_SAMPLE_CHARS, MAX_SAMPLE_CHARS - 3))}`);
  if (samples.length > 0) {
    sections.push(`Earlier messages by this developer, for their wording:\n${samples.join("\n")}`);
  }

  sections.push(`Conversation:\n${lines.join("\n")}`);
  return sections.join("\n\n");
}

/** The recent conversation as plain lines, newest last, within `budgetChars`. */
export function buildTranscript(
  timeline: readonly TimelineItem[],
  budgetChars = DEFAULT_BUDGET_CHARS,
): string {
  return recentLines(toEntries(timeline), budgetChars).lines.join("\n");
}

function recentLines(entries: readonly Entry[], budgetChars: number) {
  const lines = entries.map((entry, index) => {
    const max = index === entries.length - 1 ? MAX_LAST_ENTRY_CHARS : MAX_ENTRY_CHARS;
    return `${entry.role}: ${clip(entry.text.trim(), max, HEAD_CHARS)}`;
  });
  const kept: string[] = [];
  let used = 0;
  let firstKept = lines.length;
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index]!;
    if (used + line.length > budgetChars && kept.length > 0) break;
    kept.unshift(line);
    used += line.length + 1;
    firstKept = index;
  }
  return { lines: kept, firstKept };
}

/** Assistant text can span several items, so consecutive chunks are joined. */
function toEntries(timeline: readonly TimelineItem[]): Entry[] {
  const entries: Entry[] = [];
  for (const item of timeline) {
    const entry = toEntry(item);
    if (!entry) continue;
    const previous = entries.at(-1);
    if (entry.role === "Assistant" && previous?.role === "Assistant") {
      previous.text += entry.text;
      continue;
    }
    entries.push(entry);
  }
  return entries.filter((entry) => entry.text.trim().length > 0);
}

function toEntry(item: TimelineItem): Entry | null {
  switch (item.type) {
    case "user_message":
      return { role: "User", text: item.text };
    case "assistant_message":
      return { role: "Assistant", text: item.text };
    case "tool_call":
      return { role: "Tool", text: `${item.name} (${item.status})` };
    case "error":
      return { role: "Error", text: item.message };
    default:
      return null;
  }
}

/** Keeps the opening and, above all, the end of a long message, where follow-ups are offered. */
function clip(text: string, max: number, head: number): string {
  if (text.length <= max) return text;
  const tail = max - head - 3;
  return `${text.slice(0, head)} … ${text.slice(text.length - tail)}`;
}

function oneLine(text: string): string {
  return text.replace(/\s*\n\s*/g, " / ");
}
