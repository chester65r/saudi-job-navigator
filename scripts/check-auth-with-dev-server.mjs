#!/usr/bin/env node
/** Run the auth invariant against a temporary, correctly wrapped dev server. */
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { APP_ENV_ROUTE } from "./app-env-plugin.mjs";
import {
  buildAuthEnabled,
  compareAuthInvariant,
  probeDevAuthEnabled,
} from "./check-auth-invariant.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const port = Number(process.env.AUTH_CHECK_PORT || 8080);
if (!Number.isInteger(port) || port < 1 || port > 65_535) {
  throw new Error(
    `AUTH_CHECK_PORT must be a valid TCP port, received ${process.env.AUTH_CHECK_PORT}`,
  );
}
const origin = `http://127.0.0.1:${port}`;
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
    String(port),
    "--strictPort",
    "--bypass-lock",
  ],
  {
    cwd: root,
    stdio: ["ignore", "pipe", "pipe"],
    detached: process.platform !== "win32",
  },
);
const serverExit = new Promise((resolve) => server.once("exit", resolve));

let serverOutput = "";
const appendServerOutput = (chunk) => {
  serverOutput = `${serverOutput}${chunk}`.slice(-20_000);
};
server.stdout.on("data", appendServerOutput);
server.stderr.on("data", appendServerOutput);
const logs = () => serverOutput;

async function waitForServer(timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  let lastProbe = "no response";
  while (Date.now() < deadline) {
    if (server.exitCode !== null || server.signalCode !== null) {
      throw new Error(`Dev server exited before becoming ready (${lastProbe}):\n${logs()}`);
    }
    try {
      const response = await fetch(new URL(APP_ENV_ROUTE, origin), {
        signal: AbortSignal.timeout(2_000),
      });
      const body = await response.text();
      lastProbe = `HTTP ${response.status}: ${body.slice(0, 500)}`;
      if (response.ok) return;
    } catch (error) {
      const message = error?.message || String(error);
      lastProbe = error?.cause?.message ? `${message}: ${error.cause.message}` : message;
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  throw new Error(
    `Dev server did not start within ${timeoutMs}ms (last probe: ${lastProbe}):\n${logs()}`,
  );
}

function signalServer(signal) {
  if (!server.pid) return;
  try {
    if (process.platform === "win32") {
      server.kill(signal);
    } else {
      process.kill(-server.pid, signal);
    }
  } catch (error) {
    if (error?.code !== "ESRCH") throw error;
  }
}

async function stopServer() {
  signalServer("SIGTERM");
  let forceTimer;
  await Promise.race([
    serverExit,
    new Promise((resolve) => {
      forceTimer = setTimeout(resolve, 3_000);
    }),
  ]);
  clearTimeout(forceTimer);
  // The wrapper can exit before its child. Signal the whole group again so an
  // orphaned Vite cannot retain the port after this script exits.
  signalServer("SIGKILL");
}

try {
  await waitForServer();
  const result = compareAuthInvariant({
    devAuthEnabled: await probeDevAuthEnabled(origin),
    buildAuthEnabled: buildAuthEnabled(root),
  });
  if (result.status === "ok") {
    console.log(result.message);
  } else {
    console.error(result.message);
    process.exitCode = result.status === "diverged" ? 1 : 2;
  }
} catch (error) {
  console.error(`[auth-invariant] ${error?.message || error}`);
  process.exitCode = 2;
} finally {
  await stopServer();
}
