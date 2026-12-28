import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

export const DEFAULT_GATEWAY_URL = "http://127.0.0.1:3425/v1";
export const DEFAULT_MODEL = "group/deepseek-flash";
export const DEFAULT_FALLBACK_MODEL = "kiro/claude-haiku-5.5";

const modelId = z.string().trim().regex(/^\S+$/, "Enter a model id such as qoder/efficient");

/** Host-wide settings, edited under Settings → Plugins and read live by the daemon. */
export const suggestionSettings = defineSettings({
  id: "suggestions",
  scope: "host",
  version: 1,
  schema: z.object({
    /** OpenAI-compatible base URL; `/chat/completions` and `/models` are appended. */
    gatewayUrl: z.string().trim().url().default(DEFAULT_GATEWAY_URL),
    /** Sent as `Authorization: Bearer <key>`; empty sends no header. */
    apiKey: z.string().trim().default(""),
    model: modelId.default(DEFAULT_MODEL),
    /** Tried when the first model fails or is too slow; empty turns the fallback off. */
    fallbackModel: z.union([z.literal(""), modelId]).default(DEFAULT_FALLBACK_MODEL),
  }),
});

export type SuggestionSettings = z.output<typeof suggestionSettings.schema>;
