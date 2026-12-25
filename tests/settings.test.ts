import { describe, expect, test } from "vitest";
import { type SuggestionSettings, suggestionSettings, suggestsFor } from "../shared/settings";

const base: SuggestionSettings = suggestionSettings.schema.parse({});

describe("suggestion settings", () => {
  test("default to every provider, the local gateway, Haiku first and DeepSeek Flash after", () => {
    expect(suggestionSettings.schema.parse({})).toEqual({
      providers: [],
      gatewayUrl: "http://127.0.0.1:3425/v1",
      apiKey: "",
      model: "kiro/claude-haiku-5.5",
      fallbackModel: "group/deepseek-flash",
    });
  });

  test("accept gateway model ids, reject blanks inside them, allow turning the fallback off", () => {
    expect(suggestionSettings.schema.parse({ model: " group/GLM-5.4 " }).model).toBe("group/GLM-5.4");
    expect(suggestionSettings.schema.safeParse({ model: "qoder efficient" }).success).toBe(false);
    expect(suggestionSettings.schema.safeParse({ model: "" }).success).toBe(false);
    expect(suggestionSettings.schema.parse({ fallbackModel: "" }).fallbackModel).toBe("");
    expect(suggestionSettings.schema.safeParse({ gatewayUrl: "not a url" }).success).toBe(false);
  });

  test("suggest for every provider when none is listed", () => {
    expect(suggestsFor({ ...base, providers: [] }, "opencode")).toBe(true);
    expect(suggestsFor({ ...base, providers: ["claude"] }, "claude")).toBe(true);
    expect(suggestsFor({ ...base, providers: ["claude"] }, "codex")).toBe(false);
  });
});
