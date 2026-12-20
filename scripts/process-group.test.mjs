import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { stopProcessGroup } from "./process-group.mjs";

const skip = process.platform === "win32" ? "POSIX process-group behavior" : false;

function processStatus(pid) {
  let state = "unknown";
  if (process.platform === "linux") {
    try {
      const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
      state = stat.slice(stat.lastIndexOf(")") + 2).split(" ", 1)[0];
    } catch (error) {
      if (error?.code === "ENOENT") return { live: false, state: "gone" };
    }
  }
  // A container's PID 1 may not reap an orphaned zombie immediately. It no
  // longer executes or holds a port, so it is not a surviving server process.
  if (state === "Z") return { live: false, state };
  try {
    process.kill(pid, 0);
    return { live: true, state };
  } catch (error) {
    if (error?.code !== "ESRCH") throw error;
    return { live: false, state: "gone" };
  }
}

test(
  "cleanup does not SIGKILL a group that exited during the grace period",
  { skip },
  async (t) => {
    const signals = [];
    let probes = 0;
    t.mock.method(process, "kill", (pid, signal) => {
      assert.equal(pid, -424242);
      signals.push(signal);
      if (signal === 0 && ++probes === 2) {
        const error = new Error("group exited");
        error.code = "ESRCH";
        throw error;
      }
      return true;
    });

    await stopProcessGroup({ pid: 424242, kill() {} }, { graceMs: 100, pollMs: 1 });
    assert.deepEqual(signals, ["SIGTERM", 0, 0]);
  },
);

test("cleanup escalates a surviving process group after the grace period", { skip }, async (t) => {
  const signals = [];
  t.mock.method(process, "kill", (pid, signal) => {
    assert.equal(pid, -424242);
    signals.push(signal);
    return true;
  });

  await stopProcessGroup({ pid: 424242, kill() {} }, { graceMs: 20, pollMs: 2 });
  assert.equal(signals[0], "SIGTERM");
  assert.equal(signals.at(-1), "SIGKILL");
});

test(
  "cleanup reaches a stubborn grandchild after its wrapper exits",
  { skip, timeout: 10_000 },
  async (t) => {
    const grandchildSource = `
    process.on("SIGTERM", () => {});
    console.log("grandchild-ready");
    setInterval(() => {}, 1000);
  `;
    const wrapperSource = `
    const { spawn } = require("node:child_process");
    const child = spawn(process.execPath, ["-e", ${JSON.stringify(grandchildSource)}], {
      stdio: ["ignore", "inherit", "inherit"],
    });
    console.log("grandchild-pid:" + child.pid);
    setInterval(() => {}, 1000);
  `;
    const wrapper = spawn(process.execPath, ["-e", wrapperSource], {
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    wrapper.stdout.on("data", (chunk) => {
      output += chunk;
    });
    wrapper.stderr.on("data", (chunk) => {
      output += chunk;
    });
    let wrapperExit;
    const exited = new Promise((resolve) => {
      wrapperExit = resolve;
    });
    wrapper.once("exit", (code, signal) => wrapperExit({ code, signal }));
    let groupMayRemain = true;
    t.after(async () => {
      if (!groupMayRemain) return;
      await stopProcessGroup(wrapper, { graceMs: 50, pollMs: 5 });
    });

    const deadline = Date.now() + 3_000;
    while (
      (!output.includes("grandchild-ready") || !output.includes("grandchild-pid:")) &&
      Date.now() < deadline
    ) {
      if (wrapper.exitCode !== null || wrapper.signalCode !== null) {
        assert.fail(`wrapper exited before readiness: ${output}`);
      }
      await delay(10);
    }
    const pidMatch = output.match(/grandchild-pid:(\d+)/);
    assert.ok(output.includes("grandchild-ready"), output);
    assert.ok(pidMatch, output);
    const grandchildPid = Number(pidMatch[1]);

    await stopProcessGroup(wrapper, { graceMs: 150, pollMs: 10 });
    assert.deepEqual(await exited, { code: null, signal: "SIGTERM" });

    const exitDeadline = Date.now() + 2_000;
    let status = { live: true, state: "unknown" };
    while (status.live && Date.now() < exitDeadline) {
      status = processStatus(grandchildPid);
      if (status.live) await delay(10);
    }
    if (!status.live) groupMayRemain = false;
    assert.equal(
      status.live,
      false,
      `the stubborn grandchild survived group cleanup (last state: ${status.state})`,
    );
  },
);
