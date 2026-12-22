import { setTimeout as delay } from "node:timers/promises";

export function signalProcessGroup(child, signal) {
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

function processGroupExists(child) {
  if (!child.pid) return false;
  if (process.platform === "win32") {
    return child.exitCode === null && child.signalCode === null;
  }
  try {
    process.kill(-child.pid, 0);
    return true;
  } catch (error) {
    if (error?.code === "ESRCH") return false;
    if (error?.code === "EPERM") return true;
    throw error;
  }
}

async function waitForGroupExit(child, timeoutMs, pollMs) {
  const deadline = Date.now() + timeoutMs;
  while (processGroupExists(child)) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) return false;
    await delay(Math.min(pollMs, remaining));
  }
  return true;
}

export async function stopProcessGroup(child, { graceMs = 3_000, pollMs = 50 } = {}) {
  if (!child.pid) return;
  signalProcessGroup(child, "SIGTERM");
  const exited = await waitForGroupExit(child, graceMs, pollMs);
  // Do not signal a group that already exited: its numeric PGID can be recycled.
  // If a wrapper exited but its child remains, the group still exists and is
  // escalated after the same graceful window.
  if (!exited) signalProcessGroup(child, "SIGKILL");
}
