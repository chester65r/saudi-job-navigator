import { readJsonLimited } from "./json-http.ts";

type Env = Record<string, string | undefined>;

const GATEWAY_URL = "https://ai-gateway.vercel.sh/v1/chat/completions";
/** Same model as the direct Gemini path, so results stay comparable. */
const GATEWAY_MODEL = "google/gemini-2.5-flash";

/** True when at least one key for AI drafting and analysis is configured. */
export function hasAiProvider(env: Env): boolean {
  return [env.AI_GATEWAY_API_KEY, env.GEMINI_API_KEY, env.XAI_API_KEY].some((key) => key?.trim());
}

function holdsJsonObject(text: string): boolean {
  const match = text.match(/\{[\s\S]*\}/);
  if (!match) return false;
  try {
    JSON.parse(match[0]);
    return true;
  } catch {
    return false;
  }
}

/**
 * Ask Vercel AI Gateway for one reply that contains a JSON object. Returns null
 * when no key is set, the request fails, or the JSON is missing or cut off, so
 * callers can fall through to their next provider.
 */
export async function callAiGateway(
  prompt: string,
  maxTokens: number,
  options: { env: Env; timeoutMs: number; fetchImpl?: typeof fetch },
): Promise<string | null> {
  const apiKey = options.env.AI_GATEWAY_API_KEY?.trim();
  if (!apiKey) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs);
  try {
    const response = await (options.fetchImpl ?? fetch)(GATEWAY_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: GATEWAY_MODEL,
        max_tokens: maxTokens,
        // Reasoning tokens count toward max_tokens and could cut the JSON short.
        reasoning_effort: "none",
        messages: [{ role: "user", content: prompt }],
      }),
      redirect: "manual",
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const body = (await readJsonLimited(response)) as {
      choices?: Array<{ message?: { content?: unknown } }>;
    } | null;
    const content = body?.choices?.[0]?.message?.content;
    return typeof content === "string" && holdsJsonObject(content) ? content : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
