import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { callAiGateway, hasAiProvider } from "./ai-gateway.ts";

type Seen = { url: string; init: RequestInit };

function gatewayReplies(status: number, body: unknown) {
  const seen: Seen[] = [];
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    seen.push({ url: String(url), init: init ?? {} });
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return { seen, fetchImpl };
}

const answer = { choices: [{ message: { content: '{"letter":"Hi"}' } }] };
const env = { AI_GATEWAY_API_KEY: " test-gateway-key " };

describe("callAiGateway", () => {
  it("sends the prompt to AI Gateway with the key as a bearer token", async () => {
    const { seen, fetchImpl } = gatewayReplies(200, answer);

    const text = await callAiGateway("Draft it", 700, { env, fetchImpl, timeoutMs: 1000 });

    assert.equal(text, '{"letter":"Hi"}');
    assert.equal(seen.length, 1);
    assert.equal(seen[0].url, "https://ai-gateway.vercel.sh/v1/chat/completions");
    assert.equal(new Headers(seen[0].init.headers).get("authorization"), "Bearer test-gateway-key");
    const body = JSON.parse(String(seen[0].init.body));
    assert.equal(body.model, "google/gemini-2.5-flash");
    assert.equal(body.max_tokens, 700);
    assert.deepEqual(body.messages, [{ role: "user", content: "Draft it" }]);
  });

  it("turns reasoning off so it cannot use up the short output limit", async () => {
    const { seen, fetchImpl } = gatewayReplies(200, answer);
    await callAiGateway("Draft it", 700, { env, fetchImpl, timeoutMs: 1000 });
    assert.equal(JSON.parse(String(seen[0].init.body)).reasoning_effort, "none");
  });

  it("makes no request when no gateway key is set", async () => {
    const { seen, fetchImpl } = gatewayReplies(200, answer);
    const text = await callAiGateway("Draft it", 700, {
      env: { AI_GATEWAY_API_KEY: "  " },
      fetchImpl,
      timeoutMs: 1000,
    });
    assert.equal(text, null);
    assert.equal(seen.length, 0);
  });

  it("returns null when the team has no credit", async () => {
    const { fetchImpl } = gatewayReplies(402, { error: { type: "insufficient_funds" } });
    assert.equal(await callAiGateway("Draft it", 700, { env, fetchImpl, timeoutMs: 1000 }), null);
  });

  it("returns null when the reply has no text", async () => {
    const { fetchImpl } = gatewayReplies(200, { choices: [] });
    assert.equal(await callAiGateway("Draft it", 700, { env, fetchImpl, timeoutMs: 1000 }), null);
  });

  it("returns null when the reply is cut off or is not JSON, so the next provider is tried", async () => {
    for (const content of ['{"letter":"Dear hiring', "Sorry, I cannot help.", '{"letter":"Hi"} {oops}']) {
      const { fetchImpl } = gatewayReplies(200, { choices: [{ message: { content } }] });
      assert.equal(await callAiGateway("Draft it", 700, { env, fetchImpl, timeoutMs: 1000 }), null);
    }
  });

  it("gives up after the timeout", async () => {
    const fetchImpl = ((_url: unknown, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      })) as unknown as typeof fetch;
    assert.equal(await callAiGateway("Draft it", 700, { env, fetchImpl, timeoutMs: 10 }), null);
  });
});

describe("hasAiProvider", () => {
  it("accepts any one of the three keys", () => {
    assert.equal(hasAiProvider({ AI_GATEWAY_API_KEY: "k" }), true);
    assert.equal(hasAiProvider({ GEMINI_API_KEY: "k" }), true);
    assert.equal(hasAiProvider({ XAI_API_KEY: "k" }), true);
  });

  it("is false when every key is missing or blank", () => {
    assert.equal(hasAiProvider({ AI_GATEWAY_API_KEY: " ", GEMINI_API_KEY: "" }), false);
  });
});
