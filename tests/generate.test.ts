import { describe, expect, test, vi } from "vitest";
import {
  buildRequest,
  type Fetcher,
  GatewayError,
  generateSuggestion,
  listModels,
  parseCompletion,
  PRIMARY_TIMEOUT_MS,
} from "../server/generate";

const completion = (content: string | null, finish = "stop") =>
  JSON.stringify({ choices: [{ finish_reason: finish, message: { role: "assistant", content } }] });

function reply(status: number, body: string): Response {
  return new Response(body, { status });
}

/** Answers per model; a function lets a test hang or fail one model. */
function gateway(answers: Record<string, (signal: AbortSignal) => Promise<Response>>) {
  const calls: { url: string; body: ReturnType<typeof buildRequest> }[] = [];
  const fetcher: Fetcher = vi.fn(async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)) as ReturnType<typeof buildRequest>;
    calls.push({ url, body });
    const answer = answers[body.model];
    if (!answer) return reply(404, `{"error":{"message":"unknown model ${body.model}"}}`);
    return answer(init.signal!);
  });
  return { fetcher, calls };
}

const hang = (signal: AbortSignal) =>
  new Promise<Response>((_, reject) => {
    signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
  });

const input = {
  prompt: "Conversation:\nAssistant: Want me to run the tests?",
  gatewayUrl: "http://gateway.test/v1/",
  model: "qoder/efficient",
  fallbackModel: "group/deepseek-flash",
};

describe("buildRequest", () => {
  test("asks for a short, low-effort, non-streamed completion ending at the developer's turn", () => {
    const request = buildRequest("qoder/efficient", "Conversation:\nUser: hi");
    expect(request.model).toBe("qoder/efficient");
    expect(request.stream).toBe(false);
    expect(request.reasoning).toEqual({ effort: "low" });
    expect(request.messages[0]?.role).toBe("system");
    expect(request.messages[1]).toEqual({
      role: "user",
      content: "Conversation:\nUser: hi\n\nThe developer's next message:",
    });
  });
});

describe("parseCompletion", () => {
  test("returns the reply text, trimmed, without an inline think block", () => {
    expect(parseCompletion(completion("  run the tests \n"))).toEqual({ ok: true, text: "run the tests" });
    expect(parseCompletion(completion("<think>yes</think>\n继续"))).toEqual({ ok: true, text: "继续" });
  });

  test("treats missing content as silence, which is a valid prediction", () => {
    expect(parseCompletion(completion(null))).toEqual({ ok: true, text: "" });
  });

  test.each([
    ["a truncated reply", completion("run", "length"), "reply cut off"],
    ["an error body", '{"error":{"message":"rate limited"}}', "rate limited"],
    ["no choices", '{"choices":[]}', "no choices"],
    ["broken JSON", '{"choices":', "unreadable JSON output"],
  ])("reports %s as a failure", (_, body, reason) => {
    expect(parseCompletion(body)).toEqual({ ok: false, reason });
  });
});

describe("generateSuggestion", () => {
  test("posts to the gateway's chat completions and returns the first model's reply", async () => {
    const { fetcher, calls } = gateway({
      "qoder/efficient": async () => reply(200, completion("跑一下测试")),
    });
    const result = await generateSuggestion({ ...input, signal: new AbortController().signal, fetcher });
    expect(calls.map((call) => call.url)).toEqual(["http://gateway.test/v1/chat/completions"]);
    expect(calls[0]?.body.messages[1]?.content).toContain("Want me to run the tests?");
    expect(result).toMatchObject({ text: "跑一下测试", model: "qoder/efficient", failures: [] });
  });

  test("falls back when the first model fails, and says why", async () => {
    const { fetcher, calls } = gateway({
      "qoder/efficient": async () => reply(503, "busy"),
      "group/deepseek-flash": async () => reply(200, completion("commit it")),
    });
    const result = await generateSuggestion({ ...input, signal: new AbortController().signal, fetcher });
    expect(calls.map((call) => call.body.model)).toEqual(["qoder/efficient", "group/deepseek-flash"]);
    expect(result).toMatchObject({
      text: "commit it",
      model: "group/deepseek-flash",
      failures: ["qoder/efficient: HTTP 503 busy"],
    });
  });

  test("gives the first model a bounded time before the fallback takes over", async () => {
    vi.useFakeTimers();
    try {
      const { fetcher } = gateway({
        "qoder/efficient": hang,
        "group/deepseek-flash": async () => reply(200, completion("commit it")),
      });
      const pending = generateSuggestion({ ...input, signal: new AbortController().signal, fetcher });
      await vi.advanceTimersByTimeAsync(PRIMARY_TIMEOUT_MS);
      await expect(pending).resolves.toMatchObject({
        model: "group/deepseek-flash",
        failures: [`qoder/efficient: no reply within ${PRIMARY_TIMEOUT_MS} ms`],
      });
    } finally {
      vi.useRealTimers();
    }
  });

  test("without a fallback, a failure reaches the caller as a GatewayError", async () => {
    const { fetcher } = gateway({ "qoder/efficient": async () => reply(200, completion("x", "length")) });
    const run = generateSuggestion({
      ...input,
      fallbackModel: "",
      signal: new AbortController().signal,
      fetcher,
    });
    await expect(run).rejects.toBeInstanceOf(GatewayError);
    await expect(run).rejects.toThrow("qoder/efficient: reply cut off");
  });

  test("returns null without trying the fallback when the caller aborts", async () => {
    const controller = new AbortController();
    const { fetcher, calls } = gateway({ "qoder/efficient": hang });
    const pending = generateSuggestion({ ...input, signal: controller.signal, fetcher });
    controller.abort();
    await expect(pending).resolves.toBeNull();
    expect(calls).toHaveLength(1);
  });
});

describe("API key", () => {
  function headersSeen() {
    const seen: Record<string, string>[] = [];
    const fetcher: Fetcher = async (_url, init) => {
      seen.push({ ...(init.headers as Record<string, string>) });
      return reply(200, completion("ok go"));
    };
    return { seen, fetcher };
  }

  test("is sent as a Bearer token when set", async () => {
    const { seen, fetcher } = headersSeen();
    await generateSuggestion({ ...input, apiKey: "sk-test", signal: new AbortController().signal, fetcher });
    await listModels("http://gateway.test/v1", "sk-test", async (_url, init) => {
      seen.push({ ...(init.headers as Record<string, string>) });
      return reply(200, '{"data":[]}');
    });
    expect(seen.map((headers) => headers.Authorization)).toEqual(["Bearer sk-test", "Bearer sk-test"]);
  });

  test("sends no Authorization header when empty", async () => {
    const { seen, fetcher } = headersSeen();
    await generateSuggestion({ ...input, apiKey: "", signal: new AbortController().signal, fetcher });
    expect(seen[0]).not.toHaveProperty("Authorization");
  });
});

describe("listModels", () => {
  test("lists ids with display names, sorted", async () => {
    const fetcher: Fetcher = async (url) => {
      expect(url).toBe("http://gateway.test/v1/models");
      return reply(
        200,
        JSON.stringify({
          data: [{ id: "qoder/efficient" }, { id: "group/deepseek-flash", display_name: "DeepSeek Flash" }],
        }),
      );
    };
    await expect(listModels("http://gateway.test/v1", "", fetcher)).resolves.toEqual([
      { id: "group/deepseek-flash", label: "DeepSeek Flash (group/deepseek-flash)" },
      { id: "qoder/efficient", label: "qoder/efficient" },
    ]);
  });

  test("rejects with the status when the gateway refuses", async () => {
    await expect(listModels("http://gateway.test/v1", "", async () => reply(401, "no key"))).rejects.toThrow(
      "HTTP 401 no key",
    );
  });
});
