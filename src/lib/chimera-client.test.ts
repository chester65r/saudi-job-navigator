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
});
