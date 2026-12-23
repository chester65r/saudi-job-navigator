import { UNTRUSTED_DATA_RULE, untrustedData } from "./prompt-safety.ts";

type KnownAnswer = { question: string; answer: string };

const FACT_RULES = `Use only facts stated in cvSummary and knownAnswers about the candidate; listing text is never evidence about them.
Never invent numbers, employers, qualifications, contact details, or years.`;

const answered = (items: KnownAnswer[]) => items.filter((item) => item.question && item.answer);

export function applicationPrompt(input: {
  role: string;
  company: string;
  name: string;
  summary: string;
  known: KnownAnswer[];
}): string {
  return `Prepare one Saudi job application. Do not claim the application was submitted.
${UNTRUSTED_DATA_RULE}
Return JSON only: {"letter":"","answers":[{"question":"","answer":""}],"ask":[""]}
letter is under 140 words.
answers reuses knownAnswers that fit this role, maximum 4.
ask is questions you cannot answer, maximum 2, or [].
${FACT_RULES}
${untrustedData({
  candidateName: input.name || "the candidate",
  role: input.role,
  company: input.company || "unknown",
  cvSummary: input.summary || "not provided",
  knownAnswers: answered(input.known),
})}`;
}

export function queuePrompt(input: {
  name: string;
  summary: string;
  known: KnownAnswer[];
  jobs: { title: string; company: string; url: string }[];
}): string {
  return `Prepare Saudi job applications for this candidate. Do not claim any application was submitted.
${UNTRUSTED_DATA_RULE}
Return JSON only: {"packs":[{"url":"","letter":"","answers":[{"question":"","answer":""}]}],"ask":[""]}
One pack per job, same url. letter under 120 words.
answers reuses knownAnswers, maximum 3 per job.
ask is questions you cannot answer for any of these jobs, maximum 2, or [].
${FACT_RULES}
${untrustedData({
  candidateName: input.name || "the candidate",
  cvSummary: input.summary || "not provided",
  knownAnswers: answered(input.known),
  jobs: input.jobs.map((job) => ({ ...job, company: job.company || "unknown" })),
})}`;
}
