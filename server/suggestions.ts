import type { PluginLifecycleEvents } from "@getpaseo/plugin/server";
import type { SuggestionSettings } from "../shared/settings";
import type { SuggestionRow } from "../shared/suggestion-row";
import { normalizeSuggestion } from "./filter";
import { invitesReply } from "./gate";
import { GENERATION_TIMEOUT_MS, type GenerateResult } from "./generate";
import { isDispatchedWorker } from "./labels";
import {
  buildPrompt,
  countUserMessages,
  lastAssistantMessage,
  lastUserMessage,
  type TimelineItem,
} from "./transcript";

/** The newest part of an agent's conversation, oldest item first. */
export interface RecentTimeline {
  items: readonly TimelineItem[];
  /** Earlier items exist that were not read. */
  hasOlder: boolean;
  /** The session's first user message when `hasOlder`; null when it could not be read. */
  firstUserMessage?: string | null;
}

/**
 * A completed turn, with its conversation read on demand. The hook's own `timeline` field is
 * always empty since Paseo 0.13, so history comes from the daemon's timeline instead.
 */
export type TurnEndedEvent = Pick<
  PluginLifecycleEvents["agent.turn_ended"],
  "agent" | "turnId" | "outcome"
> & {
  readTimeline(): Promise<RecentTimeline>;
  /**
   * The agent's labels, or null when they cannot be read. Absent when the host cannot read
   * them; then every top-level agent counts as one the developer talks to.
   */
  readLabels?(): Promise<Record<string, string> | null>;
};

/** Generations running at once across all agents; a free gateway may rate limit more. */
export const MAX_CONCURRENT_GENERATIONS = 2;
/** A run takes about three seconds; one started with less budget left would only be killed. */
const MIN_RUN_MS = 5_000;
/**
 * How much of the agent's last reply is kept with a recorded suggestion: enough for the reply
 * gate's list window, small enough to keep the history file readable.
 */
const CLOSING_CHARS = 1_200;

/** Writes this plugin's row for one agent; the same row id replaces the earlier row in place. */
export type RowWriter = (rowId: string, row: SuggestionRow) => Promise<void>;

export interface GenerationRequest {
  prompt: string;
  gatewayUrl: string;
  apiKey: string;
  model: string;
  fallbackModel: string;
  /** What is left of the budget after waiting for a slot. */
  timeoutMs: number;
  signal: AbortSignal;
}

export interface SuggestionCoordinatorDeps {
  /** Current settings, or null while they load or when they are invalid: then nothing is suggested. */
  settings(): SuggestionSettings | null;
  generate(request: GenerationRequest): Promise<GenerateResult | null>;
  /** A shown suggestion next to the message the developer actually sent after it. */
  record?(outcome: SuggestionOutcome): void;
  /** Every finished generation with the prompt it ran on, for replaying prompt variants. */
  recordPrompt?(run: GenerationRun): void;
  createRowId(): string;
  log(message: string): void;
  logError(message: string, error: unknown): void;
}

/** A run of the generator, kept so a prompt can be replayed against the same turn later. */
export interface GenerationRun {
  at: string;
  agentId: string;
  prompt: string;
}

export interface SuggestionOutcome {
  /** When the suggestion was shown, ISO time. */
  at: string;
  agentId: string;
  provider: string;
  cwd: string;
  model: string;
  elapsedMs: number;
  suggestion: string;
  actual: string;
  /** Sent exactly as suggested, Tab and Enter. */
  accepted: boolean;
  /** The message that opened the turn the suggestion answered. */
  openedBy: string | null;
  /** The end of the agent's last reply: what the suggestion was predicted from. */
  closing: string;
}

interface ShownSuggestion {
  at: string;
  model: string;
  elapsedMs: number;
  text: string;
  /** The message that opened the turn the suggestion answers; the next one must differ. */
  openedBy: string | null;
  /** The end of the agent's last reply. */
  closing: string;
}

interface AgentState {
  /** Generation in flight for the turn that just ended. */
  controller: AbortController | null;
  /** Row currently shown as `ready`, which the next turn must dismiss. */
  liveRowId: string | null;
  /** Last suggestion shown, compared with the next message once its turn ends. */
  shown: ShownSuggestion | null;
}

export interface SuggestionCoordinator {
  turnEnded(event: TurnEndedEvent, write: RowWriter, hookSignal: AbortSignal): Promise<void>;
  /** The suggestion no longer applies: a turn opened, or the agent closed or was archived. */
  invalidate(agentId: string, write: RowWriter): Promise<void>;
  dispose(): void;
}

type Release = () => void;

/** Hands out a fixed number of slots; waiters get them in order and give up on abort or timeout. */
function createSlots(limit: number) {
  let free = limit;
  const waiters: Array<(granted: boolean) => void> = [];

  function grant(): Release {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      // A freed slot goes straight to the next waiter.
      const next = waiters.shift();
      if (next) next(true);
      else free += 1;
    };
  }

  return {
    acquire(signal: AbortSignal, waitMs: number): Promise<Release | null> {
      if (signal.aborted) return Promise.resolve(null);
      if (free > 0) {
        free -= 1;
        return Promise.resolve(grant());
      }
      return new Promise((resolve) => {
        function settle(granted: boolean): void {
          clearTimeout(timer);
          signal.removeEventListener("abort", giveUp);
          const index = waiters.indexOf(settle);
          if (index !== -1) waiters.splice(index, 1);
          resolve(granted ? grant() : null);
        }
        function giveUp(): void {
          settle(false);
        }
        const timer = setTimeout(giveUp, waitMs);
        signal.addEventListener("abort", giveUp, { once: true });
        waiters.push(settle);
      });
    },
  };
}

export function createSuggestionCoordinator(deps: SuggestionCoordinatorDeps): SuggestionCoordinator {
  const agents = new Map<string, AgentState>();
  const slots = createSlots(MAX_CONCURRENT_GENERATIONS);

  function stateOf(agentId: string): AgentState {
    let state = agents.get(agentId);
    if (!state) {
      state = { controller: null, liveRowId: null, shown: null };
      agents.set(agentId, state);
    }
    return state;
  }

  async function writeSafely(write: RowWriter, rowId: string, row: SuggestionRow): Promise<void> {
    try {
      await write(rowId, row);
    } catch (error) {
      deps.logError(`Could not write suggestion row ${rowId}`, error);
    }
  }

  async function dismissLive(state: AgentState, write: RowWriter): Promise<void> {
    state.controller?.abort();
    state.controller = null;
    const rowId = state.liveRowId;
    state.liveRowId = null;
    if (rowId) await writeSafely(write, rowId, { status: "dismissed" });
  }

  return {
    async turnEnded(event, write, hookSignal) {
      const state = stateOf(event.agent.id);
      await dismissLive(state, write);

      const shown = state.shown;
      state.shown = null;

      // A worker another agent dispatched is answered by that agent, not by a person: no
      // suggestion, and nothing to record. Reading its conversation would only cost a fetch.
      if (event.agent.parentAgentId !== null) return;
      if (event.readLabels && isDispatchedWorker(await event.readLabels())) {
        deps.log(`No suggestion for agent ${event.agent.id}: dispatched worker`);
        return;
      }

      let timeline: RecentTimeline | null = null;
      async function read(): Promise<RecentTimeline | null> {
        if (timeline) return timeline;
        try {
          timeline = await event.readTimeline();
        } catch (error) {
          deps.logError(`Could not read the conversation of agent ${event.agent.id}`, error);
        }
        return timeline;
      }

      // Only a message sent after the suggestion says anything about it. Without a new one the
      // agent kept working on its own, and the old message would be counted again and again.
      if (shown && deps.record) {
        const actual = lastUserMessage((await read())?.items ?? []);
        if (actual !== null && actual !== shown.openedBy) {
          deps.record({
            at: shown.at,
            agentId: event.agent.id,
            provider: event.agent.provider,
            cwd: event.agent.cwd,
            model: shown.model,
            elapsedMs: shown.elapsedMs,
            suggestion: shown.text,
            actual,
            accepted: actual.trim() === shown.text,
            openedBy: shown.openedBy,
            closing: shown.closing,
          });
        }
      }

      if (event.outcome.kind !== "completed") return;
      const settings = deps.settings();
      if (!settings) return;
      const recent = await read();
      if (!recent) return;
      // One message is not a conversation to predict from, so the first exchange gets nothing.
      const hasHistory = recent.hasOlder || countUserMessages(recent.items) >= 2;
      if (!hasHistory) return;
      // Nothing to predict from a reply that asks nothing: no model call, no suggestion.
      const lastReply = lastAssistantMessage(recent.items);
      if (!invitesReply(lastReply)) {
        deps.log(`No suggestion for agent ${event.agent.id}: the last reply invites no answer`);
        return;
      }
      const prompt = buildPrompt(recent.items, {
        cwd: event.agent.cwd,
        title: event.agent.title,
        firstUserMessage: recent.hasOlder ? (recent.firstUserMessage ?? null) : null,
      });
      if (prompt.length === 0) return;
      // Cancelled while the dismissal was written: a listener added now would never hear the abort.
      if (hookSignal.aborted) return;

      const controller = new AbortController();
      const abortWithHook = () => controller.abort();
      hookSignal.addEventListener("abort", abortWithHook, { once: true });
      state.controller = controller;
      const startedAt = Date.now();
      let result: GenerateResult | null;
      try {
        // Waiting spends the same budget as the run, so the hook still ends in time.
        const release = await slots.acquire(controller.signal, GENERATION_TIMEOUT_MS - MIN_RUN_MS);
        if (!release || controller.signal.aborted) {
          release?.();
          if (state.controller === controller) state.controller = null;
          if (!controller.signal.aborted) {
            deps.log(`No suggestion for agent ${event.agent.id}: no free slot in time`);
          }
          return;
        }
        // Read again: a save while this waited applies to it, and settings that turned invalid
        // stop the run instead of sending the conversation with the values read before.
        const latest = deps.settings();
        if (!latest) {
          release();
          if (state.controller === controller) state.controller = null;
          deps.log(`No suggestion for agent ${event.agent.id}: settings changed while it waited`);
          return;
        }
        try {
          result = await deps.generate({
            prompt,
            gatewayUrl: latest.gatewayUrl,
            apiKey: latest.apiKey,
            model: latest.model,
            fallbackModel: latest.fallbackModel,
            timeoutMs: GENERATION_TIMEOUT_MS - (Date.now() - startedAt),
            signal: controller.signal,
          });
        } finally {
          release();
        }
      } catch (error) {
        if (state.controller === controller) state.controller = null;
        deps.logError(`Suggestion generation failed for agent ${event.agent.id}`, error);
        return;
      } finally {
        hookSignal.removeEventListener("abort", abortWithHook);
      }
      if (controller.signal.aborted || state.controller !== controller) return;
      state.controller = null;

      if (!result) return;
      const at = new Date().toISOString();
      deps.recordPrompt?.({ at, agentId: event.agent.id, prompt });
      for (const failure of result.failures) {
        deps.log(`Falling back for agent ${event.agent.id}: ${failure}`);
      }
      const by = `${result.model}, ${result.elapsedMs} ms`;
      const text = normalizeSuggestion(result.text, { lastAssistantText: lastReply });
      if (!text) {
        deps.log(`No suggestion for agent ${event.agent.id}: ${by} replied ${JSON.stringify(result.text)}`);
        return;
      }
      deps.log(`Suggested ${JSON.stringify(text)} for agent ${event.agent.id} (${by})`);
      state.shown = {
        at,
        model: result.model,
        elapsedMs: result.elapsedMs,
        text,
        openedBy: lastUserMessage(recent.items),
        closing: (lastReply ?? "").slice(-CLOSING_CHARS),
      };
      const rowId = deps.createRowId();
      // Claimed before the write, so a turn opening during it still dismisses this row.
      state.liveRowId = rowId;
      await writeSafely(write, rowId, { status: "ready", text });
    },

    async invalidate(agentId, write) {
      const state = agents.get(agentId);
      if (!state) return;
      await dismissLive(state, write);
    },

    dispose() {
      for (const state of agents.values()) state.controller?.abort();
      agents.clear();
    },
  };
}
