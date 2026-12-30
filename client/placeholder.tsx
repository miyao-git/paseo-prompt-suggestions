import { useComposers, type PluginComposerPillItemProps } from "@getpaseo/plugin/client";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { View } from "react-native";
import type { SuggestionStore } from "./suggestion-store";
import { createTypingTracker } from "./typing";
import { isComposerBridgeSupported, preview, type Preview } from "./web";

/** One tracker for every agent; it keys what was typed by agent id. */
const typing = createTypingTracker();

/** The editor can trail the pill by a frame or two; after this many tries the card takes over. */
const MAX_ATTEMPTS = 3;
const RETRY_MS = 60;

/** Nothing to see: the component exists for the anchor it gives the placeholder. */
const ANCHOR = { width: 0, height: 0 } as const;

/**
 * Shows an agent's suggestion as its composer placeholder. Paseo mounts this above the composer
 * of every visible agent tab; the component renders nothing and only anchors the placeholder in
 * that composer. Where it cannot, it reports the composer as unavailable and the timeline card
 * shows the suggestion instead.
 */
export function createSuggestionPlaceholder(store: SuggestionStore) {
  return function SuggestionPlaceholder({ agentId, layout }: PluginComposerPillItemProps) {
    const anchor = useRef<View>(null);
    const subscribe = useCallback((listener: () => void) => store.subscribe(listener), []);
    const entry = useSyncExternalStore(subscribe, () => store.get(agentId));
    const [composer] = useComposers({ agentId });
    const text = entry?.text ?? "";
    const prompt = composer?.prompt ?? "";

    // What was typed decides whether an emptied box brings the suggestion back.
    const [hidden, setHidden] = useState(false);
    useEffect(() => {
      setHidden(typing.typed(agentId, entry, prompt.length));
    }, [agentId, entry, prompt]);

    const inline = isComposerBridgeSupported && !layout.compact && composer !== undefined;

    const accept = useCallback(() => {
      if (!composer || composer.prompt) return;
      composer.setPrompt(text);
      store.remove(agentId);
      typing.forget(agentId);
      void composer
        .focus({ selection: { start: text.length, end: text.length } })
        .catch(() => undefined);
    }, [agentId, composer, text]);

    const clear = useCallback(() => {
      store.remove(agentId);
      typing.forget(agentId);
    }, [agentId]);

    useLayoutEffect(() => {
      if (!text || !inline || hidden) return;
      let attached: Preview | null = null;
      let timer: ReturnType<typeof setTimeout> | null = null;
      let attempts = 0;
      const attach = (): void => {
        attached = preview(anchor.current, text, accept, clear);
        if (attached) {
          store.setComposerState(agentId, "shown");
          return;
        }
        attempts += 1;
        if (attempts >= MAX_ATTEMPTS) {
          store.setComposerState(agentId, "unavailable");
          return;
        }
        timer = setTimeout(attach, RETRY_MS);
      };
      // The pill can mount a frame before the editor it writes into.
      const frame = requestAnimationFrame(attach);
      return () => {
        cancelAnimationFrame(frame);
        if (timer !== null) clearTimeout(timer);
        attached?.dispose();
      };
    }, [agentId, text, inline, hidden, accept, clear]);

    // Without a composer to write into, the card is the only place the suggestion can show.
    useEffect(() => {
      if (text && !composer && isComposerBridgeSupported && !layout.compact) {
        store.setComposerState(agentId, "unavailable");
      }
    }, [agentId, text, composer, layout.compact]);

    return <View ref={anchor} style={ANCHOR} />;
  };
}
