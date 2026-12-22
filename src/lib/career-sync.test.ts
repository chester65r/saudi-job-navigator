import assert from "node:assert/strict";
import { afterEach, beforeEach, it, mock } from "node:test";
import {
  flushWorkspace,
  hasUnsyncedChanges,
  keepWorkspaceSynced,
  type SyncTransport,
} from "./career-sync.ts";
import { useJobStore } from "./job-store.ts";

const store = () => useJobStore.getState();
let calls: string[];
let clock: number;

const savedAt = () => ({ updated_at: new Date((clock += 1000)).toISOString() });

function transport(overrides: Partial<SyncTransport> = {}): SyncTransport {
  return {
    saveApplication: async (app) => {
      calls.push(`save ${app.role}: ${app.status}: ${app.notes}`);
      return savedAt();
    },
    deleteApplication: async (id) => calls.push(`delete ${id}`),
    saveProfile: async (profile) => {
      calls.push(`profile ${profile.name}`);
      return savedAt();
    },
    ...overrides,
  };
}

function add(role: string, url = `https://example.com/jobs/${role}`) {
  store().addApplication({
    role,
    source: "Indeed",
    company: "",
    url,
    email: "",
    phone: "",
    status: "opened",
    notes: "",
  });
  return store().applications.find((app) => app.role === role)!.id;
}

const remote = (id: string, updated: number, extra: object = {}) => ({
  id,
  user_id: "alice",
  company: "Remote Co",
  role: "Remote role",
  url: `https://example.com/jobs/${id}`,
  status: "interview",
  steps: {},
  source: "Bayt",
  notes: "Remote note",
  created_at: new Date(updated).toISOString(),
  updated_at: new Date(updated).toISOString(),
  ...extra,
});

beforeEach(() => {
  const values = new Map<string, string>();
  Object.assign(globalThis, {
    window: {},
    localStorage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => void values.set(key, value),
      removeItem: (key: string) => void values.delete(key),
    },
  });
  calls = [];
  clock = Date.now();
  store().hydrate("alice");
});

afterEach(() => {
  store().hydrate("");
  Reflect.deleteProperty(globalThis, "window");
  Reflect.deleteProperty(globalThis, "localStorage");
});

it("uploads new applications, every edit, and the profile, then goes quiet", async () => {
  const id = add("Engineer");
  store().updateApplication(id, { status: "interview", notes: "Call Sunday" });
  store().saveProfile({ ...store().profile, name: "Alice" });
  assert.equal(await flushWorkspace("alice", transport()), true);
  assert.deepEqual(calls, ["profile Alice", "save Engineer: interview: Call Sunday"]);
  assert.equal(hasUnsyncedChanges(), false);

  await flushWorkspace("alice", transport());
  assert.equal(calls.length, 2);

  store().hydrate("alice");
  assert.equal(hasUnsyncedChanges(), false, "a reload must not upload everything again");
});

it("keeps failed changes queued without blocking the others", async () => {
  add("Bad");
  add("Good");
  const failing = transport();
  const save = failing.saveApplication;
  failing.saveApplication = async (app, city) => {
    if (app.role === "Bad") throw new Error("offline");
    return save(app, city);
  };
  assert.equal(await flushWorkspace("alice", failing), false);
  assert.deepEqual(calls, ["save Good: opened: "]);
  assert.equal(hasUnsyncedChanges(), true);
  assert.equal(await flushWorkspace("alice", transport()), true);
  assert.equal(calls.at(-1), "save Bad: opened: ");
});

it("sends an edit made while the previous save was in flight", async () => {
  const id = add("Engineer");
  let edited = false;
  const slow = transport();
  const save = slow.saveApplication;
  slow.saveApplication = async (app, city) => {
    const result = await save(app, city);
    if (!edited) {
      edited = true;
      store().updateApplication(id, { notes: "Newer" });
      void flushWorkspace("alice", slow);
    }
    return result;
  };
  await flushWorkspace("alice", slow);
  assert.deepEqual(calls, ["save Engineer: opened: ", "save Engineer: opened: Newer"]);
  assert.equal(store().applications[0].notes, "Newer");
  assert.equal(hasUnsyncedChanges(), false);
});

it("does not record a save that finishes after the account changed", async () => {
  add("Engineer");
  await flushWorkspace(
    "alice",
    transport({
      saveApplication: async () => {
        store().hydrate("bob");
        return savedAt();
      },
    }),
  );
  assert.deepEqual(store().applications, []);
  store().hydrate("alice");
  assert.equal(hasUnsyncedChanges(), true);
});

it("deletes in the account and never restores the entry", async () => {
  const id = add("Engineer");
  store().removeApplication(id);
  store().mergeRemoteApplications([remote(id, Date.now() + 5000)], "alice");
  assert.deepEqual(store().applications, [], "a pending deletion wins over the saved copy");
  await flushWorkspace("alice", transport());
  assert.deepEqual(calls, [`delete ${id}`]);
  assert.deepEqual(store().deletedIds, []);
});

it("drops entries deleted on another device, even when none remain", () => {
  const id = add("Engineer");
  store().mergeRemoteApplications([], "alice", [id]);
  assert.deepEqual(store().applications, []);
});

it("takes newer account copies and keeps newer local edits", () => {
  const old = Date.now() - 60_000;
  store().mergeRemoteApplications([remote("one", old)], "alice");
  assert.equal(store().applications[0].notes, "Remote note");
  assert.equal(hasUnsyncedChanges(), false);

  store().updateApplication("one", { notes: "Local edit" });
  store().mergeRemoteApplications([remote("one", old + 1)], "alice");
  assert.equal(store().applications[0].notes, "Local edit");
  assert.equal(hasUnsyncedChanges(), true);

  store().mergeRemoteApplications([remote("one", Date.now() + 5000, { notes: "" })], "alice");
  assert.equal(store().applications[0].notes, "", "a note cleared elsewhere is cleared here");
  assert.equal(hasUnsyncedChanges(), false);
});

it("uploads details that older versions kept only on this device", () => {
  const id = add("Engineer");
  store().updateApplication(id, { notes: "Only here" });
  store().mergeRemoteApplications(
    [remote(id, Date.now() + 5000, { source: "", notes: "" })],
    "alice",
  );
  const [app] = store().applications;
  assert.equal(app.status, "interview");
  assert.equal(app.notes, "Only here");
  assert.equal(app.source, "Indeed");
  assert.equal(hasUnsyncedChanges(), true);
});

it("joins the same listing opened on two devices", () => {
  const shared = "https://example.com/jobs/shared";
  add("Engineer", shared);
  store().mergeRemoteApplications([remote("remote-id", Date.now() + 5000, { url: shared })], "alice");
  assert.deepEqual(store().applications.map((app) => app.id), ["remote-id"]);
});

it("merges the profile by age and queues one saved before cloud sync", () => {
  store().mergeRemoteProfile(null, "alice");
  assert.equal(hasUnsyncedChanges(), false, "an empty profile is not uploaded");

  useJobStore.setState({ profile: { ...store().profile, name: "Before sync" } });
  store().mergeRemoteProfile(null, "alice");
  assert.equal(hasUnsyncedChanges(), true);

  const newer = {
    value: JSON.stringify({ name: "Elsewhere", linkedin: "javascript:alert(1)", dailyGoalTarget: 99 }),
    updated_at: new Date(Date.now() + 5000).toISOString(),
  };
  store().mergeRemoteProfile(newer, "bob");
  assert.equal(store().profile.name, "Before sync");
  store().mergeRemoteProfile(newer, "alice");
  assert.equal(store().profile.name, "Elsewhere");
  assert.equal(store().profile.linkedin, "");
  assert.equal(store().profile.dailyGoalTarget, 25);
  store().mergeRemoteProfile({ ...newer, updated_at: "2020-01-01T00:00:00Z", value: "{}" }, "alice");
  assert.equal(store().profile.name, "Elsewhere");
});

const settle = async () => {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
};
const emptyWorkspace = { applications: [], deletedIds: [], profile: null };

it("retries a failed load while online, then uploads local changes", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  let loads = 0;
  let notices = 0;
  add("Engineer");
  const sync = keepWorkspaceSynced(
    "alice",
    async () => {
      loads += 1;
      if (loads < 3) throw new Error("server error");
      return emptyWorkspace;
    },
    transport(),
    () => (notices += 1),
  );
  try {
    await settle();
    assert.deepEqual([loads, notices, calls.length], [1, 1, 0], "nothing uploads before the load");
    mock.timers.tick(15_000);
    await settle();
    assert.equal(loads, 2);
    mock.timers.tick(15_000);
    await settle();
    assert.equal(loads, 2, "the second delay is longer");
    mock.timers.tick(15_000);
    await settle();
    assert.deepEqual([loads, notices], [3, 1], "one outage is reported once");
    assert.deepEqual(calls, ["save Engineer: opened: "]);
  } finally {
    sync.stop();
    mock.timers.reset();
  }
});

it("retries a failed upload without another edit, and stops when told to", async () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  let failing = true;
  const flaky = transport();
  const save = flaky.saveApplication;
  flaky.saveApplication = async (app, city) => {
    if (failing) throw new Error("offline");
    return save(app, city);
  };
  const sync = keepWorkspaceSynced("alice", async () => emptyWorkspace, flaky, () => {});
  try {
    await settle();
    add("Engineer");
    mock.timers.tick(600);
    await settle();
    assert.deepEqual(calls, []);
    failing = false;
    mock.timers.tick(15_000);
    await settle();
    assert.deepEqual(calls, ["save Engineer: opened: "]);

    sync.stop();
    add("Later");
    mock.timers.tick(600_000);
    await settle();
    assert.equal(calls.length, 1);
  } finally {
    sync.stop();
    mock.timers.reset();
  }
});
