#!/usr/bin/env node
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { stopProcessGroup } from "./process-group.mjs";

const PORT = Number(process.env.E2E_PORT || 4173);
const BASE_URL = `http://127.0.0.1:${PORT}`;
const root = join(dirname(fileURLToPath(import.meta.url)), "..");

async function waitForServer(url, child, logs, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(`Preview server exited before becoming ready:\n${logs()}`);
    }
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // The listener may not be bound yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new Error(`Preview server did not start within ${timeoutMs}ms:\n${logs()}`);
}

const serverEnv = { ...process.env, VITE_AUTH_ENABLED: "false" };
// This smoke explicitly exercises the no-database development mode.
delete serverEnv.DATABASE_URL;
let serverOutput = "";
const server = spawn(
  process.execPath,
  [
    join(root, "scripts", "with-app-env.mjs"),
    process.execPath,
    join(root, "node_modules", "vite", "bin", "vite.js"),
    "dev",
    "--host",
    "127.0.0.1",
    "--port",
    String(PORT),
    "--strictPort",
    "--bypass-lock",
  ],
  {
    cwd: root,
    stdio: ["ignore", "pipe", "pipe"],
    env: serverEnv,
    detached: process.platform !== "win32",
  },
);
const appendServerOutput = (chunk) => {
  serverOutput = `${serverOutput}${chunk}`.slice(-20_000);
};
server.stdout.on("data", appendServerOutput);
server.stderr.on("data", appendServerOutput);
const logs = () => serverOutput;

async function launchBrowser() {
  if (process.env.CHROME_PATH && existsSync(process.env.CHROME_PATH)) {
    return chromium.launch({
      headless: true,
      executablePath: process.env.CHROME_PATH,
      args: ["--no-sandbox", "--disable-dev-shm-usage"],
    });
  }
  try {
    return await chromium.launch({ headless: true });
  } catch (error) {
    const systemChrome = process.env.CHROME_PATH || "/usr/bin/google-chrome";
    if (existsSync(systemChrome)) {
      return chromium.launch({ headless: true, executablePath: systemChrome });
    }
    throw error;
  }
}

let browser;
try {
  await waitForServer(BASE_URL, server, logs);

  // Direct probes must not initialize Better Auth against the intentionally
  // absent auth schema when sign-in is disabled.
  const session = await fetch(`${BASE_URL}/api/auth/get-session`);
  assert.equal(session.status, 200);
  assert.equal(session.headers.get("cache-control"), "no-store");
  assert.equal(await session.text(), "null");
  const headSession = await fetch(`${BASE_URL}/api/auth/get-session`, { method: "HEAD" });
  assert.equal(headSession.status, 200);
  assert.equal(await headSession.text(), "");
  const disabledSignIn = await fetch(`${BASE_URL}/api/auth/sign-in/social`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  });
  assert.equal(disabledSignIn.status, 404);

  browser = await launchBrowser();
  const page = await browser.newPage();
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("response", (response) => {
    if (response.status() >= 400) {
      console.error(`HTTP ${response.status()} on ${response.url()}`);
    }
  });

  await page.goto(BASE_URL, { waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: /^Track/ }).click();
  await page.getByRole("heading", { name: "Track" }).waitFor({ timeout: 5_000 });
  await page.getByRole("button", { name: "Analyze AI" }).click();
  await page.getByText(/Pipeline Health:/i).waitFor({ timeout: 15_000 });

  // Everything about an application must survive losing this browser's storage,
  // which proves it came back from the account rather than from the device.
  const freshVisit = async () => {
    await page.evaluate(() => localStorage.clear());
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: /^Track/ }).click();
  };
  const synced = (stage) =>
    page.waitForFunction(() => {
      const raw = localStorage.getItem("dawam.v1.u.dev-user");
      const state = raw && JSON.parse(raw);
      return (
        state &&
        state.deletedIds.length === 0 &&
        state.profileUpdatedAt === state.profileSyncedAt &&
        state.applications.every((app) => app.updatedAt === app.syncedAt)
      );
    }, null, { timeout: 15_000 }).catch((error) => {
      throw new Error(`${stage} did not reach the account: ${error.message}`);
    });

  await page.getByRole("button", { name: "Account" }).click();
  await page.getByLabel("Name", { exact: true }).fill("Test Candidate");
  await page.getByRole("button", { name: "Save signature" }).click();
  await page.getByRole("button", { name: "Overview" }).click();
  await page.getByRole("button", { name: "Prepare on Indeed" }).click();
  await page.getByLabel("Status").selectOption("interview");
  await page.getByLabel("Notes").fill("Interview on Sunday");
  await page.getByLabel("Recruiter email").fill("recruiter@example.com");
  // A later checklist step must not move an interview back to "Applied".
  await page.getByRole("button", { name: "Sent by me" }).click();
  await synced("the application");

  await freshVisit();
  const row = page.getByRole("button", { name: /Key Account Manager/ });
  await row.waitFor({ timeout: 15_000 });
  assert.match(await row.innerText(), /interview/i);
  await row.click();
  assert.equal(await page.getByLabel("Notes").inputValue(), "Interview on Sunday");
  assert.equal(await page.getByLabel("Recruiter email").inputValue(), "recruiter@example.com");
  await page.getByText("Test Candidate", { exact: true }).waitFor({ timeout: 5_000 });

  await page.getByRole("button", { name: "Delete application" }).click();
  await page.getByRole("button", { name: "Delete permanently" }).click();
  await synced("the deletion");
  await freshVisit();
  await page.getByText("Nothing tracked yet. Open a role from Overview.").waitFor({ timeout: 5_000 });
  await page.waitForLoadState("networkidle");
  assert.equal(await row.count(), 0, "a deleted application must not come back");

  await page.getByLabel("Language").selectOption("ar");
  await page.getByRole("heading", { name: "المتابعة" }).waitFor({ timeout: 5_000 });
  assert.deepEqual(
    await page.evaluate(() => [document.documentElement.lang, document.documentElement.dir]),
    ["ar", "rtl"],
  );
  await page.setViewportSize({ width: 360, height: 740 });
  for (const tab of ["الرئيسية", "المتابعة", "الحساب"]) {
    await page.getByRole("button", { name: tab }).click();
    if (process.env.E2E_SCREENSHOTS) {
      await page.screenshot({ path: join(process.env.E2E_SCREENSHOTS, `${tab}.png`), fullPage: true });
    }
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      `${tab} must not scroll sideways on a small phone`,
    );
  }
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.getByRole("button", { name: "المتابعة" }).waitFor({ timeout: 15_000 });

  assert.deepEqual(pageErrors, []);
  console.log("E2E smoke passed: analysis, cloud sync, deletion, and Arabic layout (auth off).");
} catch (error) {
  throw new Error(`${error.message}\nVite logs:\n${logs()}`);
} finally {
  if (browser) await browser.close();
  await stopProcessGroup(server);
}
