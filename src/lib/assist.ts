import { applicationPrompt, queuePrompt } from "@/lib/assist-prompts";
import { createServerFn } from "@tanstack/react-start";
import { callAiGateway, hasAiProvider } from "./ai-gateway.ts";
import { authMiddleware } from "./auth/middleware.ts";
import { readJsonLimited } from "./json-http.ts";
import { isAllowedJobBoardUrl, safeExternalUrl } from "./url-utils.ts";

export type AssistPack = {
  letter: string;
  answers: { question: string; answer: string }[];
  ask: string[];
};

function clip(value: unknown, max: number) {
  return String(value ?? "").trim().slice(0, max);
}

async function callAssistLlm(prompt: string, maxTokens: number): Promise<string | null> {
  const gatewayText = await callAiGateway(prompt, maxTokens, { env: process.env, timeoutMs: 20_000 });
  if (gatewayText) return gatewayText;

  async function requestJson(
    url: string,
    headers: Record<string, string>,
    body: Record<string, unknown>,
  ): Promise<Record<string, unknown> | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20_000);
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json", ...headers },
        body: JSON.stringify(body),
        redirect: "manual",
        signal: controller.signal,
      });
      if (!response.ok) return null;
      const data = await readJsonLimited(response);
      return data && typeof data === "object" && !Array.isArray(data)
        ? data as Record<string, unknown>
        : null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  if (geminiKey) {
    const body = await requestJson(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent",
      { "x-goog-api-key": geminiKey },
      {
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: "application/json", maxOutputTokens: maxTokens },
      },
    );
    const candidates = body?.candidates;
    const text = Array.isArray(candidates)
      ? (candidates[0] as { content?: { parts?: Array<{ text?: string }> } } | undefined)?.content?.parts?.[0]?.text
      : undefined;
    if (typeof text === "string" && text) return text;
  }

  const apiKey = process.env.XAI_API_KEY?.trim();
  if (!apiKey) return null;
  const payload = await requestJson(
    "https://api.x.ai/v1/chat/completions",
    { Authorization: `Bearer ${apiKey}` },
    {
      model: "grok-4.5",
      max_tokens: maxTokens,
      messages: [{ role: "user", content: prompt }],
    },
  );
  const choices = payload?.choices;
  const content = Array.isArray(choices)
    ? (choices[0] as { message?: { content?: string } } | undefined)?.message?.content
    : undefined;
  return typeof content === "string" ? content : null;
}

export const prepareApplication = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    (input: {
      role?: string;
      company?: string;
      name?: string;
      summary?: string;
      known?: { question?: string; answer?: string }[];
    }) => ({
      role: clip(input?.role, 120),
      company: clip(input?.company, 80),
      name: clip(input?.name, 80),
      summary: clip(input?.summary, 800),
      known: (Array.isArray(input?.known) ? input.known : []).slice(0, 12).map((item) => ({
        question: clip(item?.question, 180),
        answer: clip(item?.answer, 400),
      })),
    }),
  )
  .handler(async ({ context, data }): Promise<{ ok: true; pack: AssistPack } | { ok: false; error: string }> => {
    if (!data.role) return { ok: false, error: "Add a role first" };
    if (!hasAiProvider(process.env)) {
      return { ok: false, error: "Assist is unavailable" };
    }
    const { allowServiceRequest } = await import("./service-rate-limit");
    if (!(await allowServiceRequest(context.userId, "assist", 20))) {
      return { ok: false, error: "Assist limit reached; try again later" };
    }

    const text = await callAssistLlm(applicationPrompt(data), 700);
    if (!text) return { ok: false, error: "Could not prepare this application" };
    const match = text.match(/\{[\s\S]*\}/);
    if (!match) return { ok: false, error: "No draft came back" };

    let parsed: Partial<AssistPack>;
    try {
      const value = JSON.parse(match[0]) as unknown;
      if (!value || typeof value !== "object" || Array.isArray(value)) {
        return { ok: false, error: "No draft came back" };
      }
      parsed = value as Partial<AssistPack>;
    } catch {
      return { ok: false, error: "No draft came back" };
    }

    const letter = clip(parsed.letter, 1200);
    if (!letter) return { ok: false, error: "No draft came back" };
    const rawAnswers = Array.isArray(parsed.answers) ? parsed.answers : [];
    const rawAsk = Array.isArray(parsed.ask) ? parsed.ask : [];
    return {
      ok: true,
      pack: {
        letter,
        answers: rawAnswers
          .slice(0, 4)
          .map((item) => ({ question: clip(item?.question, 180), answer: clip(item?.answer, 400) }))
          .filter((item) => item.question && item.answer),
        ask: rawAsk.map((item) => clip(item, 180)).filter(Boolean).slice(0, 2),
      },
    };
  });

export type QueuePack = { url: string; letter: string; answers: { question: string; answer: string }[] };

export const prepareQueue = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    (input: {
      name?: string;
      summary?: string;
      known?: { question?: string; answer?: string }[];
      jobs?: { title?: string; company?: string; url?: string }[];
    }) => ({
      name: clip(input?.name, 80),
      summary: clip(input?.summary, 800),
      known: (Array.isArray(input?.known) ? input.known : []).slice(0, 12).map((item) => ({
        question: clip(item?.question, 180),
        answer: clip(item?.answer, 400),
      })),
      jobs: (Array.isArray(input?.jobs) ? input.jobs : [])
        .slice(0, 5)
        .map((job) => ({
          title: clip(job?.title, 120),
          company: clip(job?.company, 80),
          url: safeExternalUrl(clip(job?.url, 2_048)),
        }))
        .filter((job) => job.title && job.url && isAllowedJobBoardUrl(job.url)),
    }),
  )
  .handler(async ({ context, data }): Promise<{ ok: true; packs: QueuePack[]; ask: string[] } | { ok: false; error: string }> => {
    if (!data.jobs.length) return { ok: false, error: "Update ads first" };
    if (!hasAiProvider(process.env)) {
      return { ok: false, error: "Assist is unavailable" };
    }
    const { allowServiceRequest } = await import("./service-rate-limit");
    if (!(await allowServiceRequest(context.userId, "assist", 20))) {
      return { ok: false, error: "Assist limit reached; try again later" };
    }
    const text = await callAssistLlm(queuePrompt(data), 1400);
    if (!text) return { ok: false, error: "Could not prepare these applications" };
    const match = text.match(/\{[\s\S]*\}/);
    if (!match) return { ok: false, error: "No draft came back" };
    let parsed: { packs?: QueuePack[]; ask?: string[] };
    try {
      const value = JSON.parse(match[0]) as unknown;
      if (!value || typeof value !== "object" || Array.isArray(value)) {
        return { ok: false, error: "No draft came back" };
      }
      parsed = value as { packs?: QueuePack[]; ask?: string[] };
    } catch {
      return { ok: false, error: "No draft came back" };
    }
    const allowed = new Set(data.jobs.map((job) => job.url));
    const rawPacks = Array.isArray(parsed.packs) ? parsed.packs : [];
    const packs = rawPacks
      .map((pack) => ({
        url: safeExternalUrl(clip(pack?.url, 2_048)),
        letter: clip(pack?.letter, 1200),
        answers: (Array.isArray(pack?.answers) ? pack.answers : [])
          .slice(0, 3)
          .map((item) => ({ question: clip(item?.question, 180), answer: clip(item?.answer, 400) }))
          .filter((item) => item.question && item.answer),
      }))
      .filter((pack) => allowed.has(pack.url) && pack.letter);
    if (!packs.length) return { ok: false, error: "No draft came back" };
    const rawAsk = Array.isArray(parsed.ask) ? parsed.ask : [];
    return {
      ok: true,
      packs,
      ask: rawAsk.map((item) => clip(item, 180)).filter(Boolean).slice(0, 2),
    };
  });

