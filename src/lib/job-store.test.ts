import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
  defaultProfile,
  getCurrentWorkspaceUserId,
  isCurrentWorkspace,
  jobStoreKeyForUser,
  useJobStore,
} from "./job-store.ts";

class MemoryStorage implements Storage {
  private values = new Map<string, string>();

  get length(): number {
    return this.values.size;
  }

  clear(): void {
    this.values.clear();
  }

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  key(index: number): string | null {
    return [...this.values.keys()][index] ?? null;
  }

  removeItem(key: string): void {
    this.values.delete(key);
  }

  setItem(key: string, value: string): void {
    this.values.set(key, String(value));
  }
}

let storage: MemoryStorage;

beforeEach(() => {
  storage = new MemoryStorage();
  Object.assign(globalThis, { window: {}, localStorage: storage });
});

afterEach(() => {
  useJobStore.getState().hydrate("");
  Reflect.deleteProperty(globalThis, "window");
  Reflect.deleteProperty(globalThis, "localStorage");
});

describe("job store account isolation", () => {
  it("starts with an empty candidate profile rather than embedded personal claims", () => {
    useJobStore.getState().hydrate("new-user");
    const { profile } = useJobStore.getState();
    assert.equal(profile.name, "");
    assert.equal(profile.cvSummary, "");
    assert.equal(profile.phone, "");
    assert.equal(profile.email, "");
    assert.equal(defaultProfile.name, "");
    assert.equal(defaultProfile.cvSummary, "");
  });

  it("keeps profiles and applications separate when accounts switch", () => {
    useJobStore.getState().hydrate("alice");
    useJobStore.getState().saveProfile({
      ...useJobStore.getState().profile,
      name: "Alice Example",
      cvSummary: "Alice private CV",
    });
    assert.equal(
      useJobStore.getState().addApplication({
        role: "Engineer",
        source: "Indeed",
        company: "Alice Corp",
        url: "https://sa.indeed.com/jobs/alice",
        email: "",
        phone: "",
        status: "opened",
        notes: "Alice private note",
      }),
      "added",
    );

    useJobStore.getState().hydrate("bob");
    assert.equal(useJobStore.getState().profile.name, "");
    assert.equal(useJobStore.getState().profile.cvSummary, "");
    assert.deepEqual(useJobStore.getState().applications, []);

    useJobStore.getState().saveProfile({
      ...useJobStore.getState().profile,
      name: "Bob Example",
    });
    useJobStore.getState().hydrate("alice");
    assert.equal(useJobStore.getState().profile.name, "Alice Example");
    assert.equal(useJobStore.getState().profile.cvSummary, "Alice private CV");
    assert.equal(useJobStore.getState().applications.length, 1);
    assert.equal(useJobStore.getState().applications[0].company, "Alice Corp");

    assert.ok(storage.getItem(jobStoreKeyForUser("alice"))?.includes("Alice"));
    assert.ok(storage.getItem(jobStoreKeyForUser("bob"))?.includes("Bob"));
    assert.equal(storage.getItem("dawam.v1"), null);
  });

  it("invalidates async completion tokens after an account switch", () => {
    useJobStore.getState().hydrate("alice");
    const completionUserId = getCurrentWorkspaceUserId();
    assert.equal(completionUserId, "alice");
    assert.equal(isCurrentWorkspace(completionUserId), true);

    useJobStore.getState().hydrate("bob");
    assert.equal(isCurrentWorkspace(completionUserId), false);
    assert.equal(isCurrentWorkspace(null), false);

    useJobStore.getState().hydrate("");
    assert.equal(isCurrentWorkspace("bob"), false);
  });

  it("never assigns unscoped legacy data to a real user", () => {
    storage.setItem(
      "dawam.v1",
      JSON.stringify({
        profile: { name: "Legacy User", cvSummary: "Legacy private CV" },
      }),
    );

    useJobStore.getState().hydrate("real-user");
    assert.equal(useJobStore.getState().profile.name, "");
    assert.equal(useJobStore.getState().profile.cvSummary, "");

    useJobStore.getState().hydrate("dev-user");
    assert.equal(useJobStore.getState().profile.name, "Legacy User");
    assert.equal(useJobStore.getState().profile.cvSummary, "Legacy private CV");
  });

  it("normalizes malformed stored fields instead of crashing", () => {
    storage.setItem(
      jobStoreKeyForUser("malformed"),
      JSON.stringify({
        profile: {
          name: 42,
          dailyGoalTarget: 2.9,
          customRoles: ["Valid role", 7],
        },
        applications: [null, { id: "app-1", role: "Role" }],
      }),
    );

    assert.doesNotThrow(() => useJobStore.getState().hydrate("malformed"));
    assert.equal(useJobStore.getState().profile.name, "42");
    assert.equal(useJobStore.getState().profile.dailyGoalTarget, 2);
    assert.deepEqual(useJobStore.getState().profile.customRoles, ["Valid role"]);
    assert.equal(useJobStore.getState().applications.length, 1);
  });

  it("rejects unsafe URLs and filters tampered live jobs", () => {
    useJobStore.getState().hydrate("url-user");
    assert.equal(
      useJobStore.getState().addApplication({
        role: "Engineer",
        source: "Manual",
        company: "",
        url: "javascript:alert(1)",
        email: "",
        phone: "",
        status: "opened",
        notes: "",
      }),
      "invalid",
    );
    assert.deepEqual(useJobStore.getState().applications, []);

    useJobStore.getState().saveProfile({
      ...useJobStore.getState().profile,
      linkedin: "javascript:alert(1)",
    });
    assert.equal(useJobStore.getState().profile.linkedin, "");

    useJobStore.getState().setLiveJobs([
      {
        title: "Unsafe",
        company: "",
        city: "",
        source: "Manual",
        url: "javascript:alert(1)",
        posted: "",
      },
    ]);
    assert.deepEqual(useJobStore.getState().liveJobs, []);
  });

  it("normalizes remote applications and rejects unsafe remote URLs", () => {
    useJobStore.getState().hydrate("remote-user");
    const remote = (id: string, url: string) => ({
      id,
      user_id: "remote-user",
      company: "Remote Corp",
      role: "Engineer",
      city: "Jeddah",
      url,
      status: "saved",
      steps: { read: true },
      created_at: "2026-01-01T00:00:00.000Z",
      updated_at: "2026-01-02T00:00:00.000Z",
    });
    useJobStore.getState().mergeRemoteApplications(
      [
        remote("remote-safe", "https://example.com/jobs/safe"),
        remote("remote-unsafe", "javascript:alert(1)"),
      ],
      "remote-user",
    );
    assert.equal(useJobStore.getState().applications.length, 1);
    assert.equal(useJobStore.getState().applications[0].id, "remote-safe");
    assert.equal(useJobStore.getState().applications[0].status, "opened");
    assert.deepEqual(useJobStore.getState().applications[0].steps, {
      read: true,
      cv: false,
      letter: false,
      sent: false,
      follow: false,
    });
  });

  it("rejects stale remote completions and rows owned by another account", () => {
    useJobStore.getState().hydrate("alice");
    const aliceRow = {
      id: "alice-remote",
      user_id: "alice",
      company: "Alice Corp",
      role: "Engineer",
      url: "https://example.com/jobs/alice",
      status: "applied",
      steps: { read: true },
      created_at: "2026-01-01T00:00:00.000Z",
      updated_at: "2026-01-02T00:00:00.000Z",
    };

    // This is the completion of a request that began before the account switch.
    useJobStore.getState().hydrate("bob");
    useJobStore.getState().mergeRemoteApplications([aliceRow], "alice");
    assert.deepEqual(useJobStore.getState().applications, []);
    assert.equal(storage.getItem(jobStoreKeyForUser("bob")), null);

    useJobStore.getState().hydrate("alice");
    useJobStore.getState().mergeRemoteApplications(
      [aliceRow, { ...aliceRow, id: "bob-remote", user_id: "bob" }],
      "alice",
    );
    assert.deepEqual(
      useJobStore.getState().applications.map((application) => application.id),
      ["alice-remote"],
    );
  });

  it("keeps in-memory actions usable when storage writes fail", () => {
    useJobStore.getState().hydrate("quota-user");
    storage.setItem = () => {
      throw new DOMException("Full", "QuotaExceededError");
    };
    assert.doesNotThrow(() =>
      useJobStore.getState().saveProfile({
        ...useJobStore.getState().profile,
        name: "Still usable",
      }),
    );
    assert.equal(useJobStore.getState().profile.name, "Still usable");
  });
});
