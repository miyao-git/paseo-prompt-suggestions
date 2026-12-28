import type { SuggestionEntry } from "./suggestion-store";

/**
 * Typing into the composer hides the suggestion, as in Claude Code. A stray keypress should not
 * cost it: what was typed is remembered, and when the box is emptied again the suggestion comes
 * back if nothing longer than this was typed. A real draft stays dismissed.
 */
export const ACCIDENTAL_CHARS = 2;

interface TypedAway {
  text: string;
  at: number;
  /** The longest the composer held since this suggestion appeared. */
  max: number;
}

export interface TypingTracker {
  /** True while the suggestion is hidden because something was typed into the composer. */
  hides(agentId: string, entry: SuggestionEntry | undefined): boolean;
  /** Records how much the composer holds; returns whether the suggestion is hidden now. */
  typed(agentId: string, entry: SuggestionEntry | undefined, length: number): boolean;
  /** Forgets suggestions that are gone or were replaced by a newer one. */
  prune(entries: ReadonlyMap<string, SuggestionEntry>): void;
  forget(agentId: string): void;
}

export function createTypingTracker(limit = ACCIDENTAL_CHARS): TypingTracker {
  const typed = new Map<string, TypedAway>();

  function isCurrent(state: TypedAway, entry: SuggestionEntry): boolean {
    return state.text === entry.text && state.at === entry.at;
  }

  return {
    hides(agentId, entry) {
      const state = typed.get(agentId);
      return entry !== undefined && state !== undefined && isCurrent(state, entry);
    },

    typed(agentId, entry, length) {
      if (!entry) {
        typed.delete(agentId);
        return false;
      }
      const state = typed.get(agentId);
      const current: TypedAway =
        state && isCurrent(state, entry) ? state : { text: entry.text, at: entry.at, max: 0 };
      if (length > 0) {
        typed.set(agentId, { ...current, max: Math.max(current.max, length) });
        return true;
      }
      // Emptied again: an accidental touch comes back, a real draft stays dismissed.
      if (current.max <= limit) {
        typed.delete(agentId);
        return false;
      }
      typed.set(agentId, current);
      return true;
    },

    prune(entries) {
      for (const [agentId, state] of typed) {
        const entry = entries.get(agentId);
        if (!entry || !isCurrent(state, entry)) typed.delete(agentId);
      }
    },

    forget(agentId) {
      typed.delete(agentId);
    },
  };
}
