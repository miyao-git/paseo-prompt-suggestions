import { Platform } from "react-native";
import type { SuggestionEntry, SuggestionStore } from "./suggestion-store";
import { createTypingTracker } from "./typing";

/*
 * Paseo has no plugin API for a placeholder, so on web and desktop this module reaches the
 * composer's prompt editor through the DOM. Since Paseo 0.23 that editor is a rich-text one, not
 * a textarea (`packages/app/src/rich-text/engine/prompt-session.web.ts`): the editable element
 * carries `data-prompt-editor`, its placeholder is the `aria-placeholder` attribute, and the
 * app's stylesheet draws it while the element has `data-empty`
 * (`packages/app/src/rich-text/engine/prompt-editor-styles.web.ts`). Writing the suggestion into
 * `aria-placeholder` is therefore all it takes to show one, and the app itself hides it while the
 * prompt has text and shows it again once the prompt is empty.
 *
 * Filling the prompt goes through Paseo's composer API, so nothing here writes into the editor.
 * When anything cannot be proven, this module changes nothing and reports the composer as
 * unavailable, so the timeline card takes over.
 */

const PROMPT_EDITOR_SELECTOR = "[data-prompt-editor]";
const PLACEHOLDER_ATTRIBUTE = "aria-placeholder";
/** The app sets this on the editor while its prompt is empty, which is when the placeholder shows. */
const EMPTY_ATTRIBUTE = "data-empty";

// This plugin typechecks without the DOM library. Declare only what this module uses.
interface PromptEditor {
  readonly isConnected: boolean;
  readonly textContent: string | null;
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  hasAttribute(name: string): boolean;
}
interface EventTargetLike {
  matches(selector: string): boolean;
  closest(selector: string): unknown;
}
interface KeyDownEvent {
  key: string;
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  isComposing: boolean;
  target: unknown;
  preventDefault(): void;
  stopImmediatePropagation(): void;
}
interface InputLikeEvent {
  target: unknown;
}
declare const document: {
  body: object;
  querySelectorAll(selector: string): ArrayLike<PromptEditor>;
  addEventListener(type: "keydown", listener: (event: KeyDownEvent) => void, capture: boolean): void;
  addEventListener(type: "input", listener: (event: InputLikeEvent) => void, capture: boolean): void;
  removeEventListener(type: "keydown", listener: (event: KeyDownEvent) => void, capture: boolean): void;
  removeEventListener(type: "input", listener: (event: InputLikeEvent) => void, capture: boolean): void;
};
declare const MutationObserver: new (callback: () => void) => {
  observe(
    target: object,
    options: { childList: boolean; subtree: boolean; attributes: boolean; attributeFilter: string[] },
  ): void;
  disconnect(): void;
};
declare function requestAnimationFrame(callback: () => void): number;
declare function cancelAnimationFrame(handle: number): void;

export const isComposerBridgeSupported = Platform.OS === "web";

interface OwnedPlaceholder {
  original: string | null;
  applied: string;
}

/**
 * Shows each agent's suggestion as its composer placeholder and accepts it with Tab. Phone-sized
 * layouts keep the app's placeholder; the timeline card is the only place the suggestion shows.
 *
 * `accept` fills the agent's composer through Paseo's composer API and returns whether it could.
 * Without it nothing can be accepted, so the bridge stays out and the card shows instead.
 */
export function startComposerBridge(
  store: SuggestionStore,
  accept?: (agentId: string, text: string) => boolean,
): () => void {
  if (!isComposerBridgeSupported || !accept) return () => {};
  const fill = accept;
  let warned = false;

  const owned = new Map<PromptEditor, OwnedPlaceholder>();
  const typing = createTypingTracker();
  let frame: number | null = null;

  function schedule(): void {
    if (frame === null) frame = requestAnimationFrame(sync);
  }

  function sync(): void {
    frame = null;
    typing.prune(store.entries());
    if (store.isCompact()) {
      for (const editor of Array.from(owned.keys())) restorePlaceholder(editor);
      return;
    }
    const reached = new Set<string>();
    for (const editor of Array.from(document.querySelectorAll(PROMPT_EDITOR_SELECTOR))) {
      const agentId = agentIdOf(editor);
      const entry = agentId ? store.get(agentId) : undefined;
      if (agentId && entry) {
        // The composer reached, so the card stays away even while the suggestion is hidden.
        if (typing.hides(agentId, entry)) restorePlaceholder(editor);
        else showPlaceholder(editor, entry.text);
        reached.add(agentId);
      } else {
        restorePlaceholder(editor);
        if (!agentId && !warned && store.entries().size > 0) {
          warned = true;
          console.warn("[prompt-suggestions] Could not tell which agent a composer belongs to");
        }
      }
    }
    for (const editor of owned.keys()) {
      if (!editor.isConnected) owned.delete(editor);
    }
    for (const agentId of store.entries().keys()) {
      store.setComposerState(agentId, reached.has(agentId) ? "shown" : "unavailable");
    }
  }

  function showPlaceholder(editor: PromptEditor, text: string): void {
    const current = editor.getAttribute(PLACEHOLDER_ATTRIBUTE);
    if (current === text) return;
    const ownership = owned.get(editor);
    // Anything other than our own text is the app's placeholder, possibly re-rendered.
    const original = ownership && current === ownership.applied ? ownership.original : current;
    owned.set(editor, { original, applied: text });
    editor.setAttribute(PLACEHOLDER_ATTRIBUTE, text);
  }

  function restorePlaceholder(editor: PromptEditor): void {
    const ownership = owned.get(editor);
    if (!ownership) return;
    owned.delete(editor);
    if (editor.getAttribute(PLACEHOLDER_ATTRIBUTE) !== ownership.applied) return;
    if (ownership.original === null) editor.removeAttribute(PLACEHOLDER_ATTRIBUTE);
    else editor.setAttribute(PLACEHOLDER_ATTRIBUTE, ownership.original);
  }

  function onKeyDown(event: KeyDownEvent): void {
    const hasModifier = event.shiftKey || event.ctrlKey || event.metaKey || event.altKey;
    if (event.key !== "Tab" || hasModifier || event.isComposing) return;
    const accepted = acceptableSuggestion(event.target);
    if (!accepted) return;
    const { agentId, entry } = accepted;
    // Tab keeps its usual meaning when the composer cannot be filled.
    if (!fill(agentId, entry.text)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    store.remove(agentId);
    typing.forget(agentId);
  }

  function acceptableSuggestion(
    target: unknown,
  ): { agentId: string; entry: SuggestionEntry } | null {
    const editor = editorOf(target);
    if (!editor || !editor.hasAttribute(EMPTY_ATTRIBUTE) || store.isCompact()) return null;
    const agentId = agentIdOf(editor);
    const entry = agentId ? store.get(agentId) : undefined;
    if (!agentId || !entry || typing.hides(agentId, entry)) return null;
    return { agentId, entry };
  }

  // The app hides the placeholder while the prompt has text. What was typed is remembered all the
  // same, so that emptying the box after a stray keypress brings the suggestion back while a real
  // draft keeps it away.
  function onInput(event: InputLikeEvent): void {
    const editor = editorOf(event.target);
    if (!editor) return;
    const agentId = agentIdOf(editor);
    if (!agentId) return;
    typing.typed(agentId, store.get(agentId), editor.textContent?.length ?? 0);
    schedule();
  }

  const observer = new MutationObserver(schedule);
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: [PLACEHOLDER_ATTRIBUTE, EMPTY_ATTRIBUTE],
  });
  const unsubscribe = store.subscribe(schedule);
  document.addEventListener("keydown", onKeyDown, true);
  document.addEventListener("input", onInput, true);
  schedule();

  return () => {
    unsubscribe();
    observer.disconnect();
    document.removeEventListener("keydown", onKeyDown, true);
    document.removeEventListener("input", onInput, true);
    if (frame !== null) cancelAnimationFrame(frame);
    for (const editor of Array.from(owned.keys())) restorePlaceholder(editor);
  };
}

/** The prompt editor the event happened in: the target itself or the editor around it. */
function editorOf(target: unknown): PromptEditor | null {
  if (typeof target !== "object" || target === null) return null;
  const node = target as Partial<EventTargetLike>;
  if (typeof node.matches !== "function" || typeof node.closest !== "function") return null;
  if (node.matches(PROMPT_EDITOR_SELECTOR)) return target as PromptEditor;
  const ancestor = node.closest(PROMPT_EDITOR_SELECTOR);
  return ancestor && typeof ancestor === "object" ? (ancestor as PromptEditor) : null;
}

interface FiberLike {
  return: FiberLike | null;
  alternate: FiberLike | null;
  memoizedProps: Record<string, unknown> | null;
}

/**
 * The composer receives `agentId` and `workspaceId` as props, so the nearest fiber carrying both
 * names the agent. A fiber whose alternate disagrees is mid-update and proves nothing.
 */
function agentIdOf(editor: PromptEditor): string | null {
  const key = Object.keys(editor).find((name) => name.startsWith("__reactFiber$"));
  if (!key) return null;
  let node = (editor as unknown as Record<string, FiberLike | null>)[key] ?? null;
  for (; node; node = node.return) {
    const props = node.memoizedProps;
    if (!props || typeof props.agentId !== "string" || !("workspaceId" in props)) continue;
    const alternate = node.alternate?.memoizedProps;
    if (alternate && alternate.agentId !== props.agentId) return null;
    return props.agentId;
  }
  return null;
}
