# Prompt suggestions for Paseo

A [Paseo](https://paseo.sh) plugin that predicts the message you are likely to send next when an
agent finishes a turn, and puts it one keystroke away. Predictions run on an OpenAI-compatible
gateway you configure (a local one by default), not on a vendor's CLI.

![The suggestion as the message box placeholder on desktop](assets/desktop-placeholder.png)

![The suggestion as a card on a phone](assets/phone-card.png)

## When it suggests

A suggestion needs something to predict from, so most turns get none and cost no model call:

- the agent's last reply has to close on a question, an offer or a list of options to choose
  from; a plain report of finished work gets nothing;
- the conversation needs at least two messages from you;
- the turn has to have completed, and the agent must not be a subagent or a worker another agent
  dispatched.

## Where it shows

On web and desktop the suggestion is the greyed-out placeholder of the agent's message box. Press
Tab in the empty box to fill it in, then edit it or press Enter to send. Typing hides it; if you
emptied the box again after a stray keypress of a character or two, it comes back, while a real
draft keeps it hidden. It disappears when the agent starts its next turn.

Where there is no Tab key, in the iOS and Android apps and on phone-sized web (a mobile browser
or the installed web app), the suggestion is a small card below the agent's last reply, with Send
and Copy buttons. The card also appears on web when the message box cannot be reached.

## Install

```bash
paseo plugin install git:miyao-git/paseo-prompt-suggestions
```

Update after pushing changes with `paseo plugin update prompt-suggestions`. The daemon runs its own
checkout under `~/.paseo/plugins/`, so `paseo plugin reload` does not pick up edits in a local
clone. To try local edits before pushing, `paseo plugin remove prompt-suggestions`, then
`paseo plugin install <path to the clone>`, and reinstall from GitHub when done.

Requires Paseo 0.23 or later and an OpenAI-compatible gateway the daemon host can reach. The
plugin's text follows the app's language, English or Simplified Chinese.

## Settings

In Settings → Plugins, open the ⋯ menu of Prompt suggestions and choose Settings. The settings are
shared by every client of the host and apply from the next prediction, without reloading the plugin:

- **Gateway**: base URL of the OpenAI-compatible API; `/chat/completions` and `/models` are
  appended. Defaults to `http://127.0.0.1:3425/v1`.
- **API key**: optional, sent as a Bearer token; leave empty when the gateway needs none.
- **Model**: any model the gateway lists. Defaults to `group/deepseek-flash`.
- **Fallback model**: used when the first model fails or is slow; empty turns it off.

## What it sends and where

After a completed turn the plugin reads the newest part of the conversation from Paseo: your
messages and the agent's replies, plus one line per tool call with its name and status, at most
24,000 characters, with the last reply kept up to 12,000. It adds the workspace path, the session
title, the message the session started with and up to eight earlier messages of yours for their
wording. That text goes to the gateway as one chat completion. The request has no tools and no
access to your files, and nothing is sent anywhere else.

At most two predictions run at once across all agents; the rest wait their turn. A prediction has
20 seconds in total, waiting included: one that cannot start within 15 seconds is skipped, the
first model gets 5 seconds before the fallback takes over, and a prediction still running when the
agent starts its next turn is dropped.

## What it records

Everything stays on the daemon host, under `~/.paseo/prompt-suggestions/`:

- `history.jsonl`: each suggestion that was shown, next to the message you sent after it, with the
  model, the latency, the message that opened the turn and the end of the agent's reply. A
  suggestion is recorded only when a new message followed it.
- `prompts.jsonl`: the prompt of every finished generation.

The plugin log (`paseo plugin logs prompt-suggestions`) says why a turn got no suggestion.

## Measuring a change

`npm run replay` (in a clone, not in the installed plugin) replays recorded turns through the
plugin's own gate and filter and reports hit rates; with `--live` it asks the gateway again with
each stored prompt, so prompt variants can be compared on your own conversations:

```bash
npm run replay
npm run replay -- --live --model group/deepseek-flash --system ./prompt.txt --tag v2
```

Records written before the plugin kept the agent's closing reply are counted for hit rates only.

## Limits

The web and desktop placeholder is written into the app's own prompt editor: the suggestion
becomes its `aria-placeholder`, which the app draws while the prompt is empty, and Tab fills the
prompt through Paseo's composer API. The editor is found from the plugin's own composer pill, not
from a plugin API for placeholders, so a Paseo update that changes the editor falls back to the
card. Suggestions are kept in the daemon's memory and are gone after a daemon restart.

## Changes and license

See [CHANGELOG.md](CHANGELOG.md). MIT license. Forked from
[961853266hyt/paseo-plugins](https://github.com/961853266hyt/paseo-plugins/tree/main/plugins/prompt-suggestions)
(MIT), which ran predictions through the Claude Code CLI; see [LICENSE](LICENSE) for the parts
adapted from PromptKit.
