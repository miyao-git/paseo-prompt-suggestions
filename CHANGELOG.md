# Changelog

## Unreleased (local fork)

- The "Suggest for" setting (all agents, or Claude agents only) is gone. It existed to keep other
  agents' conversations away from Anthropic, which no longer applies now that predictions go to
  the gateway you configure. Settings saved with it keep working; the value is ignored.
- The default model is `group/deepseek-flash` with `kiro/claude-haiku-5.5` as the fallback, the
  order that answers on the default gateway.
- README and the OVERVIEW pages describe this fork: installing from git, the gateway settings,
  when a turn gets no suggestion, and what is recorded. The LICENSE no longer credits
  `server/generate.ts` to PromptKit, which no longer holds the `claude -p` flag set.
- Paseo 0.23 is now required. The composer is a rich-text prompt editor there, not a textarea:
  the plugin writes the suggestion into the editor's `aria-placeholder`, which the app draws while
  the prompt is empty, and Tab fills the prompt through Paseo's composer API
  (`useComposers({ agentId }).setPrompt`) instead of writing into the field. The editor is found
  from the plugin's own composer pill (`addComposerPillItem`), so no document-wide search and no
  React internals are read; an editor that cannot be reached falls back to the card. The plugin is
  built against `@getpaseo/plugin` 0.23.
- The server registers `agent.turn.after`, `agent.turn.before`, `agent.close.after` and
  `agent.archive.after` with `addHook`. The `on("agent.turn_ended")` names it used are deprecated
  and are removed after 2027-04-30.
- No suggestion for a worker another agent dispatched. Paseo leaves `parentAgentId` null for
  those and marks them with the labels `dispatch=worker` and `paseo.parent-agent-id`, which the
  plugin now reads; before, most generations ran for turns no person would answer.
- No suggestion, and no model call, when the agent's last reply closes without a question, an
  offer or a list of options: nothing to predict from a plain report. A list counts only when an
  offer or a question introduces or closes it and only a short remark follows it, so the bullet
  list of a report of what changed no longer passes.
- Typing into the composer still hides the suggestion, but emptying the box after a stray
  keypress of two characters or fewer brings it back; a real draft keeps it dismissed. The
  timeline card now stays while typing, as it always did in the native apps.
- The filter drops a bare consent ("好的", "好的，继续", "OK") and a prediction that copies a
  sentence of the agent's own reply; short quotes of an offer stay.
- `history.jsonl` records a suggestion only when a new message followed it, so turns the agent
  ran on its own no longer repeat the same message. Each record now also keeps the message that
  opened the turn (`openedBy`) and the end of the agent's last reply (`closing`), and every
  finished generation writes its prompt to `prompts.jsonl` next to it.
- `npm run replay` replays recorded turns through the gate and the filter, and with `--live`
  asks the model again with each stored prompt, so prompt variants can be compared on real
  conversations.

## 0.3.0-gw.1 (local fork)

Forked from 961853266hyt/paseo-plugins@f77cb9b (plugins/prompt-suggestions 0.3.0, MIT).

- Predictions go to an OpenAI-compatible gateway (`/chat/completions`) instead of `claude -p`.
  Settings: gateway URL, an optional API key (sent as a Bearer token), model and fallback model,
  the two picked from the gateway's `/models`.
  Defaults: `kiro/claude-haiku-5.5`, then `group/deepseek-flash`. The first model gets 5 seconds,
  then the fallback takes the rest of the 20-second budget.
- Context: 24,000 characters of recent conversation instead of 6,000, the last reply kept up to
  12,000; the workspace and session title; the session's opening message and up to 8 earlier user
  messages when the window has dropped them.
- Suggestions may run to 30 words and 200 characters, up from 12 and 100, so a Chinese reply
  of about 50 characters gets through.
- Each shown suggestion is written to `~/.paseo/prompt-suggestions/history.jsonl` next to the
  message sent after it, with the model and latency, for measuring hit rate.

## 0.3.0

- On Paseo 0.13 and later the plugin follows the app's language, in English or Simplified
  Chinese: the suggestion card, the settings, and the plugin's name, description and listing
  page. Earlier Paseo versions show English as before.

## 0.2.4

- Suggestions work again on Paseo 0.13. Since that release the turn-ended event no longer carries
  the conversation, so the plugin saw every turn as the first one and stayed silent. It now reads
  the agent's recent messages from Paseo after each turn, which works on every supported version.

## 0.2.3

- Copy on the suggestion card now confirms with a brief check mark on the button instead of a
  toast. Screen readers on iOS and Android announce the copy.

## 0.2.2

- Added a README, so the npm package page describes the plugin and how to install it.

## 0.2.1

- The plugin process no longer climbs past 1 GB of memory on Node 24. It turns off V8's Maglev
  compiler, which kept recompiling Paseo's 11 MB message validator; a 3-minute load now peaks at
  277 MB instead of 2.2 GB. Node 22, where Maglev is already off, is unaffected.

## 0.2.0

- Added settings, opened from the ⋯ menu of Prompt suggestions under Settings → Plugins: whether
  every agent or only Claude agents get suggestions, and which model predictions run on: the latest
  Haiku, Sonnet or Opus, or a specific Claude model. The defaults, every agent and the latest Haiku,
  keep the earlier behaviour. Changes apply without reloading the plugin.
- Predictions no longer load your CLAUDE.md, rules or memory files, so your personal
  `~/.claude/CLAUDE.md` stays out of them and they use fewer input tokens. Your Claude Code
  settings still apply, including the sign-in, gateway or proxy set up there.
- At most two predictions run at once across all agents; the rest wait their turn within the
  same time limit and are dropped when the agent's next turn starts first.

## 0.1.0

First release.

- After each completed agent turn from the second exchange on, predicts your next message with
  Claude Haiku through the Claude Code CLI on the daemon host.
- Web and desktop: shows the suggestion as the message box placeholder; Tab in the empty box
  accepts it, typing dismisses it.
- iOS, Android and phone-sized web: shows a card below the last reply with Send and Copy.
- The suggestion disappears when the agent's next turn starts, or when it is closed or archived.
- Logs every outcome, including the model's reply when no suggestion is shown, to the plugin log.
