import { describe, expect, test } from "vitest";
import { countWords, normalizeSuggestion } from "../server/filter";

describe("normalizeSuggestion", () => {
  test.each([
    ["run the tests", "run the tests"],
    ["  commit this  ", "commit this"],
    ['"push it to main"', "push it to main"],
    ["“try it out”", "try it out"],
    ["<suggestion>run the tests</suggestion>", "run the tests"],
    ["Suggestion: run the tests", "run the tests"],
    ["建议：运行测试", "运行测试"],
    ["fix issue #42 next", "fix issue #42 next"],
    ["run `npm test` again", "run `npm test` again"],
    ["yes", "yes"],
    ["continue.", "continue."],
    ["继续", "继续"],
    ["/review", "/review"],
    ["Add type hints to add(). Nothing else.", "Add type hints to add(). Nothing else."],
    ["运行测试。然后提交", "运行测试。然后提交"],
    ["Sure, let's add that test file.", "Sure, let's add that test file."],
    [
      "fork位置按建议，改法按建议，顺便把上下文的预算扩大一些再跑一遍测试",
      "fork位置按建议，改法按建议，顺便把上下文的预算扩大一些再跑一遍测试",
    ],
  ])("keeps %j as %j", (raw, expected) => {
    expect(normalizeSuggestion(raw)).toBe(expected);
  });

  test.each([
    ["empty", ""],
    ["null", null],
    ["no suggestion", "No suggestion."],
    ["nothing", "nothing"],
    ["chinese none", "无建议"],
    ["question", "what about the edge cases?"],
    ["chinese question", "要不要加测试？"],
    ["agent voice", "I'll run the tests now"],
    ["agent voice", "Let me check the logs"],
    ["agent voice", "Sure, I'll add the test file"],
    ["chinese agent voice", "我来运行测试"],
    ["evaluative", "looks good, thanks"],
    ["chinese evaluative", "谢谢，很好"],
    ["three sentences", "Run the tests. Then push. Then deploy."],
    ["three chinese sentences", "运行测试。然后提交。再部署"],
    ["multi line", "run the tests\npush it"],
    ["bold", "**run the tests**"],
    ["bullet", "- run the tests"],
    ["label", "Next: run the tests"],
    ["single unknown word", "tests"],
    ["too many words", Array.from({ length: 31 }, (_, i) => `w${i}`).join(" ")],
    ["too long", "run ".repeat(20) + "x".repeat(130)],
    ["a bare consent", "好的"],
    ["a consent with nothing to agree to", "好的，继续"],
    ["an English consent", "OK."],
  ])("rejects %s", (_, raw) => {
    expect(normalizeSuggestion(raw)).toBeNull();
  });

  test("keeps a consent that names the action", () => {
    expect(normalizeSuggestion("好的，那提交一下吧")).toBe("好的，那提交一下吧");
    expect(normalizeSuggestion("好的，那继续跑测试")).toBe("好的，那继续跑测试");
  });
});

describe("normalizeSuggestion against the agent's last reply", () => {
  const reply = "郑工，这个后台任务是我发起的全量搜索，已经停了。另外缓存命中率是 78%。";

  test("rejects a prediction that copies a sentence of the reply", () => {
    expect(
      normalizeSuggestion("这个后台任务是我发起的全量搜索，已经停了", { lastAssistantText: reply }),
    ).toBeNull();
    expect(normalizeSuggestion("另外缓存命中率是 78%", { lastAssistantText: reply })).toBeNull();
    expect(
      normalizeSuggestion("Want me to run the tests", {
        lastAssistantText: "Done. Want me to run the tests?",
      }),
    ).toBeNull();
  });

  test("keeps a short quote of an offer, which is how people answer", () => {
    expect(
      normalizeSuggestion("run the tests", { lastAssistantText: "Done. Want me to run the tests?" }),
    ).toBe("run the tests");
    expect(normalizeSuggestion("已经停了", { lastAssistantText: reply })).toBe("已经停了");
  });

  test("keeps a prediction that says something else", () => {
    expect(normalizeSuggestion("那个搜索的日志在哪", { lastAssistantText: reply })).toBe("那个搜索的日志在哪");
  });

  test("works without a reply to compare with", () => {
    expect(normalizeSuggestion("提交吧")).toBe("提交吧");
  });
});

describe("countWords", () => {
  test("counts space-separated and Chinese words", () => {
    expect(countWords("run the tests")).toBe(3);
    expect(countWords("运行测试")).toBeGreaterThanOrEqual(2);
  });
});
