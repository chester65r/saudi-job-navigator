import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  buildSearchLinks,
  cities,
  cityName,
  coverLetter,
  followUpLetter,
  gmailLink,
  linkedInPeopleLink,
  mailtoLink,
  sources,
  statusLabel,
  statuses,
  whatsappLink,
  type AppStatus,
  type LetterLang,
} from "@/lib/catalog";
import { prepareApplication, prepareQueue, type AssistPack, type QueuePack } from "@/lib/assist";
import { UserButton } from "@/lib/auth/gates";
import { useCurrentUser } from "@/lib/auth/use-current-user";
import { holdFollowUp, saveGmailDraft } from "@/lib/connectors";
import {
  evaluateJobWithChimera,
  type ChimeraEvaluationResult,
} from "@/lib/chimera-client";
import {
  analyzeJobServerFn,
  analyzePipelineServerFn,
} from "@/lib/ai-analyzer-server";
import type { JobAnalysis, PipelineAnalysis } from "@/lib/ai-analyzer";
import {
  loadCareerApplicationsFn,
  saveCareerEvaluationFn,
  syncCareerApplicationFn,
} from "@/lib/career-server";
import { fetchLiveJobs, readListing, type LiveJob } from "@/lib/live-jobs";
import { isAllowedJobBoardUrl, safeExternalUrl } from "@/lib/url-utils";
import {
  emptySteps,
  getCurrentWorkspaceUserId,
  isCurrentWorkspace,
  useJobStore,
  type ApplySteps,
  type JobApplication,
  type PortalAccount,
  type PortalId,
  type Profile,
} from "@/lib/job-store";

type Tab = "jobs" | "pipeline" | "account";

const portals: { id: PortalId; name: string; home: string; login: string }[] = [
  { id: "indeed", name: "Indeed", home: "https://sa.indeed.com/", login: "https://secure.indeed.com/account/login" },
  { id: "linkedin", name: "LinkedIn", home: "https://www.linkedin.com/feed/", login: "https://www.linkedin.com/login" },
  { id: "bayt", name: "Bayt", home: "https://www.bayt.com/en/saudi-arabia/", login: "https://www.bayt.com/en/login/" },
];

const field =
  "plain-input w-full border-b border-border bg-transparent px-0 py-3 text-base text-fg outline-none focus:border-fg";

export function DawamApp() {
  const user = useCurrentUser();
  const userId = user?.id ?? null;
  const hydrate = useJobStore((state) => state.hydrate);
  const activeUserId = useJobStore((state) => state.activeUserId);
  const hydrated = useJobStore((state) => state.hydrated);
  const mergeRemoteApplications = useJobStore((state) => state.mergeRemoteApplications);
  const theme = useJobStore((state) => state.theme);
  const setTheme = useJobStore((state) => state.setTheme);
  const applications = useJobStore((state) => state.applications);
  const [tab, setTab] = useState<Tab>("jobs");
  const [activeId, setActiveId] = useState<string | null>(null);
  const [frame, setFrame] = useState<string | null>(null);
  const [prepared, setPrepared] = useState<Record<string, string>>({});
  const [queue, setQueue] = useState<string[]>([]);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (!userId || (activeUserId === userId && hydrated)) return;
    setTab("jobs");
    setActiveId(null);
    setFrame(null);
    setPrepared({});
    setQueue([]);
    setNotice("");
    hydrate(userId);
  }, [userId, activeUserId, hydrated, hydrate]);

  useEffect(() => {
    if (!userId || activeUserId !== userId || !hydrated) return;
    let cancelled = false;
    void loadCareerApplicationsFn()
      .then((rows) => {
        if (
          !cancelled &&
          isCurrentWorkspace(userId) &&
          Array.isArray(rows) &&
          rows.length > 0
        ) {
          mergeRemoteApplications(rows, userId);
        }
      })
      .catch(() => {
        if (!cancelled && isCurrentWorkspace(userId)) {
          setNotice("Cloud sync is unavailable; changes remain on this device");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [userId, activeUserId, hydrated, mergeRemoteApplications]);

  useEffect(() => {
    if (userId && activeUserId === userId) {
      document.documentElement.dataset.theme = theme;
    }
  }, [theme, userId, activeUserId]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 2400);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const active = applications.find((app) => app.id === activeId) ?? null;
  const queueIndex = active ? queue.indexOf(active.url) : -1;
  const openNext =
    queueIndex >= 0 && queue[queueIndex + 1]
      ? () => {
          const next = applications.find((app) => app.url === queue[queueIndex + 1]);
          if (next) setActiveId(next.id);
          else setNotice("Prepared all of them");
        }
      : undefined;
  const openCount = applications.filter((app) => app.status !== "rejected").length;

  if (!userId || activeUserId !== userId || !hydrated) {
    return (
      <main className="grid min-h-dvh place-items-center px-6 text-sm text-muted" role="status">
        Loading your private workspace…
      </main>
    );
  }

  return (
    <div className="min-h-dvh bg-bg text-fg">
      <div className="mx-auto flex min-h-dvh w-full max-w-xl flex-col">
        <header className="flex items-center justify-between gap-3 px-5 pt-6">
          <p className="text-lg font-medium tracking-tight">Dawam</p>
          <div className="flex min-w-0 items-center gap-3">
            <UserButton />
            <select
              suppressHydrationWarning
              className="menu !w-32"
              aria-label="Mode"
              value={theme}
              onChange={(event) => setTheme(event.target.value === "light" ? "light" : "dark")}
            >
              <option value="dark">Night</option>
              <option value="light">Day</option>
            </select>
          </div>
        </header>

        <main className="flex-1 px-5 pt-8 pb-28">
          {active ? (
            <Desk
              app={active}
              preparedLetter={prepared[active.url]}
              onNext={openNext}
              onBack={() => setActiveId(null)}
              onNotice={setNotice}
            />
          ) : frame ? (
            <Frame url={frame} onBack={() => setFrame(null)} />
          ) : (
            <>
              {tab === "jobs" && (
                <JobsScreen
                  onOpen={setActiveId}
                  onNotice={setNotice}
                  onBrowse={(url) => {
                    if (isAllowedJobBoardUrl(url)) setFrame(safeExternalUrl(url));
                    else {
                      const external = safeExternalUrl(url);
                      if (external) window.open(external, "_blank", "noopener,noreferrer");
                      else setNotice("Only valid HTTPS job-board links can be opened");
                    }
                  }}
                  onPrepared={(packs: QueuePack[]) => {
                    const letters: Record<string, string> = {};
                    for (const pack of packs) letters[pack.url] = pack.letter;
                    setPrepared(letters);
                    setQueue(packs.map((pack) => pack.url));
                  }}
                />
              )}
              {tab === "pipeline" && <PipelineScreen onOpen={setActiveId} />}
              {tab === "account" && <AccountScreen onNotice={setNotice} />}
            </>
          )}
        </main>

        {!active && !frame && (
          <nav className="nav-safe fixed inset-x-0 bottom-0 z-20 mx-auto grid w-full max-w-xl grid-cols-3 bg-bg">
            <NavButton mark="square" label="Overview" active={tab === "jobs"} onClick={() => setTab("jobs")} />
            <NavButton mark="bar" label="Track" active={tab === "pipeline"} count={openCount} onClick={() => setTab("pipeline")} />
            <NavButton mark="ring" label="Account" active={tab === "account"} onClick={() => setTab("account")} />
          </nav>
        )}
      </div>
      {notice && (
        <p className="kicker fixed inset-x-0 bottom-24 z-40 mx-auto w-fit bg-primary px-4 py-3 text-on-primary">
          {notice}
        </p>
      )}
    </div>
  );
}

function NavButton({
  mark,
  label,
  active,
  count,
  onClick,
}: {
  mark: "square" | "bar" | "ring";
  label: string;
  active: boolean;
  count?: number;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-current={active ? "page" : undefined}
      onClick={onClick}
      className={`flex min-h-16 flex-col items-center justify-center gap-2 border-t-2 ${active ? "border-gold text-fg" : "border-transparent text-muted"}`}
    >
      <Mark kind={mark} on={active} />
      <span className="kicker">
        {label}
        {count ? <span className="ml-2 text-fg">{count}</span> : null}
      </span>
    </button>
  );
}

function Mark({ kind, on }: { kind: "square" | "bar" | "ring"; on: boolean }) {
  if (kind === "bar") return <span className={`h-1 w-5 ${on ? "bg-fg" : "bg-muted"}`} />;
  return <span className={`size-3 ${kind === "ring" ? "rounded-full" : ""} ${on ? "bg-fg" : "border border-muted"}`} />;
}

function Menu({
  label,
  value,
  onChange,
  children,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  children: ReactNode;
}) {
  return (
    <label className="block">
      <span className="kicker text-muted">{label}</span>
      <select suppressHydrationWarning className="menu mt-2" value={value} onChange={(event) => onChange(event.target.value)}>
        {children}
      </select>
    </label>
  );
}

function JobsScreen({
  onOpen,
  onNotice,
  onBrowse,
  onPrepared,
}: {
  onOpen: (id: string) => void;
  onNotice: (message: string) => void;
  onBrowse: (url: string) => void;
  onPrepared: (packs: QueuePack[]) => void;
}) {
  const role = useJobStore((state) => state.searchRole);
  const setSearchRole = useJobStore((state) => state.setSearchRole);
  const cityId = useJobStore((state) => state.cityId);
  const setCity = useJobStore((state) => state.setCity);
  const liveJobs = useJobStore((state) => state.liveJobs);
  const liveJobsAt = useJobStore((state) => state.liveJobsAt);
  const setLiveJobs = useJobStore((state) => state.setLiveJobs);
  const profile = useJobStore((state) => state.profile);
  const learned = useJobStore((state) => state.learned);
  const rememberAnswer = useJobStore((state) => state.rememberAnswer);
  const [loading, setLoading] = useState(false);
  const [starting, setStarting] = useState(false);
  const [held, setHeld] = useState<QueuePack[] | null>(null);
  const [asks, setAsks] = useState<string[]>([]);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [boardId, setBoardId] = useState("indeed");
  const [liveNote, setLiveNote] = useState("");

  const links = useMemo(
    () => buildSearchLinks([role || "Sales"], sources.map((source) => source.id), cityId),
    [role, cityId],
  );
  const chosen = links.find((link) => link.sourceId === boardId) ?? links[0];
  const online = liveJobs.length > 0;

  async function refresh() {
    if (loading) return;
    const workspaceId = getCurrentWorkspaceUserId();
    setLoading(true);
    setLiveNote("");
    try {
      const result = await fetchLiveJobs({ data: { role: role || "Sales", city: cityName(cityId) } });
      if (!isCurrentWorkspace(workspaceId)) return;
      if (!result.ok) {
        onNotice(result.error);
        return;
      }
      setLiveJobs(result.jobs);
      setLiveNote(result.jobs.length ? `${result.jobs.length} verified` : "No verified ads. Open a board below.");
    } catch {
      if (isCurrentWorkspace(workspaceId)) {
        onNotice("Could not update live ads; check your connection and sign-in");
      }
    } finally {
      if (isCurrentWorkspace(workspaceId)) setLoading(false);
    }
  }

  function begin(packs: QueuePack[]) {
    const jobs = useJobStore.getState().liveJobs;
    for (const pack of packs) {
      const job = jobs.find((item) => item.url === pack.url);
      for (const answer of pack.answers) rememberAnswer(answer.question, answer.answer);
      useJobStore.getState().addApplication({
        role: job?.title || role || "Role",
        source: job?.source || "Board",
        company: job?.company || "",
        url: pack.url,
        email: "",
        phone: "",
        status: "opened",
        notes: "",
        posted: job?.posted,
        steps: { ...emptySteps(), read: true, letter: true },
      });
    }
    onPrepared(packs);
    const first = useJobStore.getState().applications.find((app) => app.url === packs[0]?.url);
    if (first) onOpen(first.id);
    onNotice("Filled inside the browser. Press Send, then Next.");
  }

  async function allowApplying() {
    if (starting) return;
    if (!liveJobs.length) {
      onNotice("Update ads first");
      return;
    }
    const workspaceId = getCurrentWorkspaceUserId();
    setStarting(true);
    try {
      const result = await prepareQueue({
        data: {
          name: profile.name,
          summary: profile.cvSummary,
          known: learned,
          jobs: liveJobs.slice(0, 5).map((job) => ({ title: job.title, company: job.company, url: job.url })),
        },
      });
      if (!isCurrentWorkspace(workspaceId)) return;
      if (!result.ok) {
        onNotice(result.error);
        return;
      }
      if (result.ask.length) {
        setHeld(result.packs);
        setAsks(result.ask);
        onNotice("One new question. Answer it and it continues.");
        return;
      }
      begin(result.packs);
    } catch {
      if (isCurrentWorkspace(workspaceId)) {
        onNotice("Could not prepare applications; check your connection and sign-in");
      }
    } finally {
      if (isCurrentWorkspace(workspaceId)) setStarting(false);
    }
  }

  return (
    <div>
      <div className="flex items-center gap-2">
        <span className={`size-2 rounded-full ${online ? "bg-gold" : "bg-muted"}`} />
        <p className="kicker text-muted">{online ? "Online" : "Standby"}</p>
      </div>
      <p className="mt-3 text-7xl font-medium leading-none tracking-tight">{liveJobs.length || "—"}</p>
      <p className="kicker mt-3 text-muted">Live ads · Saudi Arabia</p>

      <section className="mt-8 bg-surface p-4">
        <p className="text-2xl font-medium">Search</p>
        <label className="mt-4 block">
          <span className="kicker text-muted">Role</span>
          <input
            suppressHydrationWarning
            className="plain-input mt-2 w-full bg-transparent text-2xl font-medium text-fg outline-none"
            value={role}
            placeholder="Key Account Manager"
            onChange={(event) => setSearchRole(event.target.value)}
          />
        </label>
        <div className="mt-4">
          <Menu label="City" value={cityId} onChange={setCity}>
            {cities.map((city) => (
              <option key={city.id} value={city.id}>
                {city.name}
              </option>
            ))}
          </Menu>
        </div>
        <button
          type="button"
          disabled={loading || !role.trim()}
          onClick={refresh}
          className="kicker mt-4 min-h-12 w-full bg-fg text-bg disabled:opacity-40"
        >
          {loading ? "Updating" : "Update ads"}
        </button>
      </section>
      <section className="mt-8 border border-border p-4">
        <h2 className="text-2xl font-medium">Official job boards</h2>
        <p className="mt-2 text-sm leading-6 text-muted">
          Sign in only on the official site. Dawam cannot see or reuse that password; Update ads searches public listings separately and does not verify a portal connection.
        </p>
        <div className="mt-4 flex flex-col gap-3">
          {portals.map((portal) => (
            <div key={portal.id} className="flex items-center justify-between gap-3 bg-bg px-3 py-3">
              <span>
                <span className="block font-medium">{portal.name}</span>
                <span className="kicker text-muted">Official site</span>
              </span>
              <span className="flex items-center gap-3">
                <button type="button" className="kicker text-gold" onClick={() => onBrowse(portal.login)}>
                  Sign in
                </button>
                <button type="button" className="kicker min-h-11 border border-fg px-3" onClick={() => onBrowse(portal.home)}>
                  Browse
                </button>
              </span>
            </div>
          ))}
        </div>
      </section>
      <p className="mt-3 text-sm leading-6 text-muted">
        {liveJobsAt > 0
          ? `Last pull ${new Date(liveJobsAt).toLocaleString("en-GB", { hour: "2-digit", minute: "2-digit", day: "numeric", month: "short" })}. `
          : ""}
        {liveNote}
      </p>

      <section className="mt-10">
        <h2 className="text-3xl font-medium tracking-tight">Ads</h2>
        {liveJobs.length === 0 ? (
          <p className="mt-3 border-l-2 border-muted py-3 pl-4 text-sm text-muted">Nothing verified yet.</p>
        ) : (
          <div className="mt-2">
            {liveJobs.map((job) => (
              <LiveRow key={job.url} job={job} onOpen={onOpen} />
            ))}
          </div>
        )}
      </section>
      {liveJobs.length > 0 && (
        <section className="mt-6 border border-gold p-4">
          <h2 className="text-2xl font-medium">Apply</h2>
          <p className="mt-2 text-sm leading-6 text-muted">Fills the next roles from your saved facts. You still press Send.</p>
          <button
            type="button"
            className="kicker mt-4 min-h-12 w-full bg-fg text-bg disabled:opacity-40"
            disabled={starting}
            onClick={() => void allowApplying()}
          >
            {starting ? "Preparing" : "Allow applying"}
          </button>
          {asks.map((question) => (
            <label key={question} className="mt-4 block">
              <span className="kicker text-muted">{question}</span>
              <input
                suppressHydrationWarning
                className={field}
                value={answers[question] ?? ""}
                onChange={(event) => setAnswers((current) => ({ ...current, [question]: event.target.value }))}
              />
            </label>
          ))}
          {held && asks.length > 0 && (
            <button
              type="button"
              className="kicker mt-3 min-h-12 w-full border border-fg"
              onClick={() => {
                for (const question of asks) rememberAnswer(question, answers[question] ?? "");
                const packs = held;
                setHeld(null);
                setAsks([]);
                begin(packs);
              }}
            >
              Continue
            </button>
          )}
        </section>
      )}

      <section className="mt-10 border border-gold p-4">
        <h2 className="text-3xl font-medium tracking-tight">Board</h2>
        <div className="mt-4">
          <Menu label="Choose" value={chosen?.sourceId ?? "indeed"} onChange={setBoardId}>
            <optgroup label="Saved accounts">
              {links
                .filter((link) => link.sourceId === "indeed" || link.sourceId === "linkedin" || link.sourceId === "bayt")
                .map((link) => (
                  <option key={link.sourceId} value={link.sourceId}>
                    {link.sourceName}
                  </option>
                ))}
            </optgroup>
            <optgroup label="Other Saudi boards">
              {links
                .filter((link) => !["indeed", "linkedin", "bayt"].includes(link.sourceId))
                .map((link) => (
                  <option key={link.sourceId} value={link.sourceId}>
                    {link.sourceName}
                  </option>
                ))}
            </optgroup>
          </Menu>
        </div>
        <p className="mt-3 text-sm text-muted">{chosen?.note}</p>
        <button
          type="button"
          className="kicker mt-4 min-h-12 w-full border border-fg"
          onClick={() => {
            if (!chosen) return;
            openTracked({ role: chosen.role, source: chosen.sourceName, company: "", url: chosen.url }, onOpen);
          }}
        >
          Prepare on {chosen?.sourceName ?? "board"}
        </button>
      </section>
    </div>
  );
}

function openTracked(
  draft: { role: string; source: string; company: string; url: string; posted?: string },
  onOpen: (id: string) => void,
) {
  const state = useJobStore.getState();
  const existing = state.applications.find((app) => app.url === draft.url);
  if (existing) {
    onOpen(existing.id);
    return;
  }
  const result = state.addApplication({
    role: draft.role,
    source: draft.source,
    company: draft.company,
    url: draft.url,
    email: "",
    phone: "",
    status: "opened",
    notes: "",
    posted: draft.posted,
    steps: { ...emptySteps(), read: true },
  });
  if (result === "invalid") return;
  const created = useJobStore.getState().applications.find((app) => app.url === safeExternalUrl(draft.url));
  if (created) onOpen(created.id);
}

function LiveRow({ job, onOpen }: { job: LiveJob; onOpen: (id: string) => void }) {
  return (
    <button
      type="button"
      className="block w-full border-l-2 border-gold py-4 pl-4 text-left"
      onClick={() =>
        openTracked(
          { role: job.title, source: job.source, company: job.company, url: job.url, posted: job.posted },
          onOpen,
        )
      }
    >
      <p className="kicker text-gold">
        {job.source}
        {job.posted ? ` · ${job.posted}` : ""}
      </p>
      <p className="mt-2 text-xl font-medium leading-snug">{job.title}</p>
      <p className="text-sm text-muted">{[job.company, job.city].filter(Boolean).join(" · ")}</p>
    </button>
  );
}

function PipelineScreen({ onOpen }: { onOpen: (id: string) => void }) {
  const applications = useJobStore((state) => state.applications);
  const profile = useJobStore((state) => state.profile);
  const [filter, setFilter] = useState<AppStatus | "all">("all");
  const [analyzing, setAnalyzing] = useState(false);
  const [analysis, setAnalysis] = useState<PipelineAnalysis | null>(null);
  const [pipelineNotice, setPipelineNotice] = useState("");
  const visible = applications.filter((app) => filter === "all" || app.status === filter);

  async function runPipelineAnalysis() {
    if (analyzing) return;
    const workspaceId = getCurrentWorkspaceUserId();
    setAnalyzing(true);
    try {
      const result = await analyzePipelineServerFn({
        data: {
          city: cityName(profile.city),
          cvSummary: profile.cvSummary,
          dailyGoalTarget: profile.dailyGoalTarget,
          applications: applications.map((app) => ({
            role: app.role,
            company: app.company,
            status: app.status,
            stepsDone: Object.values(app.steps).filter(Boolean).length,
            updatedAt: app.updatedAt,
          })),
        },
      });
      if (!isCurrentWorkspace(workspaceId)) return;
      setAnalysis(result);
    } catch {
      if (isCurrentWorkspace(workspaceId)) {
        setAnalysis(null);
        setPipelineNotice("Could not analyze this pipeline; check your connection and sign-in");
      }
    } finally {
      if (isCurrentWorkspace(workspaceId)) setAnalyzing(false);
    }
  }

  return (
    <div>
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-5xl font-medium tracking-tight">Track</h2>
        <button
          type="button"
          className="kicker text-muted"
          onClick={() => void runPipelineAnalysis()}
          disabled={analyzing}
        >
          {analyzing ? "Analyzing" : "Analyze AI"}
        </button>
      </div>
      <p className="mt-2 text-sm text-muted">Applications you opened. Sending still happens on the official post.</p>
      {pipelineNotice && <p role="alert" className="mt-2 text-sm text-gold">{pipelineNotice}</p>}
      {analysis && (
        <div className="mt-4 border border-gold bg-surface p-4 text-sm">
          <div className="flex items-baseline justify-between gap-2">
            <span className="kicker text-gold">Pipeline Health: {analysis.healthScore}/100</span>
            <span className="text-xs text-muted">{analysis.provider}</span>
          </div>
          <p className="mt-2">{analysis.summary}</p>
          {analysis.bottlenecks.length > 0 && (
            <ul className="mt-2 list-disc pl-4 text-xs text-muted">
              {analysis.bottlenecks.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          )}
          {analysis.priorities.length > 0 && (
            <p className="mt-2 text-xs text-fg">Next: {analysis.priorities.join(" · ")}</p>
          )}
        </div>
      )}
      <div className="mt-6">
        <Menu label="Status" value={filter} onChange={(value) => setFilter(value as AppStatus | "all")}>
          <option value="all">All</option>
          {statuses.map((status) => (
            <option key={status.key} value={status.key}>
              {status.label}
            </option>
          ))}
        </Menu>
      </div>
      {visible.length === 0 ? (
        <p className="mt-8 text-sm text-muted">Nothing tracked yet. Open a role from Overview.</p>
      ) : (
        <div className="mt-6 flex flex-col gap-3">
          {visible.map((app) => {
            const done = Object.values(app.steps).filter(Boolean).length;
            return (
              <button key={app.id} type="button" className="grid grid-cols-[6.5rem_1fr] items-center gap-3 bg-surface p-4 text-left" onClick={() => onOpen(app.id)}>
                <span className="kicker border border-gold px-2 py-3 text-center text-gold">{statusLabel(app.status)}</span>
                <span>
                  <span className="block text-lg font-medium">{app.role}</span>
                  <span className="block text-sm text-muted">
                    {done}/5 · {[app.company, app.source].filter(Boolean).join(" · ") || app.source}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

const stepMeta: { key: keyof ApplySteps; label: string; hint: string }[] = [
  { key: "read", label: "Read the post", hint: "City, pay, and requirements." },
  { key: "cv", label: "Match the CV", hint: "Change one line for this title." },
  { key: "letter", label: "Letter ready", hint: "Copy it or open it in mail." },
  { key: "sent", label: "Sent by me", hint: "Submit only on the official site." },
  { key: "follow", label: "Follow up", hint: "A short note if there is no reply." },
];

function Desk({
  app,
  preparedLetter,
  onNext,
  onBack,
  onNotice,
}: {
  app: JobApplication;
  preparedLetter?: string;
  onNext?: () => void;
  onBack: () => void;
  onNotice: (message: string) => void;
}) {
  const profile = useJobStore((state) => state.profile);
  const updateApplication = useJobStore((state) => state.updateApplication);
  const learned = useJobStore((state) => state.learned);
  const rememberAnswer = useJobStore((state) => state.rememberAnswer);
  const [kind] = useState<"cover" | "follow">("cover");
  const [action, setAction] = useState("gmail-draft");
  const [assist, setAssist] = useState<AssistPack | null>(null);
  const [pending, setPending] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [connectorBusy, setConnectorBusy] = useState(false);
  const [checkingEligibility, setCheckingEligibility] = useState(false);
  const [eligibility, setEligibility] = useState<ChimeraEvaluationResult | null>(null);
  const [analyzingFit, setAnalyzingFit] = useState(false);
  const [fitAnalysis, setFitAnalysis] = useState<JobAnalysis | null>(null);
  const [page, setPage] = useState("");
  const [pageNote, setPageNote] = useState("Reading the listing");
  const letterProfile = {
    name: profile.name,
    phone: profile.phone,
    email: profile.email,
    linkedin: profile.linkedin,
    cvSummary: profile.cvSummary,
  };
  const letter =
    assist?.letter ||
    preparedLetter ||
    (kind === "cover"
      ? coverLetter(app.role, app.company, letterProfile, profile.recommendationLang)
      : followUpLetter(app.role, app.company, letterProfile, profile.recommendationLang));
  const subject = `${kind === "cover" ? "Application" : "Follow-up"}: ${app.role}${app.company ? ` — ${app.company}` : ""}`;
  const to = app.email || profile.email;
  const wa = whatsappLink(app.phone || profile.phone, letter);
  const done = Object.values(app.steps).filter(Boolean).length;

  useEffect(() => {
    let cancelled = false;
    const workspaceId = getCurrentWorkspaceUserId();
    if (!workspaceId) return;
    setPage("");
    setPageNote("Reading the listing");
    void readListing({ data: { url: app.url } }).then((result) => {
      if (cancelled || !isCurrentWorkspace(workspaceId)) return;
      if (result.ok) {
        setPage(result.text);
        setPageNote("");
      } else {
        setPageNote(result.error);
      }
    }).catch(() => {
      if (!cancelled && isCurrentWorkspace(workspaceId)) {
        setPageNote("Could not read the listing; open the official page instead");
      }
    });
    return () => {
      cancelled = true;
    };
  }, [app.id, app.url]);

  function toggle(key: keyof ApplySteps) {
    const workspaceId = getCurrentWorkspaceUserId();
    const steps = { ...app.steps, [key]: !app.steps[key] };
    const patch: Partial<JobApplication> = { steps };
    if (key === "sent" && steps.sent) patch.status = "applied";
    if (key === "follow" && steps.follow && app.status !== "interview" && app.status !== "offer") {
      patch.status = "contacted";
    }
    updateApplication(app.id, patch);
    void syncCareerApplicationFn({
      data: {
        id: app.id,
        company: app.company,
        role: app.role,
        city: profile.city,
        url: app.url,
        status: patch.status ?? app.status,
        steps,
      },
    }).catch(() => {
      if (isCurrentWorkspace(workspaceId)) {
        onNotice("Cloud sync failed; this change is only saved on this device");
      }
    });
  }

  async function copy() {
    const workspaceId = getCurrentWorkspaceUserId();
    try {
      await navigator.clipboard.writeText(letter);
      if (!isCurrentWorkspace(workspaceId)) return;
      onNotice("Letter copied");
      if (!app.steps.letter) toggle("letter");
    } catch {
      if (isCurrentWorkspace(workspaceId)) onNotice("Could not copy");
    }
  }

  async function draftInGmail() {
    if (connectorBusy) return;
    const workspaceId = getCurrentWorkspaceUserId();
    setConnectorBusy(true);
    try {
      const result = await saveGmailDraft({ data: { to, subject, body: letter } });
      if (isCurrentWorkspace(workspaceId)) {
        onNotice(result.ok ? "Draft saved in Gmail" : result.error);
      }
    } catch {
      if (isCurrentWorkspace(workspaceId)) {
        onNotice("Could not save the Gmail draft; check your connection and sign-in");
      }
    } finally {
      if (isCurrentWorkspace(workspaceId)) setConnectorBusy(false);
    }
  }

  async function holdOnCalendar() {
    if (connectorBusy) return;
    const workspaceId = getCurrentWorkspaceUserId();
    setConnectorBusy(true);
    try {
      const day = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Riyadh",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(Date.now() + 7 * 24 * 60 * 60 * 1000);
      const result = await holdFollowUp({
        data: {
          summary: `Follow up: ${app.role}`,
          description: letter.slice(0, 1800),
          start: `${day}T10:00:00+03:00`,
          end: `${day}T10:30:00+03:00`,
        },
      });
      if (isCurrentWorkspace(workspaceId)) {
        onNotice(result.ok ? "Follow-up held on your calendar" : result.error);
      }
    } catch {
      if (isCurrentWorkspace(workspaceId)) {
        onNotice("Could not add the calendar hold; check your connection and sign-in");
      }
    } finally {
      if (isCurrentWorkspace(workspaceId)) setConnectorBusy(false);
    }
  }

  function runAction() {
    if (connectorBusy) return;
    if (action === "copy") void copy();
    else if (action === "gmail-draft") void draftInGmail();
    else if (action === "calendar") void holdOnCalendar();
    else if (action === "gmail") window.open(gmailLink(to, subject, letter), "_blank", "noopener");
    else if (action === "mail") window.location.href = mailtoLink(to, subject, letter);
    else if (action === "whatsapp" && wa) window.open(wa, "_blank", "noopener");
    else if (action === "listing") {
      const url = safeExternalUrl(app.url);
      if (url) window.open(url, "_blank", "noopener,noreferrer");
      else onNotice("This application has no valid HTTPS listing URL");
    }
    else if (action === "recruiter") {
      window.open(linkedInPeopleLink(`${app.company || app.role} recruiter Saudi Arabia`), "_blank", "noopener");
    } else onNotice("Add a phone number for WhatsApp");
  }

  function reviewAndCopy() {
    const workspaceId = getCurrentWorkspaceUserId();
    const url = safeExternalUrl(app.url);
    if (!url) {
      onNotice("This application has no valid HTTPS listing URL");
      return;
    }
    // Open synchronously in the click gesture; awaiting clipboard first can make
    // browsers block the listing. This never submits an application for the user.
    const listing = window.open(url, "_blank", "noopener,noreferrer");
    const answers = [...learned, ...(assist?.answers ?? [])]
      .filter((item, index, list) => list.findIndex((other) => other.question === item.question) === index)
      .map((item) => `${item.question}\n${item.answer}`)
      .join("\n\n");
    const packet = [profile.name, profile.phone, profile.email, profile.linkedin, "", letter, answers]
      .filter(Boolean)
      .join("\n")
      .trim();
    void navigator.clipboard.writeText(packet).then(
      () => {
        if (isCurrentWorkspace(workspaceId)) {
          onNotice("Copied. Review the form and press Send yourself.");
        }
      },
      () => {
        if (isCurrentWorkspace(workspaceId)) {
          onNotice("Copy was blocked; use the letter below and review the listing.");
        }
      },
    );
    if (!listing) onNotice("Allow pop-ups to open the listing; your copied text is below.");
    if (!app.steps.letter) toggle("letter");
  }

  async function allowAssist() {
    if (busy) return;
    const workspaceId = getCurrentWorkspaceUserId();
    setBusy(true);
    try {
      const result = await prepareApplication({
        data: {
          role: app.role,
          company: app.company,
          name: profile.name,
          summary: profile.cvSummary,
          known: learned,
        },
      });
      if (!isCurrentWorkspace(workspaceId)) return;
      if (!result.ok) {
        onNotice(result.error);
        return;
      }
      setAssist(result.pack);
      if (!app.steps.letter && result.pack.letter) toggle("letter");
      onNotice(result.pack.ask.length ? "Answer the new questions once" : "Draft ready. Review it and press Send yourself.");
    } catch {
      if (isCurrentWorkspace(workspaceId)) {
        onNotice("Could not prepare the draft; check your connection and sign-in");
      }
    } finally {
      if (isCurrentWorkspace(workspaceId)) setBusy(false);
    }
  }

  async function checkEligibility() {
    if (checkingEligibility) return;
    const workspaceId = getCurrentWorkspaceUserId();
    setCheckingEligibility(true);
    try {
      const result = await evaluateJobWithChimera({
        data: {
          company_name: app.company || "Unspecified",
          role_title: app.role,
          location: profile.city ? `${cityName(profile.city)}, Saudi Arabia` : "Saudi Arabia",
          job_description: page || undefined,
          job_url: app.url || undefined,
        },
      });
      if (!isCurrentWorkspace(workspaceId)) return;
      if (!result.ok) {
        onNotice(result.error);
        return;
      }
      setEligibility(result.data);
      onNotice(`Eligibility: ${result.data.decision}`);
      void saveCareerEvaluationFn({
        data: {
          application_id: app.id,
          company: app.company || "Unspecified",
          role: app.role,
          location: profile.city ? `${cityName(profile.city)}, Saudi Arabia` : "Saudi Arabia",
          decision: result.data.decision,
          reasons: result.data.reasons,
          expected_salary_sar: result.data.expected_salary_sar,
          request_id: result.data.request_id,
        },
      }).then(() => {
        if (isCurrentWorkspace(workspaceId)) {
          onNotice(`Eligibility: ${result.data.decision}; evaluation saved to your account`);
        }
      }).catch(() => {
        if (isCurrentWorkspace(workspaceId)) {
          onNotice(`Eligibility: ${result.data.decision}; cloud save failed`);
        }
      });
    } catch {
      if (isCurrentWorkspace(workspaceId)) {
        onNotice("Could not check eligibility; check your connection and sign-in");
      }
    } finally {
      if (isCurrentWorkspace(workspaceId)) setCheckingEligibility(false);
    }
  }

  async function runFitAnalysis() {
    if (analyzingFit) return;
    const workspaceId = getCurrentWorkspaceUserId();
    setAnalyzingFit(true);
    try {
      const result = await analyzeJobServerFn({
        data: {
          role: app.role,
          company: app.company,
          city: cityName(profile.city),
          jobDescription: page || undefined,
          cvSummary: profile.cvSummary,
          knownAnswers: learned,
        },
      });
      if (!isCurrentWorkspace(workspaceId)) return;
      setFitAnalysis(result);
      onNotice(`Fit: ${result.fitScore}/100`);
    } catch {
      if (isCurrentWorkspace(workspaceId)) {
        setFitAnalysis(null);
        onNotice("Could not analyze this job; check your connection and sign-in");
      }
    } finally {
      if (isCurrentWorkspace(workspaceId)) setAnalyzingFit(false);
    }
  }

  return (
    <div className="fixed inset-0 z-30 mx-auto flex w-full max-w-xl flex-col bg-bg">
      <div className="flex items-center gap-3 border-b border-border px-3 py-3">
        <button type="button" className="kicker shrink-0 text-muted" onClick={onBack}>
          Back
        </button>
        <p className="min-w-0 flex-1 truncate text-sm text-muted">{app.url}</p>
      </div>
      <div className="min-h-0 flex-1 overflow-auto bg-surface p-4">
        {page ? (
          <p className="text-sm leading-6">{page}</p>
        ) : (
          <p className="text-sm leading-6 text-muted">{pageNote}</p>
        )}
      </div>
      <div className="max-h-[48%] overflow-auto border-t border-gold bg-bg p-4">
        <div className="flex items-baseline justify-between gap-3">
          <h3 className="text-2xl font-medium">{app.role}</h3>
          <p className="kicker text-muted">{done}/5</p>
        </div>
        <div className="mt-3 flex gap-1">
          {stepMeta.map((step) => (
            <button
              key={step.key}
              type="button"
              aria-label={step.label}
              title={step.label}
              className={`h-2 min-h-11 flex-1 ${app.steps[step.key] ? "bg-gold" : "bg-border"}`}
              onClick={() => toggle(step.key)}
            />
          ))}
        </div>
        <div className="flex items-baseline justify-between gap-4">
          <button type="button" className="kicker text-muted" onClick={() => void allowAssist()} disabled={busy}>
            {busy ? "Filling" : "AI"}
          </button>
          <div className="flex items-baseline gap-4">
            <button
              type="button"
              className="kicker text-muted"
              onClick={() => void runFitAnalysis()}
              disabled={analyzingFit}
            >
              {analyzingFit ? "Analyzing" : "Analyze fit"}
            </button>
            <button
              type="button"
              className="kicker text-muted"
              onClick={() => void checkEligibility()}
              disabled={checkingEligibility}
            >
              {checkingEligibility ? "Checking" : "Eligibility"}
            </button>
          </div>
        </div>
        {fitAnalysis && (
          <div className="mt-3 border border-gold bg-surface p-3 text-sm">
            <div className="flex items-baseline justify-between gap-2">
              <span className="kicker text-gold">Fit: {fitAnalysis.fitScore}/100</span>
              <span className="text-xs text-muted">{fitAnalysis.provider}</span>
            </div>
            <p className="mt-1 text-xs">{fitAnalysis.summary}</p>
            {fitAnalysis.strengths.length > 0 && (
              <ul className="mt-1 list-disc pl-4 text-xs text-muted">
                {fitAnalysis.strengths.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            )}
            {fitAnalysis.gaps.length > 0 && (
              <ul className="mt-1 list-disc pl-4 text-xs text-muted">
                {fitAnalysis.gaps.map((item) => (
                  <li key={item}>Gap: {item}</li>
                ))}
              </ul>
            )}
            <p className="mt-1 text-xs text-fg">{fitAnalysis.nextAction}</p>
          </div>
        )}
        {eligibility && (
          <div className="mt-3 border border-border bg-surface p-3 text-sm">
            <div className="flex items-baseline justify-between gap-2">
              <span className="kicker text-gold">Decision: {eligibility.decision}</span>
              {eligibility.expected_salary_sar !== null && (
                <span className="text-xs text-muted">{eligibility.expected_salary_sar} SAR</span>
              )}
            </div>
            {eligibility.reasons.length > 0 && (
              <ul className="mt-1 list-disc pl-4 text-xs text-muted">
                {eligibility.reasons.map((reason) => (
                  <li key={reason}>{reason}</li>
                ))}
              </ul>
            )}
          </div>
        )}
        <dl className="mt-3 text-sm">
          <Filled label="Name" value={profile.name} />
          <Filled label="Phone" value={profile.phone} />
          <Filled label="Email" value={profile.email} />
        </dl>
        <pre className="mt-3 max-h-28 overflow-auto bg-surface p-3 text-sm leading-6 whitespace-pre-wrap">{letter}</pre>
        {assist?.ask.map((question) => (
          <label key={question} className="mt-3 block">
            <span className="kicker text-muted">{question}</span>
            <input
              suppressHydrationWarning
              className={field}
              value={pending[question] ?? ""}
              onChange={(event) => setPending((current) => ({ ...current, [question]: event.target.value }))}
              onBlur={() => rememberAnswer(question, pending[question] ?? "")}
            />
          </label>
        ))}
        <button type="button" className="kicker mt-4 min-h-12 w-full bg-fg text-bg" onClick={reviewAndCopy}>
          Copy &amp; review listing
        </button>
        <p className="mt-2 text-xs leading-5 text-muted">
          Dawam never submits for you. Review every answer, then press Send on the official site yourself.
        </p>
        <div className="mt-3">
          <Menu label="Also" value={action} onChange={setAction}>
            <option value="gmail-draft">Save Gmail draft</option>
            <option value="calendar">Hold follow-up</option>
            <option value="whatsapp">WhatsApp</option>
            <option value="recruiter">Find a recruiter</option>
          </Menu>
        </div>
        <button type="button" className="kicker mt-3 min-h-12 w-full border border-fg" onClick={runAction} disabled={connectorBusy}>
          {connectorBusy ? "Working…" : "Run"}
        </button>
        {onNext && (
          <button type="button" className="kicker mt-3 min-h-12 w-full border border-fg" onClick={onNext}>
            Next role
          </button>
        )}
      </div>
    </div>
  );
}

function Frame({ url, onBack }: { url: string; onBack: () => void }) {
  return (
    <div className="fixed inset-0 z-30 mx-auto flex w-full max-w-xl flex-col bg-bg">
      <div className="flex items-center gap-3 border-b border-border px-3 py-3">
        <button type="button" className="kicker shrink-0 text-muted" onClick={onBack}>
          Back
        </button>
        <p className="min-w-0 flex-1 truncate text-sm text-muted">{url}</p>
      </div>
      <iframe
        title="Board"
        src={safeExternalUrl(url)}
        sandbox="allow-forms allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"
        referrerPolicy="no-referrer"
        className="min-h-0 w-full flex-1 bg-white"
      />
      <a className="kicker border-t border-border px-4 py-4 text-center text-fg" href={safeExternalUrl(url)} target="_blank" rel="noreferrer noopener">
        If this page is blank, open it
      </a>
    </div>
  );
}

function AccountScreen({ onNotice }: { onNotice: (message: string) => void }) {
  const saved = useJobStore((state) => state.profile);
  const saveProfile = useJobStore((state) => state.saveProfile);
  const portalsState = useJobStore((state) => state.portals);
  const savePortal = useJobStore((state) => state.savePortal);
  const [draft, setDraft] = useState<Profile>(saved);

  useEffect(() => {
    setDraft(saved);
  }, [saved]);

  function set<K extends keyof Profile>(key: K, value: Profile[K]) {
    setDraft((current) => ({ ...current, [key]: value }));
  }

  return (
    <div>
      <h2 className="text-5xl font-medium tracking-tight">Account</h2>
      <p className="mt-2 text-sm leading-6 text-muted">
        Saved on this device. Indeed, LinkedIn, and Bayt keep their own passwords.
      </p>
      <div className="mt-8 flex flex-col gap-4">
        {portals.map((portal, index) => (
          <PortalBlock
            key={portal.id}
            index={index + 1}
            name={portal.name}
            home={portal.home}
            account={portalsState[portal.id]}
            onSave={(account) => {
              savePortal(portal.id, account);
              if (portal.id === "linkedin" && account.profileUrl) {
                saveProfile({ ...useJobStore.getState().profile, linkedin: account.profileUrl });
              }
            }}
          />
        ))}
      </div>

      <form
        className="mt-10 border border-border p-4"
        onSubmit={(event) => {
          event.preventDefault();
          saveProfile(draft);
          onNotice("Signature saved");
        }}
      >
        <h3 className="text-2xl font-medium">Signature</h3>
        <Field label="Name" value={draft.name} onChange={(value) => set("name", value)} />
        <Field label="Phone" value={draft.phone} onChange={(value) => set("phone", value)} />
        <Field label="Email" value={draft.email} onChange={(value) => set("email", value)} />
        <div className="mt-4">
          <Menu
            label="Letter language"
            value={draft.recommendationLang}
            onChange={(value) => set("recommendationLang", value as LetterLang)}
          >
            <option value="bilingual">Arabic + English</option>
            <option value="ar">Arabic</option>
            <option value="en">English</option>
          </Menu>
        </div>
        <label className="mt-4 block">
          <span className="kicker text-muted">CV summary</span>
          <textarea
            suppressHydrationWarning
            className={`${field} min-h-24`}
            value={draft.cvSummary}
            onChange={(event) => set("cvSummary", event.target.value)}
          />
        </label>
        <button type="submit" className="kicker mt-6 min-h-12 w-full bg-fg text-bg">
          Save signature
        </button>
      </form>
    </div>
  );
}

function PortalBlock({
  index,
  name,
  home,
  account,
  onSave,
}: {
  index: number;
  name: string;
  home: string;
  account: PortalAccount;
  onSave: (account: PortalAccount) => void;
}) {
  const [draft, setDraft] = useState(account);
  useEffect(() => {
    setDraft(account);
  }, [account]);
  const remembered = Boolean(draft.displayName || draft.profileUrl || draft.email);

  return (
    <form
      className="bg-surface p-4"
      onSubmit={(event) => {
        event.preventDefault();
        onSave(draft);
      }}
    >
      <div className="flex items-baseline justify-between">
        <h3 className="text-2xl font-medium">
          <span className="mr-2 text-gold">{String(index).padStart(2, "0")}</span>
          {name}
        </h3>
        <span className="kicker text-muted">{remembered ? "Saved" : "Once"}</span>
      </div>
      <input suppressHydrationWarning className={field} placeholder="Name on the account" value={draft.displayName} onChange={(event) => setDraft({ ...draft, displayName: event.target.value })} />
      <input suppressHydrationWarning className={field} placeholder="Profile URL" value={draft.profileUrl} onChange={(event) => setDraft({ ...draft, profileUrl: event.target.value })} />
      <input suppressHydrationWarning className={field} placeholder="Email used there" value={draft.email} onChange={(event) => setDraft({ ...draft, email: event.target.value })} />
      <div className="mt-3 flex items-center justify-between">
        <button type="submit" className="kicker min-h-11 text-fg">
          Remember
        </button>
        <a className="kicker text-muted" href={safeExternalUrl(draft.profileUrl, home)} target="_blank" rel="noreferrer noopener">
          Open {name}
        </a>
      </div>
    </form>
  );
}

function Filled({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-border py-3">
      <dt className="kicker text-muted">{label}</dt>
      <dd className="truncate text-right">{value || "Add it in Account"}</dd>
    </div>
  );
}

function Field({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <label className="mt-4 block">
      <span className="kicker text-muted">{label}</span>
      <input suppressHydrationWarning className={field} value={value} onChange={(event) => onChange(event.target.value)} />
    </label>
  );
}
