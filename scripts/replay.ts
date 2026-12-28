/**
 * Replays recorded turns through the plugin's own gate and filter, and optionally through the
 * gateway again, so a change to the prompt, the gate or the filter can be measured on the
 * developer's own conversations instead of guessed at.
 *
 *   npm run replay                                  gate and filter on what was shown
 *   npm run replay -- --live                        ask the model again with each stored prompt
 *   npm run replay -- --live --model group/deepseek-flash --system ./prompt.txt --tag v2
 *
 * Reads `history.jsonl` (suggestion next to what was sent) and `prompts.jsonl` (the prompt of
 * each generation) from `~/.paseo/prompt-suggestions/`, or from `--history` and `--prompts`.
 * Records written before `closing` and `openedBy` existed are counted for hit rates only.
 */
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { normalizeSuggestion, squash } from "../server/filter";
import { invitesReply } from "../server/gate";
import { parseCompletion, SYSTEM_PROMPT } from "../server/generate";

const DATA_DIR = join(homedir(), ".paseo", "prompt-suggestions");
const SETTINGS_FILE = join(
  homedir(),
  ".paseo",
  "plugin-settings",
  "prompt-suggestions",
  "suggestions.json",
);

interface HistoryRecord {
  at?: string;
  agentId?: string;
  model?: string;
  elapsedMs?: number;
  suggestion?: string;
  actual?: string;
  accepted?: boolean;
  /** Absent in records written before the plugin kept it. */
  openedBy?: string | null;
  /** Absent in records written before the plugin kept it. */
  closing?: string;
}

interface PromptRecord {
  at?: string;
  agentId?: string;
  prompt?: string;
}

interface Options {
  history: string;
  prompts: string;
  live: boolean;
  model: string;
  gatewayUrl: string;
  apiKey: string;
  system: string;
  append: string;
  tag: string;
}

function option(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  if (index === -1) return undefined;
  const value = process.argv[index + 1];
  if (value === undefined || value.startsWith("--")) {
    throw new Error(`--${name} needs a value`);
  }
  return value;
}

async function readJsonl<T>(file: string): Promise<T[]> {
  let text: string;
  try {
    text = await readFile(file, "utf8");
  } catch {
    return [];
  }
  const rows: T[] = [];
  for (const line of text.split("\n")) {
    if (line.trim().length === 0) continue;
    try {
      rows.push(JSON.parse(line) as T);
    } catch {
      // A line cut short by a restart says nothing; skip it.
    }
  }
  return rows;
}

async function readOptions(): Promise<Options> {
  let gatewayUrl = "http://127.0.0.1:3425/v1";
  let apiKey = "";
  let model = "group/deepseek-flash";
  try {
    const stored = JSON.parse(await readFile(SETTINGS_FILE, "utf8")) as {
      values?: { gatewayUrl?: string; apiKey?: string; model?: string };
    };
    gatewayUrl = stored.values?.gatewayUrl ?? gatewayUrl;
    apiKey = stored.values?.apiKey ?? apiKey;
    model = stored.values?.model ?? model;
  } catch {
    // No stored settings: the defaults above stand.
  }
  const systemFile = option("system");
  return {
    history: option("history") ?? join(DATA_DIR, "history.jsonl"),
    prompts: option("prompts") ?? join(DATA_DIR, "prompts.jsonl"),
    live: process.argv.includes("--live"),
    model: option("model") ?? model,
    gatewayUrl: option("gateway") ?? gatewayUrl,
    apiKey,
    system: systemFile ? await readFile(systemFile, "utf8") : SYSTEM_PROMPT,
    append: option("append") ?? "",
    tag: option("tag") ?? "current",
  };
}

/** Sent exactly as suggested, or as the start of what was sent. */
function hit(suggestion: string, actual: string): "exact" | "prefix" | "miss" {
  const shown = squash(suggestion);
  const sent = squash(actual);
  if (shown.length === 0) return "miss";
  if (shown === sent) return "exact";
  return sent.startsWith(shown) ? "prefix" : "miss";
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? 0;
}

function percent(part: number, whole: number): string {
  return whole === 0 ? "n/a" : `${Math.round((part / whole) * 100)}%`;
}

function line(label: string, value: string): void {
  console.log(`${label.padEnd(46)}${value}`);
}

async function main(): Promise<void> {
  const options = await readOptions();
  const records = await readJsonl<HistoryRecord>(options.history);
  if (records.length === 0) {
    console.log(`No records in ${options.history}`);
    return;
  }

  // A turn the agent ran on its own repeats the message before it; it says nothing about the
  // suggestion, so only the first record of such a run is kept.
  const usable: HistoryRecord[] = [];
  const lastByAgent = new Map<string, HistoryRecord>();
  let artifacts = 0;
  for (const record of records) {
    const actual = record.actual ?? "";
    const agentId = record.agentId ?? "";
    const previous = lastByAgent.get(agentId);
    const repeated =
      record.openedBy !== undefined
        ? actual === record.openedBy
        : previous !== undefined && previous.actual === actual;
    if (repeated) artifacts += 1;
    else usable.push(record);
    lastByAgent.set(agentId, record);
  }

  console.log(`\n${options.history}`);
  line("records", `${records.length} (${artifacts} without a new message, ${usable.length} usable)`);

  const withContext = usable.filter((record) => typeof record.closing === "string");
  line("with the agent's closing reply kept", `${withContext.length}`);

  // What the gate and the filter would do to the suggestions that were shown.
  let silenced = 0;
  let silencedHits = 0;
  let filtered = 0;
  let filteredHits = 0;
  let kept = 0;
  let keptExact = 0;
  let keptPrefix = 0;
  for (const record of withContext) {
    const suggestion = record.suggestion ?? "";
    const actual = record.actual ?? "";
    const outcome = hit(suggestion, actual);
    const scored = outcome !== "miss";
    if (!invitesReply(record.closing ?? null)) {
      silenced += 1;
      if (scored) silencedHits += 1;
      continue;
    }
    if (normalizeSuggestion(suggestion, { lastAssistantText: record.closing }) === null) {
      filtered += 1;
      if (scored) filteredHits += 1;
      continue;
    }
    kept += 1;
    if (outcome === "exact") keptExact += 1;
    if (outcome === "prefix") keptPrefix += 1;
  }
  if (withContext.length > 0) {
    console.log("\nGate and filter replayed on the suggestions that were shown");
    line("silenced by the reply gate", `${silenced} (${silencedHits} of them would have hit)`);
    line("dropped by the filter", `${filtered} (${filteredHits} of them would have hit)`);
    line("still shown", `${kept}`);
    line("  exact hit", `${keptExact} (${percent(keptExact, kept)})`);
    line("  hit as a prefix", `${keptPrefix} (${percent(keptPrefix, kept)})`);
  }

  const exact = usable.filter((record) => hit(record.suggestion ?? "", record.actual ?? "") === "exact");
  const prefix = usable.filter((record) => hit(record.suggestion ?? "", record.actual ?? "") === "prefix");
  console.log("\nWhat was shown, as recorded");
  line("exact hit", `${exact.length} (${percent(exact.length, usable.length)})`);
  line("hit as a prefix", `${prefix.length} (${percent(prefix.length, usable.length)})`);
  const latencies = new Map<string, number[]>();
  for (const record of usable) {
    if (typeof record.elapsedMs !== "number") continue;
    const model = record.model ?? "unknown";
    latencies.set(model, [...(latencies.get(model) ?? []), record.elapsedMs]);
  }
  for (const [model, values] of [...latencies].sort((a, b) => b[1].length - a[1].length)) {
    line(`median latency, ${model}`, `${Math.round(median(values))} ms over ${values.length}`);
  }

  if (!options.live) {
    console.log("\nAdd --live to ask the model again with each stored prompt.\n");
    return;
  }

  const prompts = new Map<string, string>();
  for (const record of await readJsonl<PromptRecord>(options.prompts)) {
    if (typeof record.at === "string" && typeof record.prompt === "string") {
      prompts.set(record.at, record.prompt);
    }
  }
  const replayable = usable.filter(
    (record) => typeof record.at === "string" && prompts.has(record.at) && typeof record.closing === "string",
  );
  console.log(
    `\nLive replay of ${replayable.length} turn(s) on ${options.model} [${options.tag}]` +
      `${prompts.size === 0 ? ` — no prompts in ${options.prompts}` : ""}`,
  );
  if (replayable.length === 0) return;

  let answered = 0;
  let shown = 0;
  let liveExact = 0;
  let livePrefix = 0;
  let dropped = 0;
  let failed = 0;
  const times: number[] = [];
  for (const record of replayable) {
    const prompt = prompts.get(record.at!) ?? "";
    const closing = record.closing ?? null;
    if (!invitesReply(closing)) continue;
    const startedAt = Date.now();
    let text = "";
    try {
      const response = await fetch(`${options.gatewayUrl.replace(/\/+$/, "")}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(options.apiKey ? { Authorization: `Bearer ${options.apiKey}` } : {}),
        },
        body: JSON.stringify({
          model: options.model,
          messages: [
            { role: "system", content: options.system },
            {
              role: "user",
              content: `${prompt}\n\n${options.append ? `${options.append}\n\n` : ""}The developer's next message:`,
            },
          ],
          max_tokens: 1024,
          reasoning: { effort: "low" },
          stream: false,
        }),
      });
      const body = await response.text();
      const parsed = parseCompletion(body);
      text = parsed.ok ? parsed.text : "";
      if (!parsed.ok) failed += 1;
    } catch {
      failed += 1;
    }
    times.push(Date.now() - startedAt);
    if (text.length === 0) continue;
    answered += 1;
    const cleaned = normalizeSuggestion(text, { lastAssistantText: closing });
    if (cleaned === null) {
      dropped += 1;
      continue;
    }
    shown += 1;
    const outcome = hit(cleaned, record.actual ?? "");
    if (outcome === "exact") liveExact += 1;
    if (outcome === "prefix") livePrefix += 1;
  }
  line("turns asked", `${times.length} (${failed} failed)`);
  line("model answered", `${answered} (${percent(answered, times.length)})`);
  line("dropped by the filter", `${dropped}`);
  line("shown", `${shown} (${percent(shown, times.length)})`);
  line("  exact hit", `${liveExact} (${percent(liveExact, shown)})`);
  line("  hit as a prefix", `${livePrefix} (${percent(livePrefix, shown)})`);
  line("median latency", `${Math.round(median(times))} ms`);
  console.log("");
}

await main();
