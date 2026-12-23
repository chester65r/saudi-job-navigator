#!/usr/bin/env node
/**
 * Disposable, real-PostgreSQL integration check. No external database is read or
 * modified. Requires the dev-only @serve-tools/postgres binary package.
 */
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, rm, symlink } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import pg from "pg";
import { serializeSignedCookie } from "better-call";
import { stopProcessGroup } from "./process-group.mjs";
import {
  createEphemeralCluster,
  pgHome,
  postgresqlVersion,
} from "@serve-tools/postgres";
import {
  listCareerApplications,
  recordCareerEvaluation,
  upsertCareerApplication,
} from "../src/lib/career-persistence.ts";
import { consumeConnectorRateLimit } from "../src/lib/connector-rate-limit.ts";

const execFileAsync = promisify(execFile);
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const migrateScript = join(root, "scripts", "migrate.mjs");
const envWrapper = join(root, "scripts", "with-app-env.mjs");

async function prepareBinaryLibraries() {
  if (process.platform !== "linux") return null;
  const libraryDir = join(pgHome(), "lib");
  if (existsSync(join(libraryDir, "libpq.so.5"))) return null;

  // npm does not preserve this upstream symlink in the binary package. Keep the
  // workaround in a temporary directory rather than modifying node_modules or
  // the host. The loader and all spawned PostgreSQL tools inherit this path.
  const temporaryDir = await mkdtemp(join(tmpdir(), "dawam-pg-libs-"));
  const versioned = (await readdir(libraryDir))
    .filter((name) => /^libpq\.so\.5\./.test(name))
    .sort();
  assert.ok(versioned.length > 0, "PostgreSQL package must contain libpq");
  await symlink(join(libraryDir, versioned.at(-1)), join(temporaryDir, "libpq.so.5"));
  process.env.LD_LIBRARY_PATH = [
    temporaryDir,
    libraryDir,
    process.env.LD_LIBRARY_PATH,
  ].filter(Boolean).join(":");
  return temporaryDir;
}

function connectionUrl(connection, database = connection.database) {
  const url = new URL(`postgresql://localhost/${encodeURIComponent(database)}`);
  url.username = connection.user;
  if (connection.password) url.password = connection.password;
  if (connection.port) url.port = String(connection.port);
  // node-postgres gives this query parameter precedence over the URL hostname.
  // On Unix this selects the ephemeral cluster's private socket.
  url.searchParams.set("host", connection.host);
  url.searchParams.set("sslmode", "disable");
  return url.toString();
}

async function runMigrator(databaseUrl, authEnabled) {
  try {
    const { stdout, stderr } = await execFileAsync(
      process.execPath,
      [envWrapper, process.execPath, migrateScript],
      {
        cwd: root,
        timeout: 60_000,
        maxBuffer: 4 * 1024 * 1024,
        env: {
          ...process.env,
          DATABASE_URL: databaseUrl,
          VITE_AUTH_ENABLED: authEnabled ? "true" : "false",
        },
      },
    );
    return { stdout, stderr };
  } catch (error) {
    throw new Error(
      `Migrator failed (auth=${authEnabled}):\n${error.stdout ?? ""}\n${error.stderr ?? ""}\n${error.message}`,
    );
  }
}

async function tableNames(client) {
  const result = await client.query(
    "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename",
  );
  return result.rows.map((row) => row.tablename);
}

async function migrationNames(client) {
  const result = await client.query("SELECT name FROM _migrations ORDER BY name");
  return result.rows.map((row) => row.name);
}

async function checkSharedSqlTimestamp(databaseUrl) {
  // db.ts intentionally has no pool shutdown API for serverless consumers. Run
  // this assertion in a short-lived child so its pool cannot hold this test open.
  const program = `
    const pg = (await import('pg')).default;
    const parserBefore = pg.types.getTypeParser(1184, 'text');
    const { dbSource, getSql } = await import('./src/lib/db.ts');
    const sql = await getSql();
    const rows = await sql.query('SELECT created_at, updated_at FROM career_applications WHERE id = $1', ['shared-id']);
    const value = rows[0]?.updated_at;
    const globalParserUnchanged = parserBefore === pg.types.getTypeParser(1184, 'text');
    process.stdout.write(JSON.stringify({ dbSource, count: rows.length, type: typeof value, value, globalParserUnchanged }), () => process.exit(0));
  `;
  const { stdout } = await execFileAsync(
    process.execPath,
    ["--input-type=module", "--eval", program],
    {
      cwd: root,
      timeout: 30_000,
      env: { ...process.env, DATABASE_URL: databaseUrl, VITE_AUTH_ENABLED: "true" },
    },
  );
  const result = JSON.parse(stdout);
  assert.equal(result.dbSource, "neon");
  assert.equal(result.count, 1);
  assert.equal(result.type, "string", "TIMESTAMPTZ must be JSON-safe and driver-independent");
  assert.equal(result.globalParserUnchanged, true, "app parsers must not mutate Better Auth's pg registry");
  assert.ok(Number.isFinite(Date.parse(result.value)), "timestamp must be an ISO/parseable string");
  return result;
}

async function availablePort() {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  assert.ok(address && typeof address === "object");
  const { port } = address;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function waitForServer(origin, child, logs) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(`Vite exited before becoming ready:\n${logs()}`);
    }
    try {
      const response = await fetch(`${origin}/__app-env`);
      if (response.ok) return;
    } catch {
      // The listener may not be bound yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error(`Timed out waiting for Vite:\n${logs()}`);
}

async function serverFunctionId(origin, modulePath, exportName) {
  const response = await fetch(`${origin}${modulePath}`);
  assert.equal(response.status, 200, `could not load ${modulePath}`);
  const source = await response.text();
  const exportAt = source.indexOf(`export const ${exportName}`);
  assert.ok(exportAt >= 0, `could not locate ${exportName}`);
  const rpcAt = source.indexOf('createClientRpc("', exportAt);
  assert.ok(rpcAt >= 0, `could not locate the client RPC id for ${exportName}`);
  const idAt = rpcAt + 'createClientRpc("'.length;
  const idEnd = source.indexOf('")', idAt);
  assert.ok(idEnd > idAt, `could not parse the client RPC id for ${exportName}`);
  return source.slice(idAt, idEnd);
}

async function callServerFunction(origin, id, { method = "POST", cookie } = {}) {
  return fetch(`${origin}/_serverFn/${id}`, {
    method,
    headers: {
      Origin: origin,
      Accept: "application/json",
      "x-tsr-serverFn": "true",
      "Sec-Fetch-Site": "same-origin",
      "Sec-Fetch-Mode": "cors",
      "Sec-Fetch-Dest": "empty",
      ...(cookie ? { Cookie: cookie } : {}),
    },
  });
}

async function checkBrowserWorkspaces(origin, cookieFor) {
  if (!process.argv.includes("--browser") && process.env.DAWAM_BROWSER_E2E !== "1") {
    return "not requested";
  }
  const { chromium } = await import("playwright");
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.CHROME_PATH || undefined,
    args: ["--no-sandbox", "--disable-dev-shm-usage"],
  });
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    const pageErrors = [];
    page.on("pageerror", (error) => pageErrors.push(error.message));
    const selectAccount = async (userId) => {
      await context.clearCookies();
      await context.addCookies([{
        name: "__Host-grok-auth.session_token",
        value: cookieFor(userId).split("=").slice(1).join("="),
        // CDP rejects Secure __Host cookies supplied by URL on plain HTTP.
        // An exact IP (no leading dot) stays host-only in Chromium rather than
        // being shared with localhost. This changes test setup only, not app cookies.
        domain: new URL(origin).hostname,
        httpOnly: true,
        secure: true,
        sameSite: "Lax",
        path: "/",
      }]);
    };
    const openPipeline = async () => {
      await page.goto(origin, { waitUntil: "domcontentloaded" });
      await page.getByRole("button", { name: /^Track/ }).waitFor({ timeout: 15_000 });
      await page.getByRole("button", { name: /^Track/ }).click();
    };

    await selectAccount("alice");
    await openPipeline();
    await page.getByText("Alice role", { exact: true }).waitFor({ timeout: 15_000 });
    assert.equal(await page.getByText("Bob role", { exact: true }).count(), 0);

    await selectAccount("bob");
    await openPipeline();
    await page.getByText("Bob role", { exact: true }).waitFor({ timeout: 15_000 });
    assert.equal(await page.getByText("Alice role", { exact: true }).count(), 0);
    assert.deepEqual(pageErrors, []);

    const anonymous = await browser.newPage();
    await anonymous.goto(origin, { waitUntil: "domcontentloaded" });
    await anonymous.getByRole("button", { name: "Continue with Google" }).waitFor({
      timeout: 15_000,
    });
    assert.equal(await anonymous.getByText("Alice role", { exact: true }).count(), 0);
    assert.equal(await anonymous.getByText("Bob role", { exact: true }).count(), 0);
    await context.close();
    return "passed with signed-cookie fixtures (not Google OAuth)";
  } finally {
    await browser.close();
  }
}

async function checkAuthRuntime(databaseUrl, sqlPool) {
  const secret = "disposable-postgres-runtime-test-secret-only";
  const sessions = {};
  for (const userId of ["alice", "bob"]) {
    const token = randomUUID();
    // Better Auth stores the raw token but sends an HMAC-signed cookie.
    sessions[userId] = (await serializeSignedCookie("", token, secret)).replace("=", "");
    await sqlPool.query(
      `INSERT INTO "user" (id, name, email, "emailVerified", "createdAt", "updatedAt")
       VALUES ($1, $2, $3, TRUE, NOW(), NOW())`,
      [userId, userId === "alice" ? "Alice Test" : "Bob Test", `${userId}@example.invalid`],
    );
    await sqlPool.query(
      `INSERT INTO "session"
         (id, token, "userId", "expiresAt", "createdAt", "updatedAt")
       VALUES ($1, $2, $3, NOW() + INTERVAL '1 hour', NOW(), NOW())`,
      [randomUUID(), token, userId],
    );
  }
  await sqlPool.query(
    `INSERT INTO "account"
       (id, "accountId", "providerId", "userId", "createdAt", "updatedAt")
     VALUES ($1, $2, 'google', 'alice', NOW(), NOW())`,
    [randomUUID(), "google-alice-fixture"],
  );

  const port = await availablePort();
  const origin = `http://127.0.0.1:${port}`;
  const viteBin = join(root, "node_modules", "vite", "bin", "vite.js");
  const child = spawn(
    process.execPath,
    [
      envWrapper,
      process.execPath,
      viteBin,
      "dev",
      "--host",
      "127.0.0.1",
      "--port",
      String(port),
      "--strictPort",
      "--bypass-lock",
    ],
    {
      cwd: root,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        DATABASE_URL: databaseUrl,
        VITE_AUTH_ENABLED: "true",
        VITE_AUTH_BASE_URL: `${origin}/api/auth`,
        BETTER_AUTH_URL: origin,
        BETTER_AUTH_SECRET: secret,
        GOOGLE_CLIENT_ID: "dummy-google-client",
        GOOGLE_CLIENT_SECRET: "dummy-google-secret",
        GROK_AUTH_CLIENT_ID: "",
        GROK_AUTH_CLIENT_SECRET: "",
        GROK_PREVIEW_CLIENT_ID: "",
        GROK_PREVIEW_CLIENT_SECRET: "",
        AUTH_TRUST_PROXY_HEADERS: "false",
      },
      detached: process.platform !== "win32",
    },
  );
  let output = "";
  const appendOutput = (chunk) => {
    output = `${output}${chunk}`.slice(-20_000);
  };
  child.stdout.on("data", appendOutput);
  child.stderr.on("data", appendOutput);
  const logs = () => output;

  try {
    await waitForServer(origin, child, logs);
    const cookieFor = (userId) => `__Host-grok-auth.session_token=${sessions[userId]}`;

    const sessionResponse = await fetch(`${origin}/api/auth/get-session`, {
      headers: { Cookie: cookieFor("alice") },
    });
    const sessionBody = await sessionResponse.text();
    assert.equal(sessionResponse.status, 200, sessionBody);
    const session = JSON.parse(sessionBody);
    assert.equal(session?.user?.id, "alice");

    const accountsResponse = await fetch(`${origin}/api/auth/list-accounts`, {
      headers: { Cookie: cookieFor("alice") },
    });
    const accountsBody = await accountsResponse.text();
    assert.equal(accountsResponse.status, 200, accountsBody);
    const accounts = JSON.parse(accountsBody);
    assert.ok(
      Array.isArray(accounts) && accounts.some((account) => account.providerId === "google"),
      "the explicit test account link must be visible to its owner",
    );
    const anonymousAccounts = await fetch(`${origin}/api/auth/list-accounts`);
    assert.equal(anonymousAccounts.status, 401);

    const readinessId = await serverFunctionId(
      origin,
      "/src/lib/app-data/readiness.ts",
      "getConnectorReadiness",
    );
    const anonymousReadiness = await callServerFunction(origin, readinessId);
    assert.equal(anonymousReadiness.status, 401);
    const aliceReadiness = await callServerFunction(origin, readinessId, {
      cookie: cookieFor("alice"),
    });
    const readinessBody = await aliceReadiness.text();
    assert.equal(aliceReadiness.status, 200, readinessBody);

    const listId = await serverFunctionId(
      origin,
      "/src/lib/career-server.ts",
      "loadCareerWorkspaceFn",
    );
    const anonymousList = await callServerFunction(origin, listId, { method: "GET" });
    assert.equal(anonymousList.status, 401);
    const aliceList = await callServerFunction(origin, listId, {
      method: "GET",
      cookie: cookieFor("alice"),
    });
    const aliceBody = await aliceList.text();
    assert.equal(aliceList.status, 200, aliceBody);
    assert.ok(aliceBody.includes("shared-id"));
    assert.ok(!aliceBody.includes("bob-id"));

    const bobList = await callServerFunction(origin, listId, {
      method: "GET",
      cookie: cookieFor("bob"),
    });
    const bobBody = await bobList.text();
    assert.equal(bobList.status, 200, bobBody);
    assert.ok(bobBody.includes("bob-id"));
    assert.ok(!bobBody.includes("shared-id"));

    const browserWorkspaces = await checkBrowserWorkspaces(origin, cookieFor);
    return {
      databaseBackedSessions: "passed with manual fixtures (not Google OAuth)",
      accountLinkRead: "passed",
      readinessAnonymous: 401,
      readinessAuthenticated: 200,
      applicationIsolation: "alice and bob received only their own rows",
      browserWorkspaces,
    };
  } catch (error) {
    throw new Error(`${error.message}\nVite logs:\n${logs()}`);
  } finally {
    await stopProcessGroup(child);
  }
}

const temporaryLibraries = await prepareBinaryLibraries();
let cluster;
let admin;
let pool;
try {
  cluster = await createEphemeralCluster({ user: "dawam_test" });
  admin = new pg.Client({ connectionString: connectionUrl(cluster.connection) });
  await admin.connect();

  const mainUrl = connectionUrl(cluster.connection);
  await runMigrator(mainUrl, false);
  let tables = await tableNames(admin);
  assert.deepEqual(tables, [
    "_migrations",
    "career_applications",
    "career_evaluations",
    "career_profiles",
    "connector_rate_limits",
  ]);
  assert.deepEqual(await migrationNames(admin), [
    "0002_career_applications.sql",
    "0003_connector_rate_limits.sql",
    "0004_career_cloud_sync.sql",
  ]);

  // A rerun must be a no-op, then enabling auth later must preserve app rows.
  const rerun = await runMigrator(mainUrl, false);
  assert.match(rerun.stdout, /up to date/);
  pool = new pg.Pool({ connectionString: mainUrl, max: 12 });
  const sql = {
    query: async (text, params = []) => (await pool.query(text, params)).rows,
  };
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
  await runMigrator(mainUrl, true);
  tables = await tableNames(admin);
  for (const table of ["account", "session", "user", "verification"]) {
    assert.ok(tables.includes(table), `auth-on migration missing ${table}`);
  }
  assert.deepEqual(await migrationNames(admin), [
    "0001_auth.sql",
    "0002_career_applications.sql",
    "0003_connector_rate_limits.sql",
    "0004_career_cloud_sync.sql",
  ]);
  assert.equal(
    (await listCareerApplications(sql, "alice"))[0]?.role,
    "Alice role",
    "enabling auth must not drop existing application data",
  );

  await upsertCareerApplication(sql, application("bob-id", "bob", "Bob role"));
  assert.deepEqual(
    await upsertCareerApplication(sql, application("shared-id", "bob", "Must not overwrite")),
    [],
  );
  assert.deepEqual((await listCareerApplications(sql, "alice")).map((row) => row.role), ["Alice role"]);
  assert.deepEqual((await listCareerApplications(sql, "bob")).map((row) => row.role), ["Bob role"]);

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
  assert.deepEqual(await recordCareerEvaluation(sql, evaluation("cross-user", "bob-id")), []);
  assert.equal((await recordCareerEvaluation(sql, evaluation("own", "shared-id"))).length, 1);

  // Deletion erases content, survives a late upload, and stays per account.
  const { deleteCareerApplication, listDeletedApplicationIds, loadCareerProfile, upsertCareerProfile } = await import("../src/lib/career-persistence.ts");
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

  const decisions = await Promise.all(
    Array.from({ length: 20 }, () => consumeConnectorRateLimit(sql, "alice", "gmail", 10)),
  );
  assert.equal(decisions.filter(Boolean).length, 10, "concurrent requests must not exceed the allowance");
  assert.equal(await consumeConnectorRateLimit(sql, "bob", "gmail", 10), true, "limits are per user");
  const timestamp = await checkSharedSqlTimestamp(mainUrl);
  const authRuntime = await checkAuthRuntime(mainUrl, pool);
  await pool.end();
  pool = undefined;

  // Two fresh deploy workers start together. The advisory lock must make both
  // exit successfully and leave one record per file, not duplicate/partial DDL.
  await admin.query("CREATE DATABASE dawam_concurrent");
  const concurrentUrl = connectionUrl(cluster.connection, "dawam_concurrent");
  const workers = await Promise.allSettled([
    runMigrator(concurrentUrl, true),
    runMigrator(concurrentUrl, true),
  ]);
  for (const worker of workers) {
    assert.equal(worker.status, "fulfilled", worker.status === "rejected" ? worker.reason : "");
  }
  const concurrent = new pg.Client({ connectionString: concurrentUrl });
  await concurrent.connect();
  try {
    assert.deepEqual(await migrationNames(concurrent), [
      "0001_auth.sql",
      "0002_career_applications.sql",
      "0003_connector_rate_limits.sql",
      "0004_career_cloud_sync.sql",
    ]);
    assert.equal((await concurrent.query("SELECT COUNT(*)::int AS count FROM _migrations")).rows[0].count, 4);
  } finally {
    await concurrent.end();
  }

  console.log(JSON.stringify({
    postgresqlVersion,
    authUpgrade: "passed without data loss",
    concurrentMigrators: 2,
    crossUserChecks: "passed",
    concurrentRateLimit: "10/20 admitted at limit 10",
    sharedSqlTimestamp: timestamp,
    authRuntime,
  }));
} finally {
  if (pool) await pool.end().catch(() => {});
  if (admin) await admin.end().catch(() => {});
  if (cluster) await cluster.stop();
  if (temporaryLibraries) await rm(temporaryLibraries, { recursive: true, force: true });
}
