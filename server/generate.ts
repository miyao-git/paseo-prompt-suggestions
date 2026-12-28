/**
 * Budget for one suggestion, time spent waiting for a free slot included. Below the daemon's 30
 * second hook timeout, so a slow model never outlives its hook.
 */
export const GENERATION_TIMEOUT_MS = 20_000;
/** The first model gets this long before the fallback model takes over. */
export const PRIMARY_TIMEOUT_MS = 5_000;
/** A fallback started with less budget left would only be cut off. */
const MIN_FALLBACK_MS = 3_000;
/** Reasoning tokens count against this too; a reply needs about 30, reasoning about 150. */
const MAX_TOKENS = 1024;
const MAX_DETAIL_CHARS = 300;

export const SYSTEM_PROMPT = `You predict the next message a developer will send to their AI coding agent.
You receive the recent conversation between the developer (User) and the agent (Assistant), and
sometimes the workspace, the task the session started with, and earlier messages by the developer.
Reply with the message the developer is most likely to type next, worded the way they write:
same language, same tone, same brevity: one or two short sentences, at most 30 words, which in
Chinese is about 50 characters.
Only predict a step the conversation already points to, such as accepting an option the agent
offered, running what the agent proposed, or the obvious next action after finished work.
Reply with nothing when the agent's last message asks nothing and offers nothing to choose from,
when the next step is unclear, when the agent failed or misunderstood, or when the topic
involves credentials, security incidents, private data or anything risky.
A bare consent such as "好的", "继续" or "OK" is never the answer: name the action it agrees to.
Never write as the agent, never repeat what the agent just said, never ask a question, never
thank or praise, never introduce new ideas, and never add quotes, labels, explanations or
formatting.`;

/** The gateway gave no usable answer: unreachable, unknown model, rate limited, timed out. */
export class GatewayError extends Error {
  readonly model: string;
  readonly detail: string;

  constructor(model: string, detail: string) {
    super(`${model}: ${detail}`);
    this.name = "GatewayError";
    this.model = model;
    this.detail = detail;
  }
}

export type Fetcher = (url: string, init: RequestInit) => Promise<Response>;

export interface GenerateInput {
  /** Context built by `buildPrompt`. */
  prompt: string;
  gatewayUrl: string;
  /** Empty for a gateway without auth. */
  apiKey?: string;
  model: string;
  /** Empty for no fallback. */
  fallbackModel: string;
  signal: AbortSignal;
  /** What is left of the budget; defaults to all of it. */
  timeoutMs?: number;
  fetcher?: Fetcher;
  now?: () => number;
}

export interface GenerateResult {
  text: string;
  model: string;
  elapsedMs: number;
  /** Why earlier models gave no answer, for the plugin log. */
  failures: string[];
}

/**
 * Raw reply text from the first model that answers, or null when the run was aborted. Throws
 * `GatewayError` when no model answered, so the reason reaches the plugin log.
 */
export async function generateSuggestion(input: GenerateInput): Promise<GenerateResult | null> {
  const fetcher = input.fetcher ?? ((url, init) => fetch(url, init));
  const now = input.now ?? Date.now;
  const startedAt = now();
  const budget = input.timeoutMs ?? GENERATION_TIMEOUT_MS;
  const fallback = input.fallbackModel && input.fallbackModel !== input.model ? input.fallbackModel : "";
  const failures: string[] = [];

  const firstTimeout = fallback ? Math.min(PRIMARY_TIMEOUT_MS, budget) : budget;
  try {
    const text = await complete(input, input.model, firstTimeout, fetcher);
    if (text === null) return null;
    return { text, model: input.model, elapsedMs: now() - startedAt, failures };
  } catch (error) {
    if (!(error instanceof GatewayError) || !fallback) throw error;
    failures.push(error.message);
  }

  const left = budget - (now() - startedAt);
  if (left < MIN_FALLBACK_MS) throw new GatewayError(fallback, `skipped, ${failures[0]}`);
  const text = await complete(input, fallback, left, fetcher);
  if (text === null) return null;
  return { text, model: fallback, elapsedMs: now() - startedAt, failures };
}

/** One chat completion; null when the caller aborted. */
async function complete(
  input: GenerateInput,
  model: string,
  timeoutMs: number,
  fetcher: Fetcher,
): Promise<string | null> {
  if (input.signal.aborted) return null;
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const forward = () => controller.abort();
  input.signal.addEventListener("abort", forward, { once: true });
  const signal = controller.signal;
  let response: Response;
  let body: string;
  try {
    response = await fetcher(`${trimSlash(input.gatewayUrl)}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeader(input.apiKey) },
      body: JSON.stringify(buildRequest(model, input.prompt)),
      signal,
    });
    body = await response.text();
  } catch (error) {
    if (input.signal.aborted) return null;
    if (timedOut) throw new GatewayError(model, `no reply within ${timeoutMs} ms`);
    throw new GatewayError(model, clip(error instanceof Error ? error.message : String(error)));
  } finally {
    clearTimeout(timer);
    input.signal.removeEventListener("abort", forward);
  }
  if (input.signal.aborted) return null;
  if (!response.ok) throw new GatewayError(model, `HTTP ${response.status} ${clip(body)}`);
  const output = parseCompletion(body);
  if (!output.ok) throw new GatewayError(model, output.reason);
  return output.text;
}

export function buildRequest(model: string, prompt: string) {
  return {
    model,
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: `${prompt}\n\nThe developer's next message:` },
    ],
    max_tokens: MAX_TOKENS,
    // A short prediction gains little from long reasoning, and it would cost seconds.
    reasoning: { effort: "low" },
    stream: false,
  };
}

export type CompletionOutput = { ok: true; text: string } | { ok: false; reason: string };

interface CompletionJson {
  error?: { message?: unknown } | unknown;
  choices?: Array<{ finish_reason?: unknown; message?: { content?: unknown } }>;
}

/** An OpenAI chat completion body; models that think inline get their `<think>` block removed. */
export function parseCompletion(body: string): CompletionOutput {
  let parsed: CompletionJson;
  try {
    parsed = JSON.parse(body) as CompletionJson;
  } catch {
    return { ok: false, reason: "unreadable JSON output" };
  }
  if (parsed.error) {
    const message = (parsed.error as { message?: unknown }).message;
    return { ok: false, reason: clip(typeof message === "string" ? message : JSON.stringify(parsed.error)) };
  }
  const choice = parsed.choices?.[0];
  if (!choice) return { ok: false, reason: "no choices" };
  if (choice.finish_reason === "length") return { ok: false, reason: "reply cut off" };
  const content = choice.message?.content;
  // Silence is a valid prediction: the model was told to reply with nothing when unsure.
  if (content === null || content === undefined) return { ok: true, text: "" };
  if (typeof content !== "string") return { ok: false, reason: "content is not text" };
  return { ok: true, text: content.replace(/^\s*<think>[\s\S]*?<\/think>/, "").trim() };
}

export interface GatewayModel {
  id: string;
  label: string;
}

/** Models listed at `<gatewayUrl>/models`, sorted by id. */
export async function listModels(
  gatewayUrl: string,
  apiKey = "",
  fetcher: Fetcher = fetch,
): Promise<GatewayModel[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5_000);
  let response: Response;
  let body: string;
  try {
    response = await fetcher(`${trimSlash(gatewayUrl)}/models`, {
      headers: authHeader(apiKey),
      signal: controller.signal,
    });
    body = await response.text();
  } finally {
    clearTimeout(timer);
  }
  if (!response.ok) throw new Error(`HTTP ${response.status} ${clip(body)}`);
  const parsed = JSON.parse(body) as { data?: Array<{ id?: unknown; display_name?: unknown }> };
  return (parsed.data ?? [])
    .filter((model): model is { id: string; display_name?: unknown } => typeof model.id === "string")
    .map((model) => ({
      id: model.id,
      label: typeof model.display_name === "string" ? `${model.display_name} (${model.id})` : model.id,
    }))
    .sort((a, b) => a.id.localeCompare(b.id));
}

function authHeader(apiKey: string | undefined): Record<string, string> {
  return apiKey ? { Authorization: `Bearer ${apiKey}` } : {};
}

function trimSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

function clip(text: string): string {
  const line = text.trim().replace(/\s+/g, " ");
  return line.length > MAX_DETAIL_CHARS ? `${line.slice(0, MAX_DETAIL_CHARS)}…` : line;
}
