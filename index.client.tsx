import type { PluginClientContext } from "@getpaseo/plugin/client";
import { watchAgentActivity } from "./client/agent-activity";
import { label } from "./client/i18n";
import { createSuggestionPlaceholder } from "./client/placeholder";
import { SuggestionSettingsScreen } from "./client/settings-screen";
import { createSuggestionRow } from "./client/suggestion-row";
import { createSuggestionStore } from "./client/suggestion-store";
import {
  SUGGESTION_ROW_KIND,
  SUGGESTION_ROW_VERSION,
  suggestionRowSchema,
} from "./shared/suggestion-row";

export default function contribute(client: PluginClientContext) {
  const store = createSuggestionStore();
  client.addTimelineRenderer({
    kind: SUGGESTION_ROW_KIND,
    version: SUGGESTION_ROW_VERSION,
    schema: suggestionRowSchema,
    Component: createSuggestionRow(store),
  });
  client.addSettingsScreen({
    id: "suggestions",
    // The menu item sits in this plugin's own menu, so it names the action, not the plugin.
    title: label("settingsScreen"),
    icon: "Sparkles",
    Component: SuggestionSettingsScreen,
  });
  const SuggestionPlaceholder = createSuggestionPlaceholder(store);
  // One instance per agent tab, so each anchors in its own composer.
  const removePlaceholder = client.addComposerPillItem({
    id: "suggestion-placeholder",
    title: label("placeholder.title"),
    Component: (props) => (
      <SuggestionPlaceholder key={`${props.host.id}/${props.agentId}`} {...props} />
    ),
  });
  const stopWatching = watchAgentActivity(client, store);
  return () => {
    removePlaceholder();
    stopWatching();
  };
}
