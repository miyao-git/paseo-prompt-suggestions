import { describe, expect, test } from "vitest";
import { invitesReply } from "../server/gate";

describe("invitesReply", () => {
  test.each([
    ["a question at the end", "改好了，要提交吗？"],
    ["an English question", "Done. Want me to run the tests?"],
    ["an offer", "下一步建议：把子 agent 默认降到 sonnet。"],
    ["a choice", "先合到 dev 还是直接上 release？"],
    ["a numbered list of options", "结论有三点：\n1. 缓存命中率 78%\n2. 子 agent 成本 4.6 倍\n3. 压缩触发 2 次"],
    ["a bulleted list", "可以做的：\n- 提交\n- 部署"],
    ["a question after a long report", `${"x".repeat(2_000)}\n要不要我把它写进 common.md？`],
  ])("invites a reply after %s", (_, text) => {
    expect(invitesReply(text)).toBe(true);
  });

  test.each([
    ["a plain report", "已提交，改动如下：common.md 增加一条规则，build-agents.sh 已跑过校验。"],
    ["a one-line result", "Fixed."],
    ["a report with an early question only", "要不要我先看日志？\n日志看完了，没有异常，已提交。"],
    ["a single list item", "改动：\n- common.md"],
    ["nothing", ""],
    ["no reply at all", null],
  ])("invites no reply after %s", (_, text) => {
    expect(invitesReply(text)).toBe(false);
  });
});
