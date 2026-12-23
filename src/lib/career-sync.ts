import {
  isCurrentWorkspace,
  useJobStore,
  type JobApplication,
  type Profile,
} from "./job-store.ts";

type Saved = { updated_at?: string };

export type SyncTransport = {
  saveApplication: (application: JobApplication, city: string) => Promise<Saved>;
  deleteApplication: (id: string) => Promise<unknown>;
  saveProfile: (profile: Profile) => Promise<Saved>;
};

export function hasUnsyncedChanges(state = useJobStore.getState()): boolean {
  return (
    state.deletedIds.length > 0 ||
    state.profileUpdatedAt !== state.profileSyncedAt ||
    state.applications.some((app) => app.updatedAt !== app.syncedAt)
  );
}

/** Send every unsaved change once. One failure does not stop the others. */
async function pass(userId: string, transport: SyncTransport): Promise<boolean> {
  let ok = true;
  const attempt = async (work: () => Promise<void>) => {
    if (!isCurrentWorkspace(userId)) return;
    try {
      await work();
    } catch {
      ok = false;
    }
  };
  const start = useJobStore.getState();

  for (const id of start.deletedIds) {
    await attempt(async () => {
      await transport.deleteApplication(id);
      if (isCurrentWorkspace(userId)) useJobStore.getState().markDeletionSynced(id);
    });
  }
  await attempt(async () => {
    const { profile, profileUpdatedAt, profileSyncedAt } = useJobStore.getState();
    if (profileUpdatedAt === profileSyncedAt) return;
    const saved = await transport.saveProfile(profile);
    if (isCurrentWorkspace(userId)) {
      useJobStore.getState().markProfileSynced(profileUpdatedAt, saved.updated_at);
    }
  });
  for (const { id } of start.applications) {
    await attempt(async () => {
      // Read at send time: it may have been edited or deleted since the pass began.
      const state = useJobStore.getState();
      const app = state.applications.find((item) => item.id === id);
      if (!app || app.updatedAt === app.syncedAt) return;
      const saved = await transport.saveApplication(app, state.profile.city);
      if (isCurrentWorkspace(userId)) {
        useJobStore.getState().markApplicationSynced(id, app.updatedAt, saved.updated_at);
      }
    });
  }
  return ok;
}

const running = new Map<string, { promise: Promise<boolean>; again: boolean }>();

/**
 * Upload this workspace's unsaved changes. Calls are serialised per account, so
 * an older save can never land after a newer one or after a deletion.
 * Resolves false when something could not be saved.
 */
export function flushWorkspace(userId: string, transport: SyncTransport): Promise<boolean> {
  const active = running.get(userId);
  if (active) {
    active.again = true;
    return active.promise;
  }
  const entry = { promise: Promise.resolve(true), again: false };
  running.set(userId, entry);
  entry.promise = (async () => {
    try {
      let ok: boolean;
      do {
        entry.again = false;
        ok = await pass(userId, transport);
      } while (entry.again && isCurrentWorkspace(userId));
      return ok;
    } finally {
      running.delete(userId);
    }
  })();
  return entry.promise;
}

export type SavedWorkspace = {
  applications: Parameters<ReturnType<typeof useJobStore.getState>["mergeRemoteApplications"]>[0];
  deletedIds: string[];
  profile: Parameters<ReturnType<typeof useJobStore.getState>["mergeRemoteProfile"]>[0];
};

const UPLOAD_DELAY = 600;
const FIRST_RETRY = 15_000;
const LONGEST_RETRY = 5 * 60_000;

/** The account whose saved copy has been merged; uploads wait for this. */
let loadedUserId: string | null = null;

/** Upload pending changes now, e.g. before saving a record that refers to one. */
export function uploadNow(userId: string | null, transport: SyncTransport): Promise<boolean> {
  if (!userId || loadedUserId !== userId || !isCurrentWorkspace(userId)) return Promise.resolve(false);
  return flushWorkspace(userId, transport);
}

/**
 * Merge the account's saved workspace, then keep every later change uploaded.
 * A failed load or upload is retried with increasing delays, and reported once
 * per outage rather than on every attempt.
 */
export function keepWorkspaceSynced(
  userId: string,
  load: () => Promise<SavedWorkspace>,
  transport: SyncTransport,
  onFailure: () => void,
): { retryNow: () => void; stop: () => void } {
  let stopped = false;
  let running = false;
  let failures = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const live = () => !stopped && isCurrentWorkspace(userId);

  const run = async () => {
    if (!live() || running) return;
    running = true;
    let ok = true;
    try {
      if (loadedUserId !== userId) {
        const saved = await load();
        if (!live()) return;
        const store = useJobStore.getState();
        store.mergeRemoteApplications(saved.applications, userId, saved.deletedIds);
        store.mergeRemoteProfile(saved.profile, userId);
        loadedUserId = userId;
      }
      if (hasUnsyncedChanges()) ok = await uploadNow(userId, transport);
    } catch {
      ok = false;
    } finally {
      running = false;
    }
    if (!live()) return;
    if (ok) {
      failures = 0;
      if (hasUnsyncedChanges()) schedule(UPLOAD_DELAY);
      return;
    }
    if (failures === 0) onFailure();
    schedule(Math.min(FIRST_RETRY * 2 ** failures, LONGEST_RETRY));
    failures += 1;
  };
  const schedule = (delay: number) => {
    clearTimeout(timer);
    timer = setTimeout(() => void run(), delay);
  };

  loadedUserId = null;
  void run();
  const unsubscribe = useJobStore.subscribe((state, previous) => {
    if (
      (state.applications !== previous.applications ||
        state.deletedIds !== previous.deletedIds ||
        state.profileUpdatedAt !== previous.profileUpdatedAt) &&
      live() &&
      !running &&
      loadedUserId === userId &&
      hasUnsyncedChanges(state)
    ) {
      schedule(UPLOAD_DELAY);
    }
  });
  return {
    retryNow: () => schedule(0),
    stop: () => {
      stopped = true;
      clearTimeout(timer);
      unsubscribe();
    },
  };
}
