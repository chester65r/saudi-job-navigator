import { create } from "zustand";
import type { AppStatus, LetterLang } from "@/lib/catalog";
import type { LiveJob } from "@/lib/live-jobs";
import { isAllowedJobBoardUrl, safeExternalUrl } from "./url-utils.ts";

function clean(value: unknown, max: number): string {
  return String(value ?? "").trim().slice(0, max);
}

export type ApplySteps = {
  read: boolean;
  cv: boolean;
  letter: boolean;
  sent: boolean;
  follow: boolean;
};

export type JobApplication = {
  id: string;
  role: string;
  source: string;
  company: string;
  url: string;
  email: string;
  phone: string;
  status: AppStatus;
  notes: string;
  posted: string;
  steps: ApplySteps;
  createdAt: number;
  updatedAt: number;
  /** `updatedAt` of the copy last confirmed by the account; 0 when never saved. */
  syncedAt: number;
};

export type Profile = {
  name: string;
  phone: string;
  email: string;
  linkedin: string;
  city: string;
  cvSummary: string;
  dailyGoalTarget: number;
  recommendationLang: LetterLang;
  customRoles: string[];
};

export type PortalId = "indeed" | "linkedin" | "bayt";

export type PortalAccount = {
  displayName: string;
  profileUrl: string;
  email: string;
};

export const emptySteps = (): ApplySteps => ({
  read: false,
  cv: false,
  letter: false,
  sent: false,
  follow: false,
});

export const emptyPortals = (): Record<PortalId, PortalAccount> => ({
  indeed: { displayName: "", profileUrl: "", email: "" },
  linkedin: { displayName: "", profileUrl: "", email: "" },
  bayt: { displayName: "", profileUrl: "", email: "" },
});

export type LearnedAnswer = { question: string; answer: string };

export type ThemeMode = "dark" | "light";

type Persisted = {
  profile: Profile;
  applications: JobApplication[];
  selectedRoles: string[];
  selectedSourceIds: string[];
  cityId: string;
  searchRole: string;
  theme: ThemeMode;
  portals: Record<PortalId, PortalAccount>;
  liveJobs: LiveJob[];
  liveJobsAt: number;
  learned: LearnedAnswer[];
  /** Deleted here, not yet confirmed by the account. */
  deletedIds: string[];
  profileUpdatedAt: number;
  profileSyncedAt: number;
};

const KEY_PREFIX = "dawam.v1";
const LEGACY_KEYS = [KEY_PREFIX, "wazeefi.v2", "wazeefi.v1"] as const;
const DEV_USER_ID = "dev-user";

/** Local data is namespaced by the verified account, never shared between users. */
export function jobStoreKeyForUser(userId: string): string {
  return `${KEY_PREFIX}.u.${encodeURIComponent(userId)}`;
}

export const defaultProfile: Profile = {
  name: "",
  phone: "",
  email: "",
  linkedin: "",
  city: "Jeddah",
  cvSummary: "",
  dailyGoalTarget: 5,
  recommendationLang: "bilingual",
  customRoles: [],
};

function defaultPersisted(): Persisted {
  return {
    profile: { ...defaultProfile, customRoles: [] },
    applications: [],
    selectedRoles: ["Sales Specialist", "Business Development Executive", "Key Account Manager"],
    selectedSourceIds: ["indeed", "linkedin", "bayt"],
    cityId: "Jeddah",
    searchRole: "Key Account Manager",
    theme: "dark",
    portals: emptyPortals(),
    liveJobs: [],
    liveJobsAt: 0,
    learned: [],
    deletedIds: [],
    profileUpdatedAt: 0,
    profileSyncedAt: 0,
  };
}

function cleanProfile(profile: Partial<Profile>): Profile {
  const linkedin = clean(profile.linkedin, 1000);
  return {
    name: clean(profile.name, 100),
    phone: clean(profile.phone, 60),
    email: clean(profile.email, 200),
    linkedin: linkedin ? safeExternalUrl(linkedin) : "",
    city: clean(profile.city, 100) || defaultProfile.city,
    cvSummary: clean(profile.cvSummary, 3000),
    dailyGoalTarget: Math.min(25, Math.max(1, Math.trunc(Number(profile.dailyGoalTarget)) || 5)),
    recommendationLang:
      profile.recommendationLang === "ar" || profile.recommendationLang === "en"
        ? profile.recommendationLang
        : "bilingual",
    customRoles: Array.isArray(profile.customRoles)
      ? [
          ...new Set(
            profile.customRoles
              .filter((role) => typeof role === "string")
              .map((role) => clean(role, 60))
              .filter(Boolean),
          ),
        ].slice(0, 25)
      : [],
  };
}

/** Later than the previous edit even if this device's clock runs behind. */
function nextStamp(previous: number): number {
  return Math.max(Date.now(), previous + 1);
}

function parseTime(value: unknown): number {
  const time = value instanceof Date
    ? value.getTime()
    : typeof value === "string" || typeof value === "number"
      ? new Date(value).getTime()
      : Number.NaN;
  return Number.isFinite(time) ? time : 0;
}

type Draft = {
  role: string;
  source: string;
  company: string;
  url: string;
  email: string;
  phone: string;
  status: AppStatus;
  notes: string;
  posted?: string;
  steps?: ApplySteps;
};

type State = Persisted & {
  activeUserId: string | null;
  hydrated: boolean;
  hydrate: (userId: string) => void;
  setTheme: (theme: ThemeMode) => void;
  setCity: (cityId: string) => void;
  toggleRole: (role: string) => void;
  addCustomRole: (role: string) => void;
  toggleSource: (id: string) => void;
  setAllPrimary: (ids: string[], on: boolean) => void;
  saveProfile: (profile: Profile) => void;
  savePortal: (id: PortalId, account: PortalAccount) => void;
  setSearchRole: (role: string) => void;
  setLiveJobs: (jobs: LiveJob[]) => void;
  rememberAnswer: (question: string, answer: string) => void;
  addApplication: (draft: Draft) => "added" | "duplicate" | "invalid";
  updateApplication: (id: string, patch: Partial<Omit<JobApplication, "id" | "createdAt" | "updatedAt" | "syncedAt">>) => void;
  removeApplication: (id: string) => void;
  mergeRemoteApplications: (
    remote: Array<{
      id: string;
      user_id?: string | null;
      company: string;
      role: string;
      url: string;
      status: string;
      steps: Record<string, boolean>;
      source?: string;
      email?: string;
      phone?: string;
      notes?: string;
      posted?: string;
      created_at?: string;
      updated_at?: string;
    }>,
    expectedUserId: string,
    deletedIds?: string[],
  ) => void;
  mergeRemoteProfile: (
    remote: { value: string; updated_at: string } | null,
    expectedUserId: string,
  ) => void;
  /** Record a confirmed save, unless the item was edited again meanwhile. */
  markApplicationSynced: (id: string, sentAt: number, savedAt: string | undefined) => void;
  markDeletionSynced: (id: string) => void;
  markProfileSynced: (sentAt: number, savedAt: string | undefined) => void;
};

function snapshot(state: State): Persisted {
  return {
    profile: state.profile,
    applications: state.applications,
    selectedRoles: state.selectedRoles,
    selectedSourceIds: state.selectedSourceIds,
    cityId: state.cityId,
    searchRole: state.searchRole,
    theme: state.theme,
    portals: state.portals,
    liveJobs: state.liveJobs,
    liveJobsAt: state.liveJobsAt,
    learned: state.learned,
    deletedIds: state.deletedIds,
    profileUpdatedAt: state.profileUpdatedAt,
    profileSyncedAt: state.profileSyncedAt,
  };
}

function save(state: State) {
  if (
    !state.hydrated ||
    !state.activeUserId ||
    typeof window === "undefined"
  ) {
    return;
  }
  try {
    localStorage.setItem(
      jobStoreKeyForUser(state.activeUserId),
      JSON.stringify(snapshot(state)),
    );
  } catch {
    // Storage can be unavailable or full; keep the in-memory workflow usable.
  }
}

function normalizeApp(app: JobApplication): JobApplication {
  const rawUrl = clean(app.url, 1000);
  const status = ["opened", "applied", "contacted", "interview", "offer", "rejected"].includes(
    app.status,
  )
    ? app.status
    : "opened";
  const steps = emptySteps();
  for (const key of Object.keys(steps) as (keyof ApplySteps)[]) {
    steps[key] = app.steps?.[key] === true;
  }
  return {
    id: clean(app.id, 128) || crypto.randomUUID(),
    role: clean(app.role, 120),
    source: clean(app.source, 80) || "Manual",
    company: clean(app.company, 120),
    url: rawUrl ? safeExternalUrl(rawUrl) : "",
    email: clean(app.email, 200),
    phone: clean(app.phone, 60),
    status,
    notes: clean(app.notes, 1000),
    posted: clean(app.posted, 80),
    steps,
    createdAt: Number.isFinite(app.createdAt) ? Number(app.createdAt) : Date.now(),
    updatedAt: Number.isFinite(app.updatedAt) ? Number(app.updatedAt) : Date.now(),
    syncedAt: Number.isFinite(app.syncedAt) ? Number(app.syncedAt) : 0,
  };
}

function readKey(key: string): Partial<Persisted> | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<Persisted>;
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

export const useJobStore = create<State>((set, get) => ({
  ...defaultPersisted(),
  activeUserId: null,
  hydrated: false,
  hydrate: (userId) => {
    const cleanUserId = userId.trim();
    const base = defaultPersisted();
    if (!cleanUserId) {
      set({ ...base, activeUserId: null, hydrated: false });
      return;
    }

    let stored =
      typeof window === "undefined"
        ? null
        : readKey(jobStoreKeyForUser(cleanUserId));
    // Unscoped legacy data cannot be attributed safely to a real account.
    if (!stored && cleanUserId === DEV_USER_ID && typeof window !== "undefined") {
      for (const key of LEGACY_KEYS) {
        stored = readKey(key);
        if (stored) break;
      }
    }
    if (!stored) {
      set({ ...base, activeUserId: cleanUserId, hydrated: true });
      return;
    }

    const rawProfile =
      stored.profile && typeof stored.profile === "object"
        ? stored.profile
        : ({} as Profile);
    const storedProfile: Profile = {
      name: String(rawProfile.name ?? "").slice(0, 100),
      phone: String(rawProfile.phone ?? "").slice(0, 60),
      email: String(rawProfile.email ?? "").slice(0, 200),
      linkedin: String(rawProfile.linkedin ?? "").slice(0, 300),
      city: String(rawProfile.city ?? base.profile.city).slice(0, 100),
      cvSummary: String(rawProfile.cvSummary ?? "").slice(0, 3000),
      dailyGoalTarget: Math.min(
        25,
        Math.max(
          1,
          Math.trunc(Number(rawProfile.dailyGoalTarget)) || base.profile.dailyGoalTarget,
        ),
      ),
      recommendationLang: ["bilingual", "ar", "en"].includes(
        rawProfile.recommendationLang,
      )
        ? rawProfile.recommendationLang
        : base.profile.recommendationLang,
      customRoles: Array.isArray(rawProfile.customRoles)
        ? [...new Set(rawProfile.customRoles.filter((role) => typeof role === "string"))]
            .map((role) => role.trim().slice(0, 60))
            .filter(Boolean)
            .slice(0, 25)
        : [],
    };

    const portals = {
      ...emptyPortals(),
      ...(stored.portals && typeof stored.portals === "object"
        ? stored.portals
        : {}),
    };
    (["indeed", "linkedin", "bayt"] as PortalId[]).forEach((id) => {
      const item = portals[id];
      portals[id] = {
        displayName: String(item?.displayName ?? "").slice(0, 100),
        profileUrl: String(item?.profileUrl ?? "").slice(0, 500),
        email: String(item?.email ?? "").slice(0, 200),
      };
    });
    if (!portals.linkedin.profileUrl && storedProfile.linkedin) {
      portals.linkedin.profileUrl = storedProfile.linkedin;
    }

    const selectedRoles = Array.isArray(stored.selectedRoles)
      ? stored.selectedRoles.filter((role) => typeof role === "string")
      : [];
    const selectedSourceIds = Array.isArray(stored.selectedSourceIds)
      ? stored.selectedSourceIds.filter((id) => typeof id === "string")
      : [];
    set({
      ...base,
      profile: storedProfile,
      applications: Array.isArray(stored.applications)
        ? stored.applications
            .filter((app) => app && typeof app === "object")
            .map(normalizeApp)
        : [],
      selectedRoles: selectedRoles.length ? selectedRoles : base.selectedRoles,
      selectedSourceIds: selectedSourceIds.length
        ? selectedSourceIds
        : base.selectedSourceIds,
      cityId: String(stored.cityId || base.cityId),
      searchRole: String(stored.searchRole || base.searchRole),
      theme: stored.theme === "light" ? "light" : "dark",
      portals,
      liveJobs: Array.isArray(stored.liveJobs)
        ? stored.liveJobs.filter(
            (job) =>
              job &&
              typeof job === "object" &&
              typeof job.title === "string" &&
              typeof job.url === "string" &&
              isAllowedJobBoardUrl(job.url),
          )
        : [],
      liveJobsAt:
        typeof stored.liveJobsAt === "number" && Number.isFinite(stored.liveJobsAt)
          ? stored.liveJobsAt
          : 0,
      learned: Array.isArray(stored.learned)
        ? stored.learned
            .filter((item) => item && item.question && item.answer)
            .slice(0, 30)
            .map((item) => ({
              question: String(item.question).slice(0, 180),
              answer: String(item.answer).slice(0, 500),
            }))
        : [],
      deletedIds: Array.isArray(stored.deletedIds)
        ? stored.deletedIds.filter((id) => typeof id === "string" && id)
        : [],
      profileUpdatedAt: Number(stored.profileUpdatedAt) || 0,
      profileSyncedAt: Number(stored.profileSyncedAt) || 0,
      activeUserId: cleanUserId,
      hydrated: true,
    });
  },
  setTheme: (theme) => {
    set({ theme });
    save(get());
  },
  setCity: (cityId) => {
    set({ cityId });
    save(get());
  },
  toggleRole: (role) => {
    set((state) => ({
      selectedRoles: state.selectedRoles.includes(role)
        ? state.selectedRoles.filter((item) => item !== role)
        : [...state.selectedRoles, role],
    }));
    save(get());
  },
  addCustomRole: (role) => {
    const clean = role.trim();
    if (!clean) return;
    set((state) => ({
      profile: {
        ...state.profile,
        customRoles: state.profile.customRoles.includes(clean)
          ? state.profile.customRoles
          : [...state.profile.customRoles, clean],
      },
      profileUpdatedAt: nextStamp(state.profileUpdatedAt),
      selectedRoles: state.selectedRoles.includes(clean)
        ? state.selectedRoles
        : [...state.selectedRoles, clean],
    }));
    save(get());
  },
  toggleSource: (id) => {
    set((state) => ({
      selectedSourceIds: state.selectedSourceIds.includes(id)
        ? state.selectedSourceIds.filter((item) => item !== id)
        : [...state.selectedSourceIds, id],
    }));
    save(get());
  },
  setAllPrimary: (ids, on) => {
    set((state) => {
      const extras = state.selectedSourceIds.filter((id) => !ids.includes(id));
      return { selectedSourceIds: on ? [...ids, ...extras] : extras };
    });
    save(get());
  },
  savePortal: (id, account) => {
    const cleaned: PortalAccount = {
      displayName: clean(account.displayName, 100),
      profileUrl: account.profileUrl.trim()
        ? safeExternalUrl(account.profileUrl)
        : "",
      email: clean(account.email, 200),
    };
    set((state) => ({ portals: { ...state.portals, [id]: cleaned } }));
    save(get());
  },
  setSearchRole: (role) => {
    set({ searchRole: clean(role, 80) });
    save(get());
  },
  setLiveJobs: (jobs) => {
    const verified = Array.isArray(jobs)
      ? jobs.filter((job) => job && isAllowedJobBoardUrl(job.url)).slice(0, 50)
      : [];
    set({ liveJobs: verified, liveJobsAt: Date.now() });
    save(get());
  },
  rememberAnswer: (question, answer) => {
    const q = question.trim().slice(0, 180);
    const a = answer.trim().slice(0, 500);
    if (!q || !a) return;
    set((state) => ({
      learned: [{ question: q, answer: a }, ...state.learned.filter((item) => item.question !== q)].slice(0, 30),
    }));
    save(get());
  },
  saveProfile: (profile) => {
    set((state) => ({
      profile: cleanProfile(profile),
      profileUpdatedAt: nextStamp(state.profileUpdatedAt),
    }));
    save(get());
  },
  addApplication: (draft) => {
    const role = clean(draft.role, 120);
    const rawUrl = clean(draft.url, 1000);
    const url = rawUrl ? safeExternalUrl(rawUrl) : "";
    if (!role || (rawUrl && !url)) return "invalid";
    if (url && get().applications.some((app) => app.url === url)) return "duplicate";
    const now = Date.now();
    const application: JobApplication = {
      id: crypto.randomUUID(),
      role,
      source: clean(draft.source, 80) || "Manual",
      company: clean(draft.company, 120),
      url,
      email: clean(draft.email, 200),
      phone: clean(draft.phone, 60),
      status: draft.status,
      notes: clean(draft.notes, 1000),
      posted: clean(draft.posted, 80),
      steps: { ...emptySteps(), ...draft.steps },
      createdAt: now,
      updatedAt: now,
      syncedAt: 0,
    };
    set((state) => ({ applications: [application, ...state.applications] }));
    save(get());
    return "added";
  },
  updateApplication: (id, patch) => {
    const cleaned = { ...patch };
    if (patch.url !== undefined) {
      const rawUrl = clean(patch.url, 1000);
      cleaned.url = rawUrl ? safeExternalUrl(rawUrl) : "";
    }
    for (const [key, max] of [
      ["role", 120],
      ["source", 80],
      ["company", 120],
      ["email", 200],
      ["phone", 60],
      ["notes", 1000],
      ["posted", 80],
    ] as const) {
      if (patch[key] !== undefined) cleaned[key] = clean(patch[key], max);
    }
    set((state) => ({
      applications: state.applications.map((app) =>
        app.id === id ? { ...app, ...cleaned, updatedAt: nextStamp(app.updatedAt) } : app,
      ),
    }));
    save(get());
  },
  removeApplication: (id) => {
    set((state) => ({
      applications: state.applications.filter((app) => app.id !== id),
      deletedIds: [...state.deletedIds.filter((item) => item !== id), id],
    }));
    save(get());
  },
  markApplicationSynced: (id, sentAt, savedAt) => {
    const saved = parseTime(savedAt) || sentAt;
    set((state) => ({
      applications: state.applications.map((app) =>
        app.id === id && app.updatedAt === sentAt
          ? { ...app, updatedAt: saved, syncedAt: saved }
          : app,
      ),
    }));
    save(get());
  },
  markDeletionSynced: (id) => {
    set((state) => ({ deletedIds: state.deletedIds.filter((item) => item !== id) }));
    save(get());
  },
  markProfileSynced: (sentAt, savedAt) => {
    if (get().profileUpdatedAt !== sentAt) return;
    const saved = parseTime(savedAt) || sentAt;
    set({ profileUpdatedAt: saved, profileSyncedAt: saved });
    save(get());
  },
  mergeRemoteProfile: (remote, expectedUserId) => {
    if (!isCurrentWorkspace(expectedUserId)) return;
    if (!remote) {
      // A profile saved before cloud sync existed has no timestamp; queue it.
      const { profile, profileUpdatedAt } = get();
      const filled = [profile.name, profile.phone, profile.email, profile.linkedin, profile.cvSummary]
        .some(Boolean);
      if (filled && !profileUpdatedAt) {
        set({ profileUpdatedAt: Date.now() });
        save(get());
      }
      return;
    }
    const updated = parseTime(remote.updated_at);
    if (updated <= get().profileUpdatedAt) return;
    let value: unknown;
    try {
      value = JSON.parse(remote.value);
    } catch {
      return;
    }
    if (!value || typeof value !== "object" || Array.isArray(value)) return;
    set({
      profile: cleanProfile(value as Partial<Profile>),
      profileUpdatedAt: updated,
      profileSyncedAt: updated,
    });
    save(get());
  },
  mergeRemoteApplications: (remote, expectedUserId, deletedIds = []) => {
    if (
      !Array.isArray(remote) ||
      (remote.length === 0 && deletedIds.length === 0) ||
      !isCurrentWorkspace(expectedUserId)
    ) {
      return;
    }
    set((state) => {
      // The request may have started under another account. Check again at the
      // commit boundary, not only when its promise was created.
      if (!state.hydrated || state.activeUserId !== expectedUserId) return {};
      const erased = new Set(deletedIds);
      const pendingDeletion = new Set(state.deletedIds);
      const remoteIds = new Set(remote.map((item) => item?.id));
      const next = state.applications.filter((app) => !erased.has(app.id));
      for (const item of remote) {
        if (
          !item ||
          typeof item !== "object" ||
          !clean(item.id, 128) ||
          pendingDeletion.has(item.id) ||
          (item.user_id != null && item.user_id !== expectedUserId)
        ) {
          continue;
        }
        const remoteUpdated = parseTime(item.updated_at);
        const remoteCreated = parseTime(item.created_at) || remoteUpdated || Date.now();
        const normalized = normalizeApp({
          id: item.id,
          role: item.role,
          source: item.source || "Synced",
          company: item.company,
          url: item.url,
          email: item.email ?? "",
          phone: item.phone ?? "",
          status: item.status as AppStatus,
          notes: item.notes ?? "",
          posted: item.posted ?? "",
          steps: item.steps as ApplySteps,
          createdAt: remoteCreated,
          updatedAt: remoteUpdated || remoteCreated,
          syncedAt: remoteUpdated || remoteCreated,
        });
        // Empty URLs are valid manual entries; a non-empty unsafe URL is not.
        if (!normalized.role || (item.url && !normalized.url)) continue;
        let idx = next.findIndex((app) => app.id === normalized.id);
        if (idx === -1 && normalized.url) {
          // The same listing was opened on two devices before either synced.
          // Keep one entry under the account's id.
          idx = next.findIndex(
            (app) => app.url === normalized.url && !app.syncedAt && !remoteIds.has(app.id),
          );
          if (idx !== -1) next[idx] = { ...next[idx], id: normalized.id };
        }
        if (idx === -1) {
          next.push(normalized);
        } else if (remoteUpdated > next[idx].updatedAt) {
          next[idx] = {
            ...normalized,
            createdAt: next[idx].createdAt,
            // Rows saved before the account kept these fields have no source.
            // Keep this device's values and leave the entry queued for upload.
            ...(item.source
              ? {}
              : {
                  source: next[idx].source,
                  email: next[idx].email,
                  phone: next[idx].phone,
                  notes: next[idx].notes,
                  posted: next[idx].posted,
                  syncedAt: 0,
                }),
          };
        } else if (remoteUpdated === next[idx].updatedAt) {
          next[idx] = { ...next[idx], syncedAt: remoteUpdated };
        }
      }
      next.sort((a, b) => b.updatedAt - a.updatedAt);
      return { applications: next };
    });
    if (isCurrentWorkspace(expectedUserId)) save(get());
  },
}));

/** Capture before an async task; compare again before applying its result. */
export function getCurrentWorkspaceUserId(): string | null {
  const state = useJobStore.getState();
  return state.hydrated ? state.activeUserId : null;
}

export function isCurrentWorkspace(userId: string | null): boolean {
  return userId !== null && getCurrentWorkspaceUserId() === userId;
}
