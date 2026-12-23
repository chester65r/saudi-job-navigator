import { useEffect, useRef } from "react";
import {
  deleteCareerApplicationFn,
  loadCareerWorkspaceFn,
  syncCareerApplicationFn,
  syncCareerProfileFn,
} from "@/lib/career-server";
import { keepWorkspaceSynced, uploadNow, type SyncTransport } from "@/lib/career-sync";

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

/** Upload pending changes now, e.g. before saving a record that refers to one. */
export const syncNow = (userId: string | null): Promise<boolean> => uploadNow(userId, transport);

/** Merge the account's saved workspace, then keep every later change uploaded. */
export function useCareerSync(userId: string | null, ready: boolean, onFailure: () => void): void {
  const failure = useRef(onFailure);
  useEffect(() => {
    failure.current = onFailure;
  });

  useEffect(() => {
    if (!userId || !ready) return;
    const sync = keepWorkspaceSynced(userId, loadCareerWorkspaceFn, transport, () => failure.current());
    window.addEventListener("online", sync.retryNow);
    return () => {
      sync.stop();
      window.removeEventListener("online", sync.retryNow);
    };
  }, [userId, ready]);
}
