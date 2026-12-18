import { createServerFn } from "@tanstack/react-start";

export type LiveJob = {
  title: string;
  company: string;
  city: string;
  source: string;
  url: string;
  posted: string;
};

const HOSTS = [
  "indeed.com",
  "linkedin.com",
  "bayt.com",
  "naukrigulf.com",
  "gulftalent.com",
  "tanqeeb.com",
  "jadarat.sa",
  "glassdoor.com",
  "naukri.com",
];

function allowed(url: string) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") return false;
    return HOSTS.some((host) => parsed.hostname === host || parsed.hostname.endsWith(`.${host}`));
  } catch {
    return false;
  }
}

function readText(data: { output?: Array<{ type?: string; content?: Array<{ text?: string }> }> }) {
  let text = "";
  for (const item of data.output ?? []) {
    if (item.type !== "message") continue;
    for (const part of item.content ?? []) {
      if (typeof part.text === "string") text += part.text;
    }
  }
  return text;
}

export const fetchLiveJobs = createServerFn({ method: "POST" })
  .validator((input: { role?: string; city?: string }) => ({
    role: String(input?.role ?? "").trim().slice(0, 80),
    city: String(input?.city ?? "").trim().slice(0, 40),
  }))
  .handler(async ({ data }): Promise<{ ok: true; jobs: LiveJob[] } | { ok: false; error: string }> => {
    if (!data.role) return { ok: false, error: "Enter a role first" };
    const apiKey = process.env.XAI_API_KEY;
    if (!apiKey) return { ok: false, error: "Live update is unavailable" };

    const city = data.city || "Saudi Arabia";
    const response = await fetch("https://api.x.ai/v1/responses", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: "grok-4.5",
        max_output_tokens: 1200,
        tools: [{ type: "web_search" }],
        input: `Find the newest real job ads for "${data.role}" in ${city}, Saudi Arabia. Check Indeed, LinkedIn, Bayt, Naukri Gulf, GulfTalent, Tanqeeb, Jadarat, Glassdoor, and Naukri. Return JSON only: {"jobs":[{"title":"","company":"","city":"","source":"","url":"","posted":""}]}. Newest first. Maximum 8. Include a job only when search results gave you its real https URL. If a URL is not verified, omit it. Never invent a listing, company, or date.`,
      }),
    });

    if (!response.ok) return { ok: false, error: "Could not refresh ads" };
    const payload = (await response.json()) as {
      output?: Array<{ type?: string; content?: Array<{ text?: string }> }>;
    };
    const text = readText(payload);
    const match = text.match(/\{[\s\S]*\}/);
    if (!match) return { ok: true, jobs: [] };

    let parsed: { jobs?: LiveJob[] } = {};
    try {
      parsed = JSON.parse(match[0]) as { jobs?: LiveJob[] };
    } catch {
      return { ok: true, jobs: [] };
    }

    const jobs = (parsed.jobs ?? [])
      .filter((job) => job && allowed(String(job.url ?? "")))
      .slice(0, 8)
      .map((job) => ({
        title: String(job.title ?? "").slice(0, 120),
        company: String(job.company ?? "").slice(0, 80),
        city: String(job.city ?? city).slice(0, 40),
        source: String(job.source ?? "").slice(0, 40),
        url: String(job.url),
        posted: String(job.posted ?? "").slice(0, 40),
      }))
      .filter((job) => job.title && job.url);

    return { ok: true, jobs };
  });

export const readListing = createServerFn({ method: "POST" })
  .validator((input: { url?: string }) => ({ url: String(input?.url ?? "").trim().slice(0, 400) }))
  .handler(async ({ data }): Promise<{ ok: true; text: string } | { ok: false; error: string }> => {
    if (!allowed(data.url)) return { ok: false, error: "This board will not open inside Dawam." };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    try {
      const response = await fetch(data.url, {
        signal: controller.signal,
        redirect: "follow",
        headers: { Accept: "text/html", "User-Agent": "Dawam" },
      });
      if (!response.ok) return { ok: false, error: "This board will not open inside Dawam." };
      const html = await response.text();
      const text = html
        .replace(/<script[\s\S]*?<\/script>/gi, " ")
        .replace(/<style[\s\S]*?<\/style>/gi, " ")
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 1400);
      if (text.length < 80) return { ok: false, error: "This board will not open inside Dawam." };
      return { ok: true, text };
    } catch {
      return { ok: false, error: "This board will not open inside Dawam." };
    } finally {
      clearTimeout(timer);
    }
  });

