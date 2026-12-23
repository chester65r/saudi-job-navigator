#!/usr/bin/env node
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const mode = process.argv[2];
if (mode !== "auth-on" && mode !== "auth-off") {
  console.error("usage: node scripts/check-pglite.mjs <auth-on|auth-off>");
  process.exit(2);
}

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
process.env.DATABASE_URL = "";
process.env.VITE_AUTH_ENABLED = mode === "auth-off" ? "false" : "true";

const { createServer } = await import("vite");
const server = await createServer({
  root,
  configFile: join(root, "vite.config.ts"),
  logLevel: "error",
  appType: "custom",
  server: { middlewareMode: true, hmr: false },
});

let pg;
try {
  const db = await server.ssrLoadModule("/src/lib/db.ts");
  const sql = await db.getSql();
  pg = await db.getPglite();
  const tables = (await sql.query(
    "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename",
  )).map((row) => row.tablename);
  const migrations = (await sql.query("SELECT name FROM _migrations ORDER BY name"))
    .map((row) => row.name);
  const authTables = ["account", "session", "user", "verification"];
  for (const table of ["career_applications", "career_evaluations", "career_profiles", "connector_rate_limits"]) {
    assert.ok(tables.includes(table), `${mode}: missing ${table}`);
  }
  for (const table of authTables) {
    assert.equal(tables.includes(table), mode === "auth-on", `${mode}: unexpected ${table} selection`);
  }
  assert.equal(migrations.includes("0001_auth.sql"), mode === "auth-on");

  if (mode === "auth-on") {
    const {
      listCareerApplications,
      recordCareerEvaluation,
      upsertCareerApplication,
    } = await server.ssrLoadModule("/src/lib/career-persistence.ts");
    const { consumeConnectorRateLimit } = await server.ssrLoadModule(
      "/src/lib/connector-rate-limit.ts",
    );
    const application = (id, userId, role) => ({
      id,
      user_id: userId,
      company: "Example",
      role,
      city: "Jeddah",
      url: "https://example.com/jobs/1",
      status: "opened",
      steps: { read: true },
    });
    await upsertCareerApplication(sql, application("shared-id", "alice", "Alice role"));
    await upsertCareerApplication(sql, application("bob-id", "bob", "Bob role"));
    const collision = await upsertCareerApplication(
      sql,
      application("shared-id", "bob", "Must not overwrite"),
    );
    assert.deepEqual(collision, [], "cross-user ID collision must not update or return a row");
    const aliceRows = await listCareerApplications(sql, "alice");
    assert.deepEqual(aliceRows.map((row) => row.role), ["Alice role"]);
    assert.equal(typeof aliceRows[0].updated_at, "string");
    assert.ok(Number.isFinite(Date.parse(aliceRows[0].updated_at)));
    assert.deepEqual(
      (await listCareerApplications(sql, "bob")).map((row) => row.role),
      ["Bob role"],
    );

    const evaluation = (id, applicationId) => ({
      id,
      user_id: "alice",
      application_id: applicationId,
      company: "Example",
      role: "Role",
      location: "Jeddah",
      decision: "review",
      reasons: [],
      expected_salary_sar: null,
      request_id: id,
    });
    assert.deepEqual(
      await recordCareerEvaluation(sql, evaluation("cross-user-eval", "bob-id")),
      [],
      "an evaluation must not reference another user's application",
    );
    assert.equal(
      (await recordCareerEvaluation(sql, evaluation("own-eval", "shared-id"))).length,
      1,
    );

    // Deletion erases content, survives a late upload, and stays per account.
    const { deleteCareerApplication, listDeletedApplicationIds, loadCareerProfile, upsertCareerProfile } = await server.ssrLoadModule("/src/lib/career-persistence.ts");
    await upsertCareerApplication(sql, { ...application("gone", "alice", "Secret role"), notes: "secret note" });
    assert.equal((await listCareerApplications(sql, "alice")).find((row) => row.id === "gone")?.notes, "secret note");
    await recordCareerEvaluation(sql, evaluation("gone-eval", "gone"));
    await deleteCareerApplication(sql, "bob", "gone");
    assert.deepEqual(await listDeletedApplicationIds(sql, "alice"), [], "another user must not delete it");
    await deleteCareerApplication(sql, "alice", "gone");
    assert.deepEqual(await listDeletedApplicationIds(sql, "alice"), ["gone"]);
    assert.deepEqual(await listDeletedApplicationIds(sql, "bob"), []);
    // Deleted before its upload arrived: the late upload must not restore it.
    await deleteCareerApplication(sql, "bob", "never-uploaded");
    assert.deepEqual(await listDeletedApplicationIds(sql, "bob"), ["never-uploaded"]);
    assert.deepEqual(await upsertCareerApplication(sql, application("never-uploaded", "bob", "Late")), []);
    assert.deepEqual(await upsertCareerApplication(sql, application("gone", "alice", "Revived")), []);
    assert.deepEqual(await recordCareerEvaluation(sql, evaluation("late-eval", "gone")), []);
    const [tombstone] = await sql.query("SELECT role, company, notes, url FROM career_applications WHERE id = 'gone'");
    assert.deepEqual(tombstone, { role: "", company: "", notes: "", url: "" });
    assert.deepEqual(await sql.query("SELECT id FROM career_evaluations WHERE id = 'gone-eval'"), []);
    await upsertCareerProfile(sql, "alice", { name: "Alice" });
    await upsertCareerProfile(sql, "alice", { name: "Alice 2" });
    assert.deepEqual((await loadCareerProfile(sql, "alice"))?.profile, { name: "Alice 2" });
    assert.equal(await loadCareerProfile(sql, "bob"), null);

    assert.equal(await consumeConnectorRateLimit(sql, "alice", "gmail", 1), true);
    assert.equal(await consumeConnectorRateLimit(sql, "alice", "gmail", 1), false);
    assert.equal(await consumeConnectorRateLimit(sql, "bob", "gmail", 1), true);
  }

  console.log(JSON.stringify({ mode, tables, migrations, crossUserChecks: mode === "auth-on" }));
} finally {
  if (pg) await pg.close();
  await server.close();
}
