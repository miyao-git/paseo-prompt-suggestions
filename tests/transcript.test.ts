import { describe, expect, test } from "vitest";
import {
  buildPrompt,
  countUserMessages,
  lastUserMessage,
  type TimelineItem,
} from "../server/transcript";

const conversation: TimelineItem[] = [
  { type: "user_message", text: "fix the login bug" },
  { type: "reasoning", text: "thinking about it" },
  { type: "assistant_message", text: "Found it. " },
  { type: "assistant_message", text: "Want me to run the tests?" },
  {
    type: "tool_call",
    callId: "call-1",
    name: "Bash",
    status: "completed",
    error: null,
    detail: { type: "unknown", input: null, output: null },
  } as TimelineItem,
  { type: "error", message: "network hiccup" },
];

describe("the conversation in the prompt", () => {
  test("joins assistant chunks, summarizes tools and skips reasoning", () => {
    expect(buildPrompt(conversation)).toBe(
      [
        "Conversation:",
        "User: fix the login bug",
        "Assistant: Found it. Want me to run the tests?",
        "Tool: Bash (completed)",
        "Error: network hiccup",
      ].join("\n"),
    );
  });

  test("keeps the newest lines within the budget", () => {
    const prompt = buildPrompt(conversation, {}, 60);
    expect(prompt).toContain("Task this session started with:\nfix the login bug");
    expect(prompt.endsWith("Conversation:\nTool: Bash (completed)\nError: network hiccup")).toBe(true);
  });

  test("always keeps the newest line, clipped to keep its end", () => {
    const long: TimelineItem[] = [
      { type: "assistant_message", text: `${"a".repeat(20_000)} Shall I deploy?` },
    ];
    const prompt = buildPrompt(long, {}, 10);
    expect(prompt.startsWith("Conversation:\nAssistant: aaa")).toBe(true);
    expect(prompt.endsWith("Shall I deploy?")).toBe(true);
    expect(prompt).toContain(" … ");
    expect(prompt.length).toBeLessThanOrEqual("Conversation:\nAssistant: ".length + 12_000);
  });
});

test("countUserMessages counts only user messages", () => {
  expect(countUserMessages(conversation)).toBe(1);
});

test("lastUserMessage finds the message that opened the latest turn", () => {
  expect(lastUserMessage(conversation)).toBe("fix the login bug");
  expect(lastUserMessage([])).toBeNull();
});

describe("buildPrompt", () => {
  const user = (text: string): TimelineItem => ({ type: "user_message", text });
  const assistant = (text: string): TimelineItem => ({ type: "assistant_message", text });

  test("adds the workspace and title, and only the conversation when it all fits", () => {
    const prompt = buildPrompt([user("改一下"), assistant("改好了，要提交吗？")], {
      cwd: "/home/me/repo",
      title: "plugin fork",
    });
    expect(prompt).toBe(
      [
        "Workspace: /home/me/repo\nSession title: plugin fork",
        "Conversation:\nUser: 改一下\nAssistant: 改好了，要提交吗？",
      ].join("\n\n"),
    );
  });

  test("pins the opening task and earlier wording when the window drops them", () => {
    const items = [
      user("把插件改成走网关"),
      assistant("x".repeat(300)),
      user("预算放大点"),
      assistant("y".repeat(300)),
      user("跑下测试"),
      assistant("测试都过了，要安装吗？"),
    ];
    const prompt = buildPrompt(items, {}, 80);
    expect(prompt).toContain("Task this session started with:\n把插件改成走网关");
    expect(prompt).toContain("Earlier messages by this developer, for their wording:\n- 预算放大点\n\n");
    expect(prompt.endsWith("Conversation:\nUser: 跑下测试\nAssistant: 测试都过了，要安装吗？")).toBe(true);
    // The opening message is the task, not a wording sample as well.
    expect(prompt.match(/把插件改成走网关/g)).toHaveLength(1);
  });

  test("uses the opening message read separately when the timeline page starts later", () => {
    const prompt = buildPrompt([user("继续"), assistant("好了")], { firstUserMessage: "做个下拉框" });
    expect(prompt.startsWith("Task this session started with:\n做个下拉框")).toBe(true);
  });

  test("is empty without a conversation", () => {
    expect(buildPrompt([], { cwd: "/repo" })).toBe("");
  });
});
