import { Platform } from "react-native";

/*
 * Paseo has no plugin API for a placeholder, nor for an unmodified Tab, so the suggestion is
 * written into the app's own prompt editor: its `aria-placeholder`, which the app's stylesheet
 * draws while the prompt is empty (`packages/app/src/rich-text/engine/prompt-editor-styles.web.ts`).
 *
 * The editor is found from the plugin's own composer pill, which Paseo mounts beside that
 * composer, never from the whole document, and nothing is written into the editor itself: the
 * app's own placeholder is swapped for the suggestion and put back afterwards. The approach
 * follows wlrudxo/paseo-next-move-suggestion (MIT).
 */

const ROOT_SELECTOR = '[data-testid="message-input-root"]';
const EDITOR_SELECTOR = '.paseo-prompt-editor[contenteditable="true"][aria-placeholder]';
/** Marks the editor this module owns, so the stylesheet below applies to that one only. */
const MARKER_ATTRIBUTE = "data-prompt-suggestion";
const OWNED_SELECTOR = `.paseo-prompt-editor[data-empty][${MARKER_ATTRIBUTE}]`;
const TAB_HINT = "  ⇥\u00a0Tab";

/**
 * The app's placeholder is an absolutely positioned `::before`, which clips a long suggestion and
 * does not size the empty field. An in-flow `::after` wraps and grows it instead.
 */
const STYLES = `
  ${OWNED_SELECTOR}::before { display: none; }
  ${OWNED_SELECTOR}::after {
    content: attr(aria-placeholder);
    display: block;
    margin-top: -1lh;
    overflow-wrap: anywhere;
    color: var(--paseo-prompt-placeholder);
    pointer-events: none;
  }`;

// This plugin typechecks without the DOM library. Declare only what this module uses.
interface StyleElement {
  textContent: string | null;
  remove(): void;
}
interface DocumentLike {
  createElement(tag: "style"): StyleElement;
  readonly head: { append(node: StyleElement): void };
}
interface KeyEvent {
  key: string;
  /** Set while an input method composes; 229 is what browsers report for a composing key. */
  keyCode: number;
  isComposing: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  preventDefault(): void;
  stopPropagation(): void;
}
interface ElementLike {
  readonly parentElement: ElementLike | null;
  readonly ownerDocument: DocumentLike;
  querySelectorAll(selector: string): ArrayLike<ElementLike>;
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  hasAttribute(name: string): boolean;
  matches(selector: string): boolean;
  addEventListener(type: "keydown", listener: (event: KeyEvent) => void, capture: boolean): void;
  removeEventListener(type: "keydown", listener: (event: KeyEvent) => void, capture: boolean): void;
}

export const isComposerBridgeSupported = Platform.OS === "web";

export interface Preview {
  /** Detaches the suggestion and puts the app's own placeholder back. */
  dispose(): void;
}

/**
 * Shows `text` as the placeholder of the composer that `anchor` sits in, with Tab to accept it
 * and Escape to drop it. Null when that composer has no empty editor to write into.
 */
export function preview(
  anchor: unknown,
  text: string,
  accept: () => void,
  clear: () => void,
): Preview | null {
  const editor = findEditor(anchor);
  if (!editor) return null;
  const original = editor.getAttribute("aria-placeholder");
  const hint = `${text.replace(/\s+/g, " ")}${TAB_HINT}`;
  const style = editor.ownerDocument.createElement("style");
  style.textContent = STYLES;
  editor.ownerDocument.head.append(style);
  editor.setAttribute(MARKER_ATTRIBUTE, "");
  editor.setAttribute("aria-placeholder", hint);

  const onKeyDown = (event: KeyEvent): void => {
    // Anything the app or the developer changed since takes the key back.
    if (
      !editor.matches(OWNED_SELECTOR) ||
      editor.getAttribute("aria-placeholder") !== hint ||
      event.isComposing ||
      event.keyCode === 229 ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    if (event.key !== "Tab" && event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Tab") accept();
    else clear();
  };
  editor.addEventListener("keydown", onKeyDown, true);

  return {
    dispose() {
      editor.removeEventListener("keydown", onKeyDown, true);
      editor.removeAttribute(MARKER_ATTRIBUTE);
      style.remove();
      if (editor.getAttribute("aria-placeholder") !== hint) return;
      if (original === null) editor.removeAttribute("aria-placeholder");
      else editor.setAttribute("aria-placeholder", original);
    },
  };
}

/**
 * The one empty prompt editor inside the composer root above `anchor`. More than one root or
 * editor proves nothing about which composer this is, so nothing is written then.
 */
function findEditor(anchor: unknown): ElementLike | null {
  for (let node = anchor as ElementLike | null; node; node = node.parentElement) {
    const roots = node.querySelectorAll(ROOT_SELECTOR);
    if (roots.length === 0) continue;
    if (roots.length !== 1) return null;
    const editors = roots[0]!.querySelectorAll(EDITOR_SELECTOR);
    if (editors.length !== 1) return null;
    const editor = editors[0]!;
    return editor.hasAttribute("data-empty") ? editor : null;
  }
  return null;
}
