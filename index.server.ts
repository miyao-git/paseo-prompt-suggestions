import type {
  PluginHookContext,
  PluginServerContext,
  PluginSettingsState,
} from "@getpaseo/plugin/server";
import { randomUUID } from "node:crypto";
import { appendFile, mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { setFlagsFromString } from "node:v8";
import { generateSuggestion, listModels } from "./server/generate";
import {
  createSuggestionCoordinator,
  type GenerationRun,
  type RecentTimeline,
  type RowWriter,
  type SuggestionOutcome,
} from "./server/suggestions";
import { listGatewayModels } from "./shared/rpc";
import {
  DEFAULT_GATEWAY_URL,
  type SuggestionSettings,
  suggestionSettings,
} from "./shared/settings";
import { SUGGESTION_ROW_KIND, SUGGESTION_ROW_VERSION } from "./shared/suggestion-row";

// This process checks every daemon message with one generated validator of about 11 MB
// (`safeParse_WSOutboundMessageSchema` in @getpaseo/protocol). Where Maglev is on, as on Node 24,
// Maglev compiles it again and again on a worker thread, and glibc keeps the native memory: a
// 3-minute load reached 2.2 GB, against 277 MB without Maglev. Turbofan already skips a function
// this large. The bundle runs before the daemon client connects, so this precedes the first
// message.
setFlagsFromString("--no-maglev");

function log(message: string): void {
  console.log(`[prompt-suggestions] ${message}`);
}

function logError(message: string, error: unknown): void {
  const detail = error instanceof Error ? error.message : String(error);
  console.error(`[prompt-suggestions] ${message}: ${detail}`);
}

function rowWriter(agentId: string, { paseo }: PluginHookContext): RowWriter {
  return async (rowId, row) => {
    await paseo.agents.ref(agentId).timeline.append({
      type: "plugin",
      id: rowId,
      kind: SUGGESTION_ROW_KIND,
      version: SUGGESTION_ROW_VERSION,
      data: row,
    });
  };
}

/** Timeline entries read after a turn: enough for the transcript's 24,000 characters. */
const RECENT_ENTRIES = 300;
/** Entries read from the start of a long session to find the message that opened it. */
const OPENING_ENTRIES = 10;

/**
 * Suggestions next to what was sent after them, one JSON object per line, for measuring how
 * often they hit. Stays on this host.
 */
const HISTORY_FILE = join(homedir(), ".paseo", "prompt-suggestions", "history.jsonl");
/** Every finished generation with the prompt it ran on, for replaying prompt variants. */
const PROMPTS_FILE = join(homedir(), ".paseo", "prompt-suggestions", "prompts.jsonl");

function appendLine(file: string, value: unknown): void {
  void mkdir(dirname(file), { recursive: true })
    .then(() => appendFile(file, `${JSON.stringify(value)}\n`, "utf8"))
    .catch((error) => logError(`Could not write ${file}`, error));
}

function recordOutcome(outcome: SuggestionOutcome): void {
  appendLine(HISTORY_FILE, outcome);
}

function recordPrompt(run: GenerationRun): void {
  appendLine(PROMPTS_FILE, run);
}

async function readRecentTimeline(
  agentId: string,
  { paseo }: PluginHookContext,
): Promise<RecentTimeline> {
  const timeline = paseo.agents.ref(agentId).timeline;
  const page = await timeline.refetch({ direction: "tail", limit: RECENT_ENTRIES });
  const items = page.entries.map((entry) => entry.item);
  if (!page.hasOlder) return { items, hasOlder: false };
  let firstUserMessage: string | null = null;
  try {
    // No cursor: the page starts at the oldest entry the daemon still holds.
    const opening = await timeline.refetch({ direction: "after", limit: OPENING_ENTRIES });
    const first = opening.entries.find((entry) => entry.item.type === "user_message")?.item;
    if (first?.type === "user_message") firstUserMessage = first.text;
  } catch (error) {
    logError(`Could not read the opening of agent ${agentId}`, error);
  }
  return { items, hasOlder: true, firstUserMessage };
}

/**
 * The agent's labels, or null when they cannot be read. Paseo's hook event does not carry them,
 * and its `parentAgentId` stays null for workers another agent dispatched, so the labels are what
 * tell a worker's turns from a conversation with the developer.
 */
async function readAgentLabels(
  agentId: string,
  { paseo }: PluginHookContext,
): Promise<Record<string, string> | null> {
  try {
    const snapshot = await paseo.agents.ref(agentId).refresh();
    return snapshot?.agent.labels ?? null;
  } catch (error) {
    logError(`Could not read the labels of agent ${agentId}`, error);
    return null;
  }
}

export default function contribute(server: PluginServerContext) {
  const settings = server.registerSettings(suggestionSettings);
  // Null until the first read and while the stored settings are invalid.
  let current: SuggestionSettings | null = null;
  let changed = false;
  function apply(state: PluginSettingsState<typeof suggestionSettings.schema>): void {
    if (state.status === "ready") {
      current = state.values;
    } else {
      current = null;
      logError("Settings are invalid, so no suggestions are made", state.error);
    }
  }
  // Saves apply live, without a plugin reload; a save that lands first wins over the initial read.
  const stopSettings = settings.subscribe((state) => {
    changed = true;
    apply(state);
  });
  void settings.read().then(
    (state) => {
      if (!changed) apply(state);
    },
    (error) => logError("Could not read settings", error),
  );

  const coordinator = createSuggestionCoordinator({
    settings: () => current,
    generate: (request) => generateSuggestion(request),
    record: recordOutcome,
    recordPrompt,
    // Row ids must stay unique across plugin reloads: daemon memory keeps earlier rows.
    createRowId: () => `suggestion-${randomUUID()}`,
    log,
    logError,
  });

  server.handle(listGatewayModels, async () => {
    const gatewayUrl = current?.gatewayUrl ?? DEFAULT_GATEWAY_URL;
    try {
      return { models: await listModels(gatewayUrl, current?.apiKey ?? ""), error: null };
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      return { models: [], error: `${gatewayUrl}: ${detail}` };
    }
  });

  const removers = [
    server.addHook("agent.turn.after", async ({ agent, turnId, outcome }, context) => {
      await coordinator.turnEnded(
        {
          agent,
          turnId,
          outcome,
          readTimeline: () => readRecentTimeline(agent.id, context),
          readLabels: () => readAgentLabels(agent.id, context),
        },
        rowWriter(agent.id, context),
        context.signal,
      );
    }),
    server.addHook("agent.turn.before", async (event, context) => {
      await coordinator.invalidate(event.agent.id, rowWriter(event.agent.id, context));
    }),
    server.addHook("agent.close.after", async (event, context) => {
      await coordinator.invalidate(event.agent.id, rowWriter(event.agent.id, context));
    }),
    server.addHook("agent.archive.after", async (event, context) => {
      await coordinator.invalidate(event.agent.id, rowWriter(event.agent.id, context));
    }),
  ];

  return () => {
    for (const remove of removers) remove();
    stopSettings();
    coordinator.dispose();
  };
}
