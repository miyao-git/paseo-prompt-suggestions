import { describe, expect, test } from "vitest";
import { suggestionSettings } from "../shared/settings";

describe("suggestion settings", () => {
  test("default to the local gateway, DeepSeek Flash first and Haiku after", () => {
    expect(suggestionSettings.schema.parse({})).toEqual({
      gatewayUrl: "http://127.0.0.1:3425/v1",
      apiKey: "",
      model: "group/deepseek-flash",
      fallbackModel: "kiro/claude-haiku-5.5",
    });
  });

  test("accept gateway model ids, reject blanks inside them, allow turning the fallback off", () => {
    expect(suggestionSettings.schema.parse({ model: " group/GLM-5.4 " }).model).toBe("group/GLM-5.4");
    expect(suggestionSettings.schema.safeParse({ model: "qoder efficient" }).success).toBe(false);
    expect(suggestionSettings.schema.safeParse({ model: "" }).success).toBe(false);
    expect(suggestionSettings.schema.parse({ fallbackModel: "" }).fallbackModel).toBe("");
    expect(suggestionSettings.schema.safeParse({ gatewayUrl: "not a url" }).success).toBe(false);
  });

  test("keeps settings saved before the provider filter was dropped", () => {
    const saved = {
      providers: ["claude"],
      gatewayUrl: "http://127.0.0.1:3425/v1",
      apiKey: "",
      model: "group/deepseek-flash",
      fallbackModel: "",
    };
    expect(suggestionSettings.schema.parse(saved)).toEqual({
      gatewayUrl: "http://127.0.0.1:3425/v1",
      apiKey: "",
      model: "group/deepseek-flash",
      fallbackModel: "",
    });
  });
});
