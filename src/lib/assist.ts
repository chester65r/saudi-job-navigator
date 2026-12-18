import { createServerFn } from "@tanstack/react-start";

export type AssistPack = {
  letter: string;
  answers: { question: string; answer: string }[];
  ask: string[];
};

function clip(value: unknown, max: number) {
  return String(value ?? "").trim().slice(0, max);
}

async function callAssistLlm(prompt: string, maxTokens: number): Promise<string | null> {
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  if (geminiKey) {
    try {
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(geminiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { responseMimeType: "application/json", maxOutputTokens: maxTokens },
          }),
        },
      );
      if (response.ok) {
        const body = (await response.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        const text = body.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
        if (text) return text;
      }
    } catch {
      // Fall through to xAI
    }
  }

  const apiKey = process.env.XAI_API_KEY?.trim();
  if (!apiKey) return null;

  const response = await fetch("https://api.x.ai/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: "grok-4.5",
      max_tokens: maxTokens,
      messages: [{ role: "user", content: prompt }],
    }),
  });
  if (!response.ok) return null;
  const payload = (await response.json()) as { choices?: { message?: { content?: string } }[] };
  return payload.choices?.[0]?.message?.content ?? null;
}

export const prepareApplication = createServerFn({ method: "POST" })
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
  .handler(async ({ data }): Promise<{ ok: true; pack: AssistPack } | { ok: false; error: string }> => {
    if (!data.role) return { ok: false, error: "Add a role first" };
    if (!process.env.GEMINI_API_KEY?.trim() && !process.env.XAI_API_KEY?.trim()) {
      return { ok: false, error: "Assist is unavailable" };
    }

    const known = data.known
      .filter((item) => item.question && item.answer)
      .map((item) => `Q: ${item.question}\nA: ${item.answer}`)
      .join("\n");

    const prompt = `Prepare one Saudi job application. Do not claim the application was submitted.
Candidate: ${data.name || "the candidate"}
Role: ${data.role}
Company: ${data.company || "unknown"}
CV summary: ${data.summary || "not provided"}
Known answers:
${known || "none"}
Return JSON only: {"letter":"","answers":[{"question":"","answer":""}],"ask":[""]}
letter is under 140 words and uses only facts from the summary.
answers reuses known answers that fit this role, maximum 4.
ask is questions you cannot answer, maximum 2, or [].
Never invent numbers, employers, or years.`;

    const text = await callAssistLlm(prompt, 700);
    if (!text) return { ok: false, error: "Could not prepare this application" };
    const match = text.match(/\{[\s\S]*\}/);
    if (!match) return { ok: false, error: "No draft came back" };

    let parsed: Partial<AssistPack> = {};
    try {
      parsed = JSON.parse(match[0]) as Partial<AssistPack>;
    } catch {
      return { ok: false, error: "No draft came back" };
    }

    return {
      ok: true,
      pack: {
        letter: clip(parsed.letter, 1200),
        answers: (parsed.answers ?? [])
          .slice(0, 4)
          .map((item) => ({ question: clip(item?.question, 180), answer: clip(item?.answer, 400) }))
          .filter((item) => item.question && item.answer),
        ask: (parsed.ask ?? []).map((item) => clip(item, 180)).filter(Boolean).slice(0, 2),
      },
    };
  });

export type QueuePack = { url: string; letter: string; answers: { question: string; answer: string }[] };

export const prepareQueue = createServerFn({ method: "POST" })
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
          url: clip(job?.url, 300),
        }))
        .filter((job) => job.title && job.url.startsWith("https://")),
    }),
  )
  .handler(async ({ data }): Promise<{ ok: true; packs: QueuePack[]; ask: string[] } | { ok: false; error: string }> => {
    if (!data.jobs.length) return { ok: false, error: "Update ads first" };
    if (!process.env.GEMINI_API_KEY?.trim() && !process.env.XAI_API_KEY?.trim()) {
      return { ok: false, error: "Assist is unavailable" };
    }
    const known = data.known
      .filter((item) => item.question && item.answer)
      .map((item) => `Q: ${item.question}\nA: ${item.answer}`)
      .join("\n");
    const jobs = data.jobs.map((job, index) => `${index + 1}. ${job.title} at ${job.company || "unknown"} | ${job.url}`).join("\n");
    const prompt = `Prepare Saudi job applications for this candidate. Do not claim any application was submitted.
Candidate: ${data.name || "the candidate"}
CV summary: ${data.summary || "not provided"}
Known answers:
${known || "none"}
Jobs:
${jobs}
Return JSON only: {"packs":[{"url":"","letter":"","answers":[{"question":"","answer":""}]}],"ask":[""]}
One pack per job, same url. letter under 120 words, only facts from the summary.
answers reuses known answers, maximum 3 per job.
ask is questions you cannot answer for any of these jobs, maximum 2, or [].
Never invent numbers, employers, or years.`;
    const text = await callAssistLlm(prompt, 1400);
    if (!text) return { ok: false, error: "Could not prepare these applications" };
    const match = text.match(/\{[\s\S]*\}/);
    if (!match) return { ok: false, error: "No draft came back" };
    let parsed: { packs?: QueuePack[]; ask?: string[] } = {};
    try {
      parsed = JSON.parse(match[0]) as { packs?: QueuePack[]; ask?: string[] };
    } catch {
      return { ok: false, error: "No draft came back" };
    }
    const allowed = new Set(data.jobs.map((job) => job.url));
    const packs = (parsed.packs ?? [])
      .map((pack) => ({
        url: clip(pack?.url, 300),
        letter: clip(pack?.letter, 1200),
        answers: (pack?.answers ?? [])
          .slice(0, 3)
          .map((item) => ({ question: clip(item?.question, 180), answer: clip(item?.answer, 400) }))
          .filter((item) => item.question && item.answer),
      }))
      .filter((pack) => allowed.has(pack.url) && pack.letter);
    if (!packs.length) return { ok: false, error: "No draft came back" };
    return {
      ok: true,
      packs,
      ask: (parsed.ask ?? []).map((item) => clip(item, 180)).filter(Boolean).slice(0, 2),
    };
  });

