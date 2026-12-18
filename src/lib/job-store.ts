import { create } from "zustand";
import type { AppStatus, LetterLang } from "@/lib/catalog";
import type { LiveJob } from "@/lib/live-jobs";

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
  linked: boolean;
};

export const emptySteps = (): ApplySteps => ({
  read: false,
  cv: false,
  letter: false,
  sent: false,
  follow: false,
});

export const emptyPortals = (): Record<PortalId, PortalAccount> => ({
  indeed: { displayName: "", profileUrl: "", email: "", linked: false },
  linkedin: { displayName: "", profileUrl: "", email: "", linked: false },
  bayt: { displayName: "", profileUrl: "", email: "", linked: false },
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
};

const KEY = "dawam.v1";

export const defaultProfile: Profile = {
  name: "Ahmed Hussein",
  phone: "",
  email: "",
  linkedin: "",
  city: "Jeddah",
  cvSummary:
    "Key Account Manager in Jeddah with 7+ years in B2B sales across Saudi Arabia and Egypt. Delivered 110–125% of monthly revenue targets, onboarded 55+ restaurant branches at noon Food, and ranked in the top 5% of stc sales in 2023.",
  dailyGoalTarget: 5,
  recommendationLang: "bilingual",
  customRoles: [],
};

const defaults: Persisted = {
  profile: defaultProfile,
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
};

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
  hydrated: boolean;
  hydrate: () => void;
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
  addApplication: (draft: Draft) => "added" | "duplicate";
  updateApplication: (id: string, patch: Partial<Omit<JobApplication, "id" | "createdAt">>) => void;
  removeApplication: (id: string) => void;
  mergeRemoteApplications: (
    remote: Array<{
      id: string;
      company: string;
      role: string;
      url: string;
      status: string;
      steps: Record<string, boolean>;
      created_at?: string;
      updated_at?: string;
    }>,
  ) => void;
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
  };
}

function save(state: State) {
  if (!state.hydrated || typeof window === "undefined") return;
  localStorage.setItem(KEY, JSON.stringify(snapshot(state)));
}

function normalizeApp(app: JobApplication): JobApplication {
  return {
    ...app,
    posted: app.posted ?? "",
    steps: { ...emptySteps(), ...app.steps },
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
  ...defaults,
  hydrated: false,
  hydrate: () => {
    const stored = typeof window === "undefined" ? null : readKey(KEY) ?? readKey("wazeefi.v2") ?? readKey("wazeefi.v1");
    if (!stored) {
      set({ hydrated: true });
      return;
    }
    const portals = { ...emptyPortals(), ...stored.portals };
    (["indeed", "linkedin", "bayt"] as PortalId[]).forEach((id) => {
      const item = portals[id];
      portals[id] = {
        displayName: item?.displayName ?? "",
        profileUrl: item?.profileUrl ?? "",
        email: item?.email ?? "",
        linked: Boolean(item?.linked),
      };
    });
    if (!portals.linkedin.profileUrl && stored.profile?.linkedin) {
      portals.linkedin.profileUrl = stored.profile.linkedin;
    }
    const storedProfile = { ...defaultProfile, ...stored.profile };
    if (!storedProfile.name.trim()) storedProfile.name = defaultProfile.name;
    if (!storedProfile.city.trim()) storedProfile.city = defaultProfile.city;
    if (!storedProfile.cvSummary.trim()) storedProfile.cvSummary = defaultProfile.cvSummary;
    set({
      profile: storedProfile,
      applications: Array.isArray(stored.applications) ? stored.applications.map(normalizeApp) : [],
      selectedRoles: stored.selectedRoles?.length ? stored.selectedRoles : defaults.selectedRoles,
      selectedSourceIds: stored.selectedSourceIds?.length
        ? stored.selectedSourceIds
        : defaults.selectedSourceIds,
      cityId: stored.cityId || defaults.cityId,
      searchRole: stored.searchRole || defaults.searchRole,
      theme: stored.theme === "light" ? "light" : "dark",
      portals,
      liveJobs: Array.isArray(stored.liveJobs) ? stored.liveJobs : [],
      liveJobsAt: stored.liveJobsAt ?? 0,
      learned: Array.isArray(stored.learned)
        ? stored.learned
            .filter((item) => item && item.question && item.answer)
            .slice(0, 30)
            .map((item) => ({ question: String(item.question).slice(0, 180), answer: String(item.answer).slice(0, 500) }))
        : [],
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
    set((state) => ({ portals: { ...state.portals, [id]: account } }));
    save(get());
  },
  setSearchRole: (role) => {
    set({ searchRole: role });
    save(get());
  },
  setLiveJobs: (jobs) => {
    set({ liveJobs: jobs, liveJobsAt: Date.now() });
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
    set({
      profile: {
        ...profile,
        dailyGoalTarget: Math.min(20, Math.max(1, Number(profile.dailyGoalTarget) || 5)),
      },
    });
    save(get());
  },
  addApplication: (draft) => {
    const url = draft.url.trim();
    if (url && get().applications.some((app) => app.url === url)) return "duplicate";
    const now = Date.now();
    const application: JobApplication = {
      id: crypto.randomUUID(),
      role: draft.role.trim(),
      source: draft.source.trim(),
      company: draft.company.trim(),
      url,
      email: draft.email.trim(),
      phone: draft.phone.trim(),
      status: draft.status,
      notes: draft.notes.trim(),
      posted: (draft.posted ?? "").trim(),
      steps: draft.steps ?? emptySteps(),
      createdAt: now,
      updatedAt: now,
    };
    set((state) => ({ applications: [application, ...state.applications] }));
    save(get());
    return "added";
  },
  updateApplication: (id, patch) => {
    set((state) => ({
      applications: state.applications.map((app) =>
        app.id === id ? { ...app, ...patch, updatedAt: Date.now() } : app,
      ),
    }));
    save(get());
  },
  removeApplication: (id) => {
    set((state) => ({ applications: state.applications.filter((app) => app.id !== id) }));
    save(get());
  },
  mergeRemoteApplications: (remote) => {
    if (!Array.isArray(remote) || remote.length === 0) return;
    set((state) => {
      const next = [...state.applications];
      for (const item of remote) {
        const remoteUpdated = item.updated_at ? Date.parse(item.updated_at) : 0;
        const remoteCreated = item.created_at ? Date.parse(item.created_at) : remoteUpdated || Date.now();
        const idx = next.findIndex((app) => app.id === item.id || (item.url && app.url === item.url));
        const mergedSteps: ApplySteps = { ...emptySteps(), ...(item.steps as Partial<ApplySteps>) };
        const status = (item.status as AppStatus) || "opened";
        if (idx === -1) {
          next.push({
            id: item.id,
            role: item.role,
            source: "Synced",
            company: item.company,
            url: item.url,
            email: "",
            phone: "",
            status,
            notes: "",
            posted: "",
            steps: mergedSteps,
            createdAt: Number.isFinite(remoteCreated) ? remoteCreated : Date.now(),
            updatedAt: Number.isFinite(remoteUpdated) ? remoteUpdated : Date.now(),
          });
        } else if (Number.isFinite(remoteUpdated) && remoteUpdated > next[idx].updatedAt) {
          next[idx] = {
            ...next[idx],
            status,
            steps: mergedSteps,
            updatedAt: remoteUpdated,
          };
        }
      }
      next.sort((a, b) => b.updatedAt - a.updatedAt);
      return { applications: next };
    });
    save(get());
  },
}));
