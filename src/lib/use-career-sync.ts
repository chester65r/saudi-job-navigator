import { useEffect, useRef, useState } from "react";
import {
  deleteCareerApplicationFn,
  loadCareerWorkspaceFn,
  syncCareerApplicationFn,
  syncCareerProfileFn,
} from "@/lib/career-server";
import { flushWorkspace, hasUnsyncedChanges, type SyncTransport } from "@/lib/career-sync";
import { isCurrentWorkspace, useJobStore } from "@/lib/job-store";

const transport: SyncTransport = {
  saveApplication: (app, city) =>
    syncCareerApplicationFn({
      data: {
        id: app.id,
        company: app.company,
        role: app.role,
        city,
        url: app.url,
        status: app.status,
        steps: app.steps,
        source: app.source,
        email: app.email,
        phone: app.phone,
        notes: app.notes,
        posted: app.posted,
      },
    }),
  deleteApplication: (id) => deleteCareerApplicationFn({ data: { id } }),
  saveProfile: (profile) => syncCareerProfileFn({ data: profile }),
};

/** The account whose saved copy has been merged; uploads wait for this. */
let loadedUserId: string | null = null;

/** Upload pending changes now, e.g. before saving a record that refers to one. */
export function syncNow(userId: string | null): Promise<boolean> {
  if (!userId || loadedUserId !== userId || !isCurrentWorkspace(userId)) return Promise.resolve(false);
  return flushWorkspace(userId, transport);
}

/** Merge the account's saved workspace, then keep every later change uploaded. */
export function useCareerSync(userId: string | null, ready: boolean, onFailure: () => void): void {
  const [attempt, setAttempt] = useState(0);
  const failure = useRef(onFailure);
  useEffect(() => {
    failure.current = onFailure;
  });

  useEffect(() => {
    if (!userId || !ready) return;
    let cancelled = false;
    let timer: number | undefined;
    let reported = false;
    const live = () => !cancelled && isCurrentWorkspace(userId);

    const upload = async () => {
      const ok = await syncNow(userId);
      if (!live()) return;
      // Report an outage once, not again on every keystroke.
      if (!ok && !reported) failure.current();
      reported = !ok;
    };
    const schedule = () => {
      if (!live() || loadedUserId !== userId || !hasUnsyncedChanges()) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void upload(), 600);
    };
    const reconnect = () => {
      if (loadedUserId === userId) schedule();
      else setAttempt((count) => count + 1);
    };

    loadedUserId = null;
    void loadCareerWorkspaceFn()
      .then((saved) => {
        if (!live()) return;
        const store = useJobStore.getState();
        store.mergeRemoteApplications(saved.applications, userId, saved.deletedIds);
        store.mergeRemoteProfile(saved.profile, userId);
        loadedUserId = userId;
        schedule();
      })
      .catch(() => {
        if (live()) failure.current();
      });

    const unsubscribe = useJobStore.subscribe((state, previous) => {
      if (
        state.applications !== previous.applications ||
        state.deletedIds !== previous.deletedIds ||
        state.profileUpdatedAt !== previous.profileUpdatedAt
      ) {
        schedule();
      }
    });
    window.addEventListener("online", reconnect);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      unsubscribe();
      window.removeEventListener("online", reconnect);
    };
  }, [userId, ready, attempt]);
}
