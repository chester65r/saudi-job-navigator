#!/usr/bin/env node
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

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

function signalServer(child, signal) {
  if (!child.pid) return;
  try {
    if (process.platform === "win32") {
      child.kill(signal);
    } else {
      process.kill(-child.pid, signal);
    }
  } catch (error) {
    if (error?.code !== "ESRCH") throw error;
  }
}

async function stopServer(child, exited) {
  signalServer(child, "SIGTERM");
  let forceTimer;
  await Promise.race([
    exited,
    new Promise((resolve) => {
      forceTimer = setTimeout(resolve, 3_000);
    }),
  ]);
  clearTimeout(forceTimer);
  // Also reach a grandchild if the wrapper exited without taking Vite down.
  signalServer(child, "SIGKILL");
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
const serverExit = new Promise((resolve) => server.once("exit", resolve));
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

  assert.deepEqual(pageErrors, []);
  console.log("E2E smoke passed: Pipeline AI analysis rendered cleanly (auth off).");
} catch (error) {
  throw new Error(`${error.message}\nVite logs:\n${logs()}`);
} finally {
  if (browser) await browser.close();
  await stopServer(server, serverExit);
}
