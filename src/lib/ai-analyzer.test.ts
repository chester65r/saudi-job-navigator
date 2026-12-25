import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  analyzeJob,
  analyzeJobLocally,
  analyzePipeline,
  analyzePipelineLocally,
} from "./ai-analyzer.ts";

describe("ai-analyzer", () => {
  it("computes local job fit analysis when no LLM key is configured", async () => {
    const result = await analyzeJob(
      {
        role: "Senior Backend Engineer",
        company: "STC",
        city: "Riyadh",
        cvSummary: "Senior Backend Engineer with TypeScript, Python, and PostgreSQL experience.",
        jobDescription: "Looking for a Backend Engineer skilled in Python and PostgreSQL in Riyadh.",
      },
      fetch,
      {},
    );
    assert.equal(result.provider, "local");
    assert.ok(result.fitScore >= 70);
    assert.ok(result.strengths.length > 0);
    assert.ok(result.nextAction.length > 0);
  });

  it("uses Gemini when GEMINI_API_KEY is configured", async () => {
    let seenUrl = "";
    const mockFetch = (async (url: string | URL | Request) => {
      seenUrl = String(url);
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      fitScore: 88,
                      summary: "Strong match for Riyadh backend role.",
                      strengths: ["Python & Postgres match"],
                      gaps: ["Kubernetes not mentioned"],
                      nextAction: "Submit via official portal.",
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as unknown as typeof fetch;

    const result = await analyzeJob(
      { role: "Backend Engineer", company: "STC", city: "Riyadh", cvSummary: "Python dev" },
      mockFetch,
      { GEMINI_API_KEY: "test-gemini-key" },
    );

    assert.match(seenUrl, /generativelanguage\.googleapis\.com/);
    assert.equal(result.provider, "gemini");
    assert.equal(result.fitScore, 88);
    assert.deepEqual(result.strengths, ["Python & Postgres match"]);
  });

  it("falls back to xAI when GEMINI_API_KEY is absent and XAI_API_KEY is set", async () => {
    const mockFetch = (async () =>
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  healthScore: 76,
                  summary: "Good momentum; 2 roles ready to submit.",
                  bottlenecks: ["2 opened roles not submitted"],
                  priorities: ["Submit Aramco application today"],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      )) as unknown as typeof fetch;

    const result = await analyzePipeline(
      {
        city: "Riyadh",
        applications: [
          { role: "Cloud Engineer", company: "Aramco", status: "opened", stepsDone: 3, updatedAt: Date.now() },
        ],
      },
      mockFetch,
      { XAI_API_KEY: "test-xai-key" },
    );

    assert.equal(result.provider, "xai");
    assert.equal(result.healthScore, 76);
  });

  it("uses AI Gateway before a direct key when both are configured", async () => {
    const seenUrls: string[] = [];
    const mockFetch = (async (url: string | URL | Request) => {
      seenUrls.push(String(url));
      return Response.json({
        choices: [{ message: { content: JSON.stringify({ fitScore: 81, summary: "Good match." }) } }],
      });
    }) as unknown as typeof fetch;

    const result = await analyzeJob({ role: "Key Account Manager" }, mockFetch, {
      AI_GATEWAY_API_KEY: "test-gateway-key",
      GEMINI_API_KEY: "test-gemini-key",
    });

    assert.deepEqual(seenUrls, ["https://ai-gateway.vercel.sh/v1/chat/completions"]);
    assert.equal(result.provider, "gemini");
    assert.equal(result.fitScore, 81);
  });

  it("falls back to local analysis when AI Gateway refuses the request", async () => {
    const mockFetch = (async () => new Response("{}", { status: 402 })) as unknown as typeof fetch;
    const result = await analyzeJob({ role: "Key Account Manager" }, mockFetch, {
      AI_GATEWAY_API_KEY: "test-gateway-key",
    });
    assert.equal(result.provider, "local");
  });

  it("flags empty pipeline and missing CV locally", () => {
    const empty = analyzePipelineLocally({ applications: [] });
    assert.equal(empty.provider, "local");
    assert.ok(empty.bottlenecks.length > 0);

    const noCv = analyzeJobLocally({ role: "Data Analyst", company: "NEOM" });
    assert.ok(noCv.gaps.some((g) => g.includes("CV summary")));
  });
});
