import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  callChimeraEvaluate,
  callChimeraHealth,
  getChimeraConfig,
  normalizeChimeraPayload,
} from "./chimera-client.ts";

describe("chimera-client", () => {
  it("fails closed when CHIMERA_API_URL or CHIMERA_API_TOKEN is missing", async () => {
    assert.deepEqual(getChimeraConfig({}), {});
    const res = await callChimeraEvaluate(
      { company_name: "Aramco", role_title: "Engineer", location: "Dhahran, Saudi Arabia" },
      fetch,
      {},
    );
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.configured, false);
    }
  });

  it("rejects invalid or missing required fields before making a request", async () => {
    let called = false;
    const mockFetch = (async () => {
      called = true;
      throw new Error("should not be called");
    }) as unknown as typeof fetch;

    const bad = normalizeChimeraPayload({ company_name: "", role_title: "Dev", location: "Riyadh" });
    assert.equal(bad.ok, false);

    const res = await callChimeraEvaluate(
      { company_name: "  ", role_title: "Dev", location: "Riyadh" },
      mockFetch,
      { CHIMERA_API_URL: "http://127.0.0.1:8765", CHIMERA_API_TOKEN: "t".repeat(32) },
    );
    assert.equal(called, false);
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.configured, true);
    }
  });

  it("forwards Bearer token and maps Chimera evaluation result", async () => {
    let seenAuth = "";
    let seenUrl = "";
    const mockFetch = (async (url: string | URL | Request, init?: RequestInit) => {
      seenUrl = String(url);
      const headers = init?.headers as Record<string, string>;
      seenAuth = headers?.Authorization ?? "";
      return new Response(
        JSON.stringify({
          decision: "eligible",
          reasons: ["Location in Saudi Arabia"],
          expected_salary_sar: 18000,
          current_salary_sar: null,
          submission_authorized: false,
          request_id: "req-123",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as unknown as typeof fetch;

    const token = "a".repeat(32);
    const res = await callChimeraEvaluate(
      {
        company_name: "STC",
        role_title: "Backend Engineer",
        location: "Riyadh, Saudi Arabia",
        expected_salary: 18000,
      },
      mockFetch,
      { CHIMERA_API_URL: "http://127.0.0.1:8765/", CHIMERA_API_TOKEN: token },
    );

    assert.equal(seenUrl, "http://127.0.0.1:8765/career/evaluate");
    assert.equal(seenAuth, `Bearer ${token}`);
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.data.decision, "eligible");
      assert.equal(res.data.expected_salary_sar, 18000);
      assert.equal(res.data.submission_authorized, false);
      assert.equal(res.data.request_id, "req-123");
    }
  });

  it("checks health endpoint when configured", async () => {
    const mockFetch = (async () =>
      new Response(JSON.stringify({ status: "ok" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })) as unknown as typeof fetch;

    const res = await callChimeraHealth(mockFetch, { CHIMERA_API_URL: "http://127.0.0.1:8765" });
    assert.deepEqual(res, { ok: true, data: { status: "ok" } });
  });

  it("rejects remote plain HTTP and credentialed or short-token configuration", () => {
    assert.deepEqual(
      getChimeraConfig({
        CHIMERA_API_URL: "http://chimera.example.com",
        CHIMERA_API_TOKEN: "a".repeat(32),
      }),
      {},
    );
    assert.deepEqual(
      getChimeraConfig({
        CHIMERA_API_URL: "https://user:secret@chimera.example.com",
        CHIMERA_API_TOKEN: "a".repeat(32),
      }),
      {},
    );
    assert.deepEqual(
      getChimeraConfig({ CHIMERA_API_URL: "https://chimera.example.com", CHIMERA_API_TOKEN: "short" }),
      {},
    );
    assert.equal(
      getChimeraConfig({
        CHIMERA_API_URL: "https://chimera.example.com/base/",
        CHIMERA_API_TOKEN: "a".repeat(32),
      }).baseUrl,
      "https://chimera.example.com/base",
    );
  });

  it("rejects invalid job URLs, excessive text, and invalid salary ranges", () => {
    const base = { company_name: "STC", role_title: "Engineer", location: "Riyadh" };
    assert.equal(normalizeChimeraPayload({ ...base, job_url: "javascript:alert(1)" }).ok, false);
    assert.equal(normalizeChimeraPayload({ ...base, job_url: "http://example.com/job" }).ok, false);
    assert.equal(normalizeChimeraPayload({ ...base, job_description: "x".repeat(20_001) }).ok, false);
    assert.equal(
      normalizeChimeraPayload({ ...base, published_salary_min: 20_000, published_salary_max: 10_000 }).ok,
      false,
    );
    assert.equal(normalizeChimeraPayload({ ...base, required_years_exp: Number.NaN }).ok, false);
  });

  it("does not follow redirects or coerce string authorization flags", async () => {
    let calls = 0;
    const redirectFetch = (async () => {
      calls += 1;
      return new Response(null, { status: 302, headers: { location: "https://evil.example/collect" } });
    }) as typeof fetch;
    const redirected = await callChimeraEvaluate(
      { company_name: "STC", role_title: "Engineer", location: "Riyadh" },
      redirectFetch,
      { CHIMERA_API_URL: "https://chimera.example.com", CHIMERA_API_TOKEN: "a".repeat(32) },
    );
    assert.equal(redirected.ok, false);
    assert.equal(calls, 1);

    for (const [flag, expected] of [["false", false], ["true", false], [true, true]] as const) {
      const mockFetch = (async () =>
        new Response(JSON.stringify({ decision: "review", submission_authorized: flag }), {
          status: 200,
          headers: { "content-type": "application/json" },
        })) as typeof fetch;
      const result = await callChimeraEvaluate(
        { company_name: "STC", role_title: "Engineer", location: "Riyadh" },
        mockFetch,
        { CHIMERA_API_URL: "https://chimera.example.com", CHIMERA_API_TOKEN: "a".repeat(32) },
      );
      assert.equal(result.ok, true);
      if (result.ok) assert.equal(result.data.submission_authorized, expected);
    }
  });

  it("bounds streamed JSON responses", async () => {
    const mockFetch = (async () =>
      new Response(JSON.stringify({ decision: "review", reasons: ["x".repeat(70_000)] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })) as typeof fetch;
    const result = await callChimeraEvaluate(
      { company_name: "STC", role_title: "Engineer", location: "Riyadh" },
      mockFetch,
      { CHIMERA_API_URL: "https://chimera.example.com", CHIMERA_API_TOKEN: "a".repeat(32) },
    );
    assert.equal(result.ok, false);
  });
});
