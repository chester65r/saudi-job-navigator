import { UNTRUSTED_DATA_RULE, untrustedData } from "./prompt-safety.ts";
import { readJsonLimited } from "./json-http.ts";
import { callAiGateway } from "./ai-gateway.ts";

export type AiProvider = "gemini" | "xai" | "local";

export type JobAnalysisInput = {
  role: string;
  company?: string;
  city?: string;
  jobDescription?: string;
  cvSummary?: string;
  knownAnswers?: { question: string; answer: string }[];
};

export type JobAnalysis = {
  provider: AiProvider;
  fitScore: number;
  summary: string;
  strengths: string[];
  gaps: string[];
  nextAction: string;
};

export type PipelineAppSummary = {
  role: string;
  company: string;
  status: string;
  stepsDone: number;
  updatedAt: number;
};

export type PipelineAnalysisInput = {
  city?: string;
  cvSummary?: string;
  dailyGoalTarget?: number;
  applications: PipelineAppSummary[];
};

export type PipelineAnalysis = {
  provider: AiProvider;
  healthScore: number;
  summary: string;
  bottlenecks: string[];
  priorities: string[];
};

function clip(value: unknown, max: number): string {
  return String(value ?? "").trim().slice(0, max);
}

function clampScore(value: unknown, fallback: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.min(100, Math.round(num)));
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\u0600-\u06ff\s+#.-]/g, " ")
    .split(/\s+/)
    .filter((token) => token.length >= 3);
}

export function analyzeJobLocally(input: JobAnalysisInput): JobAnalysis {
  const roleTokens = tokenize(input.role);
  const cvTokens = new Set(tokenize(input.cvSummary ?? ""));
  const descTokens = tokenize(input.jobDescription ?? "");

  const matchedRoleTokens = roleTokens.filter((token) => cvTokens.has(token));
  const uniqueDescTokens = [...new Set(descTokens)].slice(0, 40);
  const matchedDescTokens = uniqueDescTokens.filter((token) => cvTokens.has(token));

  let score = 45;
  if (input.cvSummary?.trim()) score += 15;
  if (matchedRoleTokens.length > 0) score += Math.min(20, matchedRoleTokens.length * 8);
  if (uniqueDescTokens.length > 0) {
    score += Math.round((matchedDescTokens.length / uniqueDescTokens.length) * 20);
  } else if (input.cvSummary?.trim()) {
    score += 8;
  }
  if ((input.knownAnswers ?? []).length > 0) score += 5;

  const fitScore = clampScore(score, 50);
  const strengths: string[] = [];
  const gaps: string[] = [];

  if (matchedRoleTokens.length > 0) {
    strengths.push(`CV matches title keywords: ${matchedRoleTokens.slice(0, 4).join(", ")}`);
  }
  if (matchedDescTokens.length > 0) {
    strengths.push(`Listing overlap: ${matchedDescTokens.slice(0, 5).join(", ")}`);
  }
  if (input.city) {
    strengths.push(`Targeted for ${input.city}, Saudi Arabia`);
  }
  if (strengths.length === 0) {
    strengths.push("Role tracked in your Saudi job pipeline");
  }

  if (!input.cvSummary?.trim()) {
    gaps.push("Add a CV summary in Account for accurate skill-gap matching");
  }
  if (!input.jobDescription?.trim()) {
    gaps.push("Listing text was unavailable — open the official post to verify requirements");
  }
  const missingRoleTokens = roleTokens.filter((token) => !cvTokens.has(token));
  if (input.cvSummary?.trim() && missingRoleTokens.length > 0) {
    gaps.push(`Consider highlighting: ${missingRoleTokens.slice(0, 4).join(", ")}`);
  }

  const nextAction = !input.cvSummary?.trim()
    ? "Complete your CV summary in Account, then tailor your cover letter."
    : fitScore >= 70
      ? "Strong alignment — tailor one CV bullet and submit on the official post."
      : "Review the listing requirements and address missing keywords before applying.";

  return {
    provider: "local",
    fitScore,
    summary: `Internal fit score ${fitScore}/100 for ${input.role}${input.company ? ` at ${input.company}` : ""}.`,
    strengths: strengths.slice(0, 4),
    gaps: gaps.slice(0, 4),
    nextAction,
  };
}

export function analyzePipelineLocally(input: PipelineAnalysisInput): PipelineAnalysis {
  const apps = input.applications ?? [];
  if (apps.length === 0) {
    return {
      provider: "local",
      healthScore: 25,
      summary: "Your pipeline is empty. Open roles from Overview to start tracking.",
      bottlenecks: ["No active applications tracked yet"],
      priorities: [
        "Complete your profile and CV summary in Account",
        "Search Saudi boards and open 2–3 matching roles",
      ],
    };
  }

  const sentCount = apps.filter((a) => ["applied", "contacted", "interview", "offer"].includes(a.status)).length;
  const interviewCount = apps.filter((a) => ["interview", "offer"].includes(a.status)).length;
  const incompleteOpened = apps.filter((a) => a.status === "opened" && a.stepsDone < 4);
  const avgSteps = apps.reduce((sum, a) => sum + a.stepsDone, 0) / apps.length;

  let score = 35 + Math.round((avgSteps / 5) * 35);
  if (sentCount > 0) score += Math.min(15, sentCount * 5);
  if (interviewCount > 0) score += 10;
  if (input.cvSummary?.trim()) score += 5;

  const healthScore = clampScore(score, 50);
  const bottlenecks: string[] = [];
  const priorities: string[] = [];

  if (incompleteOpened.length > 0) {
    bottlenecks.push(`${incompleteOpened.length} opened role(s) not yet submitted`);
    priorities.push(`Finish and submit: ${incompleteOpened.slice(0, 2).map((a) => a.role).join(", ")}`);
  }
  if (!input.cvSummary?.trim()) {
    bottlenecks.push("Missing CV summary limits AI tailoring and fit scoring");
    priorities.push("Add your CV summary in Account");
  }
  const staleApplied = apps.filter(
    (a) => a.status === "applied" && Date.now() - a.updatedAt > 5 * 24 * 60 * 60 * 1000,
  );
  if (staleApplied.length > 0) {
    bottlenecks.push(`${staleApplied.length} applied role(s) older than 5 days without follow-up`);
    priorities.push(`Send a follow-up for ${staleApplied[0].role}`);
  }
  if (priorities.length === 0) {
    priorities.push(`Keep pace toward your daily goal (${input.dailyGoalTarget ?? 3} roles/day)`);
  }

  return {
    provider: "local",
    healthScore,
    summary: `Tracking ${apps.length} role(s): ${sentCount} submitted, ${interviewCount} in interview/offer.`,
    bottlenecks: bottlenecks.slice(0, 4),
    priorities: priorities.slice(0, 4),
  };
}

function extractJsonObject(text: string): Record<string, unknown> | null {
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) return null;
  try {
    return JSON.parse(match[0]) as Record<string, unknown>;
  } catch {
    return null;
  }
}

async function callLlmJson(
  prompt: string,
  fetchImpl: typeof fetch,
  env: Record<string, string | undefined>,
): Promise<{ provider: "gemini" | "xai"; data: Record<string, unknown> } | null> {
  const gatewayText = await callAiGateway(prompt, 700, { env, fetchImpl, timeoutMs: 12000 });
  const gatewayData = gatewayText ? extractJsonObject(gatewayText) : null;
  // The gateway request also uses a Gemini model.
  if (gatewayData) return { provider: "gemini", data: gatewayData };

  const geminiKey = env.GEMINI_API_KEY?.trim();
  if (geminiKey) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const res = await fetchImpl(
        "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent",
        {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": geminiKey },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { responseMimeType: "application/json", maxOutputTokens: 700 },
          }),
          signal: controller.signal,
          redirect: "manual",
        },
      );
      if (res.ok) {
        const body = (await readJsonLimited(res)) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        const text = body.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
        const parsed = extractJsonObject(text);
        if (parsed) return { provider: "gemini", data: parsed };
      }
    } catch {
      // Fall through to xAI or local analysis
    } finally {
      clearTimeout(timer);
    }
  }

  const xaiKey = env.XAI_API_KEY?.trim();
  if (xaiKey) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const res = await fetchImpl("https://api.x.ai/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${xaiKey}`,
        },
        body: JSON.stringify({
          model: "grok-4.5",
          max_tokens: 700,
          messages: [{ role: "user", content: prompt }],
        }),
        signal: controller.signal,
        redirect: "manual",
      });
      if (res.ok) {
        const body = (await readJsonLimited(res)) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const text = body.choices?.[0]?.message?.content ?? "";
        const parsed = extractJsonObject(text);
        if (parsed) return { provider: "xai", data: parsed };
      }
    } catch {
      // Fall through to local analysis
    } finally {
      clearTimeout(timer);
    }
  }

  return null;
}

export async function analyzeJob(
  input: JobAnalysisInput,
  fetchImpl: typeof fetch = fetch,
  env: Record<string, string | undefined> = process.env,
): Promise<JobAnalysis> {
  const prompt = `Analyze how well this candidate fits this Saudi Arabia job. Never invent credentials or employers.
${UNTRUSTED_DATA_RULE}
Return strict JSON only:
{"fitScore":0,"summary":"","strengths":[""],"gaps":[""],"nextAction":""}
${untrustedData({
  role: clip(input.role, 120),
  company: clip(input.company || "Unspecified", 80),
  city: clip(input.city || "Saudi Arabia", 80),
  cvSummary: clip(input.cvSummary || "Not provided", 800),
  listingExcerpt: clip(input.jobDescription || "Not available", 1800),
})}`;

  const llm = await callLlmJson(prompt, fetchImpl, env);
  if (!llm) return analyzeJobLocally(input);

  return {
    provider: llm.provider,
    fitScore: clampScore(llm.data.fitScore, 60),
    summary: clip(llm.data.summary, 300) || `Fit score ${clampScore(llm.data.fitScore, 60)}/100`,
    strengths: Array.isArray(llm.data.strengths)
      ? llm.data.strengths.map((s) => clip(s, 180)).filter(Boolean).slice(0, 4)
      : [],
    gaps: Array.isArray(llm.data.gaps)
      ? llm.data.gaps.map((s) => clip(s, 180)).filter(Boolean).slice(0, 4)
      : [],
    nextAction: clip(llm.data.nextAction, 240) || "Review listing and submit on the official post.",
  };
}

export async function analyzePipeline(
  input: PipelineAnalysisInput,
  fetchImpl: typeof fetch = fetch,
  env: Record<string, string | undefined> = process.env,
): Promise<PipelineAnalysis> {
  const apps = (input.applications ?? []).slice(0, 25);
  if (apps.length === 0) return analyzePipelineLocally(input);

  const prompt = `Analyze this Saudi Arabia job search pipeline.
${UNTRUSTED_DATA_RULE}
Return strict JSON only:
{"healthScore":0,"summary":"","bottlenecks":[""],"priorities":[""]}
${untrustedData({
  city: clip(input.city || "Saudi Arabia", 80),
  dailyGoal: input.dailyGoalTarget ?? 3,
  cvSummary: clip(input.cvSummary || "Not provided", 600),
  applications: apps.map((app) => ({
    role: clip(app.role, 80),
    company: clip(app.company || "?", 60),
    status: clip(app.status, 20),
    stepsDone: `${app.stepsDone}/5`,
  })),
})}`;

  const llm = await callLlmJson(prompt, fetchImpl, env);
  if (!llm) return analyzePipelineLocally(input);

  return {
    provider: llm.provider,
    healthScore: clampScore(llm.data.healthScore, 65),
    summary: clip(llm.data.summary, 300) || `Pipeline health ${clampScore(llm.data.healthScore, 65)}/100`,
    bottlenecks: Array.isArray(llm.data.bottlenecks)
      ? llm.data.bottlenecks.map((s) => clip(s, 180)).filter(Boolean).slice(0, 4)
      : [],
    priorities: Array.isArray(llm.data.priorities)
      ? llm.data.priorities.map((s) => clip(s, 180)).filter(Boolean).slice(0, 4)
      : [],
  };
}
