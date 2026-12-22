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
