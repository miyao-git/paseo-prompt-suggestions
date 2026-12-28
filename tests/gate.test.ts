import { describe, expect, test } from "vitest";
import { invitesReply } from "../server/gate";

describe("invitesReply", () => {
  test.each([
    ["a question at the end", "改好了，要提交吗？"],
    ["an English question", "Done. Want me to run the tests?"],
    ["an offer", "下一步建议：把子 agent 默认降到 sonnet。"],
    ["a choice", "先合到 dev 还是直接上 release？"],
    ["options introduced by an offer", "下一步可以：\n1. 先提交\n2. 先部署"],
    ["options closed by a question", "两个方案：\n1. 合到 dev\n2. 直接上 release\n你选哪个？"],
    ["options with a short closing remark", "要不要我做这两件：\n- 提交\n- 部署\n以上。"],
    ["a question after a long report", `${"x".repeat(2_000)}\n要不要我把它写进 common.md？`],
    ["an option that is itself a question", "两种做法：\n1. 现在提交\n2. 要不要先跑一遍测试？"],
  ])("invites a reply after %s", (_, text) => {
    expect(invitesReply(text)).toBe(true);
  });

  test.each([
    ["a plain report", "已提交，改动如下：common.md 增加一条规则，build-agents.sh 已跑过校验。"],
    ["a one-line result", "Fixed."],
    ["a report with an early question only", "要不要我先看日志？\n日志看完了，没有异常，已提交。"],
    ["a single list item", "改动：\n- common.md"],
    ["the bullet list of a report", "改动如下：\n- common.md 增加一条规则\n- build-agents.sh 已跑过校验"],
    ["a list followed by a conclusion", "改动如下：\n- common.md 增加一条规则\n- build-agents.sh 已跑过校验\n\n校验全 OK，产物与预期一致，没有其他需要处理的地方。"],
    ["nothing", ""],
    ["no reply at all", null],
  ])("invites no reply after %s", (_, text) => {
    expect(invitesReply(text)).toBe(false);
  });
});
