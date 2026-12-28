import { describe, expect, test } from "vitest";
import type { SuggestionEntry } from "../client/suggestion-store";
import { ACCIDENTAL_CHARS, createTypingTracker } from "../client/typing";

const entry = (text = "提交吧", at = 1): SuggestionEntry => ({
  text,
  at,
  composer: "pending",
});

describe("typing tracker", () => {
  test("shows a suggestion nobody typed over", () => {
    const typing = createTypingTracker();
    expect(typing.hides("agent-1", entry())).toBe(false);
  });

  test("hides while something is typed", () => {
    const typing = createTypingTracker();
    expect(typing.typed("agent-1", entry(), 1)).toBe(true);
    expect(typing.hides("agent-1", entry())).toBe(true);
  });

  test("comes back after a stray keypress is cleared", () => {
    const typing = createTypingTracker();
    typing.typed("agent-1", entry(), 1);
    expect(typing.typed("agent-1", entry(), 0)).toBe(false);
    expect(typing.hides("agent-1", entry())).toBe(false);
  });

  test("comes back after two characters, the longest accidental touch", () => {
    const typing = createTypingTracker();
    typing.typed("agent-1", entry(), 1);
    typing.typed("agent-1", entry(), ACCIDENTAL_CHARS);
    expect(typing.typed("agent-1", entry(), 0)).toBe(false);
  });

  test("stays hidden after a real draft is cleared", () => {
    const typing = createTypingTracker();
    typing.typed("agent-1", entry(), 12);
    expect(typing.typed("agent-1", entry(), 0)).toBe(true);
    expect(typing.hides("agent-1", entry())).toBe(true);
  });

  test("measures the draft by its longest state, not by what is left", () => {
    const typing = createTypingTracker();
    typing.typed("agent-1", entry(), 12);
    typing.typed("agent-1", entry(), 2);
    expect(typing.typed("agent-1", entry(), 0)).toBe(true);
  });

  test("a newer suggestion starts over", () => {
    const typing = createTypingTracker();
    typing.typed("agent-1", entry(), 12);
    expect(typing.hides("agent-1", entry("删掉吧", 2))).toBe(false);
    expect(typing.typed("agent-1", entry("删掉吧", 2), 0)).toBe(false);
  });

  test("keeps agents apart", () => {
    const typing = createTypingTracker();
    typing.typed("agent-1", entry(), 12);
    expect(typing.hides("agent-2", entry())).toBe(false);
  });

  test("forgets a suggestion that is gone", () => {
    const typing = createTypingTracker();
    typing.typed("agent-1", entry(), 12);
    expect(typing.typed("agent-1", undefined, 0)).toBe(false);
    expect(typing.hides("agent-1", entry())).toBe(false);
  });

  test("prunes suggestions that were retired or replaced", () => {
    const typing = createTypingTracker();
    typing.typed("agent-1", entry(), 12);
    typing.typed("agent-2", entry(), 12);
    const entries = new Map([["agent-2", entry()]]);
    typing.prune(entries);
    expect(typing.hides("agent-1", entry())).toBe(false);
    expect(typing.hides("agent-2", entry())).toBe(true);
  });

  test("forgets an agent on request", () => {
    const typing = createTypingTracker();
    typing.typed("agent-1", entry(), 12);
    typing.forget("agent-1");
    expect(typing.hides("agent-1", entry())).toBe(false);
  });
});
