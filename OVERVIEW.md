Prompt suggestions predicts the message you are likely to send next when an agent finishes a turn, and puts it one keystroke away. Predictions run on an OpenAI-compatible gateway you configure, a local one by default.

A suggestion needs something to predict from: the agent's last reply has to close on a question, an offer or a list of options, the conversation needs at least two messages from you, and the turn has to have completed. Subagents and workers another agent dispatched get none, and a plain report of finished work costs no model call.

On web and desktop the suggestion is the greyed-out placeholder of the agent's message box. Press Tab in the empty box to fill it in, then edit it or press Enter to send. Typing hides it; emptying the box after a stray keypress of a character or two brings it back. Where there is no Tab key, in the iOS and Android apps and on phone-sized web, the suggestion is a small card below the agent's last reply, with Send and Copy buttons.

## Setup

Requires Paseo 0.23 or later and an OpenAI-compatible gateway the daemon host can reach. The plugin's text follows the app's language, English or Simplified Chinese.

## Settings

In Settings → Plugins, open the ⋯ menu of Prompt suggestions and choose Settings. The settings are shared by every client of the host and apply from the next prediction:

- **Gateway**: base URL of the OpenAI-compatible API; `/chat/completions` and `/models` are appended. Defaults to `http://127.0.0.1:3425/v1`.
- **API key**: optional, sent as a Bearer token; leave empty when the gateway needs none.
- **Model**: any model the gateway lists. Defaults to `group/deepseek-flash`.
- **Fallback model**: used when the first model fails or is slow; empty turns it off.

## What it sends and where

After a completed turn the plugin reads the newest part of the conversation from Paseo: your messages and the agent's replies, plus one line per tool call with its name and status, at most 24,000 characters, with the last reply kept up to 12,000. It adds the workspace path, the session title, the message the session started with and up to eight earlier messages of yours for their wording. That text goes to the gateway as one chat completion. The request has no tools and no access to your files, and nothing is sent anywhere else.

At most two predictions run at once across all agents; the rest wait their turn. A prediction has 20 seconds in total, waiting included: one that cannot start within 15 seconds is skipped, the first model gets 5 seconds before the fallback takes over, and a prediction still running when the agent starts its next turn is dropped.

Shown suggestions and the prompts they ran on are recorded on the daemon host under `~/.paseo/prompt-suggestions/`, for measuring how often they hit.

## Limits

The web and desktop placeholder is written into the app's own prompt editor: the suggestion becomes its `aria-placeholder`, which the app draws while the prompt is empty, and Tab fills the prompt through Paseo's composer API. The editor is found from the plugin's own composer pill, not from a plugin API for placeholders, so a Paseo update that changes the editor falls back to the card. Suggestions are kept in the daemon's memory and are gone after a daemon restart.
