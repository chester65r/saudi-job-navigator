import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Sql } from "./db.ts";
import {
  deleteCareerApplication,
  listAllCareerApplications,
  listCareerApplications,
  recordCareerEvaluation,
  upsertCareerApplication,
} from "./career-persistence.ts";

function makeMockSql() {
  const calls: Array<{ text: string; params: unknown[] }> = [];
  const sql = (async () => []) as unknown as Sql;
  sql.query = async <T = Record<string, unknown>>(text: string, params: unknown[] = []) => {
    calls.push({ text, params });
    return [] as T[];
  };
  return { sql, calls };
}

describe("career-persistence", () => {
  it("upserts career applications with user-scoped conflict guard", async () => {
    const { sql, calls } = makeMockSql();
    await upsertCareerApplication(sql, {
      id: "app-1",
      user_id: "user-1",
      company: "Aramco",
      role: "Cloud Engineer",
      city: "Dhahran",
      url: "https://example.com/job/1",
      status: "saved",
      steps: { letter: true },
      source: "Indeed",
      email: "hr@example.com",
      phone: "",
      notes: "Call back",
      posted: "",
    });
    assert.equal(calls.length, 1);
    assert.match(calls[0].text, /INSERT INTO career_applications/);
    assert.match(calls[0].text, /WHERE career_applications\.user_id = EXCLUDED\.user_id/);
    assert.equal(calls[0].params[1], "user-1");
    assert.equal(calls[0].params[7], '{"letter":true}');
    assert.match(calls[0].text, /deleted_at IS NULL/, "a deleted row must not be revived");
    assert.deepEqual(calls[0].params.slice(8), ["Indeed", "hr@example.com", "", "Call back", ""]);
  });

  it("reads every page of applications without duplicates", async () => {
    const { sql } = makeMockSql();
    const all = Array.from({ length: 450 }, (_, index) => ({ id: `app-${index}` }));
    sql.query = async <T = Record<string, unknown>>(_text: string, params: unknown[] = []) =>
      all.slice(Number(params[2]), Number(params[2]) + Number(params[1])) as T[];
    assert.equal((await listAllCareerApplications(sql, "user-1")).length, 450);
  });

  it("scopes deletion to the owner", async () => {
    const { sql, calls } = makeMockSql();
    await deleteCareerApplication(sql, "user-1", "app-1");
    assert.match(calls[0].text, /WHERE id = \$1 AND user_id = \$2/);
    assert.deepEqual(calls[0].params, ["app-1", "user-1"]);
  });

  it("clamps listCareerApplications limit between 1 and 200", async () => {
    const { sql, calls } = makeMockSql();
    await listCareerApplications(sql, "user-1", 999);
    await listCareerApplications(sql, "user-1", 0);
    assert.equal(calls[0].params[1], 200);
    assert.equal(calls[1].params[1], 1);
  });

  it("records Chimera evaluation results", async () => {
    const { sql, calls } = makeMockSql();
    await recordCareerEvaluation(sql, {
      id: "eval-1",
      user_id: "user-1",
      application_id: "app-1",
      company: "STC",
      role: "Platform Engineer",
      location: "Riyadh, Saudi Arabia",
      decision: "eligible",
      reasons: ["Saudi location verified"],
      expected_salary_sar: 20000,
      request_id: "req-42",
    });
    assert.equal(calls.length, 1);
    assert.match(calls[0].text, /INSERT INTO career_evaluations/);
    assert.match(
      calls[0].text,
      /WHERE id = \$3 AND user_id = \$2/,
      "application ownership must be checked atomically with insertion",
    );
    assert.match(calls[0].text, /WHERE \$3::text IS NULL OR EXISTS/);
    assert.equal(calls[0].params[6], "eligible");
    assert.equal(calls[0].params[7], '["Saudi location verified"]');
  });
});
