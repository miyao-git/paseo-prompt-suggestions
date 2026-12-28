import { describe, expect, test } from "vitest";
import { isDispatchedWorker } from "../server/labels";

describe("isDispatchedWorker", () => {
  test.each([
    ["a dispatch label", { dispatch: "worker" }],
    ["a parent agent label", { "paseo.parent-agent-id": "e1b589cb-6344-4fbe-a03a-3154c96" }],
    ["both, with the parent on another host", {
      dispatch: "worker",
      "paseo.parent-agent-id": "e1b589cb",
      "paseo.parent-server-id": "srv_LWL-bt18q_aC",
    }],
  ])("recognizes %s", (_, labels) => {
    expect(isDispatchedWorker(labels)).toBe(true);
  });

  test.each([
    ["an agent the developer opened", {}],
    ["an open tab", { "paseo.open-agent-tab.cid_d39bd3d6": "true" }],
    ["an empty parent label", { "paseo.parent-agent-id": "  " }],
    ["labels that could not be read", null],
    ["no labels at all", undefined],
  ])("leaves %s alone", (_, labels) => {
    expect(isDispatchedWorker(labels)).toBe(false);
  });
});
