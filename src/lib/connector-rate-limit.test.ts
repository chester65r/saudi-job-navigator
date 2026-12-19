import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import type { Sql } from "./db.ts";
import { consumeConnectorRateLimit } from "./connector-rate-limit.ts";

async function database(): Promise<{ sql: Sql; pg: PGlite }> {
  const pg = new PGlite();
  await pg.waitReady;
  await pg.exec(await readFile("migrations/0003_connector_rate_limits.sql", "utf8"));
  const sql = {} as Sql;
  sql.query = async <T>(text: string, params: unknown[] = []) => {
    const result = await pg.query<T>(text, params);
    return result.rows;
  };
  return { sql, pg };
}

describe("connector rate limits", () => {
  it("enforces per-user and per-connector allowances and resets expired windows", async () => {
    const { sql, pg } = await database();
    try {
      assert.equal(await consumeConnectorRateLimit(sql, "alice", "gmail", 2), true);
      assert.equal(await consumeConnectorRateLimit(sql, "alice", "gmail", 2), true);
      assert.equal(await consumeConnectorRateLimit(sql, "alice", "gmail", 2), false);
      assert.equal(await consumeConnectorRateLimit(sql, "bob", "gmail", 2), true);
      assert.equal(await consumeConnectorRateLimit(sql, "alice", "google_calendar", 2), true);

      await pg.query(
        "UPDATE connector_rate_limits SET window_started_at = NOW() - INTERVAL '2 hours' WHERE user_id = $1 AND connector = $2",
        ["alice", "gmail"],
      );
      assert.equal(await consumeConnectorRateLimit(sql, "alice", "gmail", 2), true);
    } finally {
      await pg.close();
    }
  });

  it("rejects invalid identities before querying", async () => {
    const { sql, pg } = await database();
    try {
      await assert.rejects(consumeConnectorRateLimit(sql, "", "gmail"));
      await assert.rejects(consumeConnectorRateLimit(sql, "alice", "unknown"));
    } finally {
      await pg.close();
    }
  });
});
