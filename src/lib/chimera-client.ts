import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "./auth/middleware.ts";

export type ChimeraEvaluateInput = {
  company_name: string;
  role_title: string;
  location: string;
  job_description?: string;
  external_job_id?: string;
  ats_platform?: string;
  expected_salary?: number | null;
  published_salary_min?: number | null;
  published_salary_max?: number | null;
  required_years_exp?: number | null;
  job_url?: string | null;
};

export type ChimeraEvaluationResult = {
  decision: "eligible" | "review" | "rejected" | string;
  reasons: string[];
  expected_salary_sar: number | null;
  current_salary_sar: null;
  submission_authorized: boolean;
  request_id: string;
};

export type ChimeraResponse<T> =
  | { ok: true; data: T }
  | { ok: false; configured: boolean; error: string };

const MAX_RESPONSE_BYTES = 64 * 1024;
const MAX_SALARY_SAR = 10_000_000;

function readEnv(key: string): string | undefined {
  const value = typeof process !== "undefined" ? process.env[key]?.trim() : undefined;
  return value ? value : undefined;
}

function isLoopbackHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return host === "localhost" || host === "127.0.0.1" || host === "::1";
}

/** HTTPS everywhere; plain HTTP is accepted only for a local Chimera process. */
export function normalizeChimeraBaseUrl(rawUrl: string | undefined): string | null {
  if (!rawUrl?.trim()) return null;
  try {
    const parsed = new URL(rawUrl.trim());
    const localHttp = parsed.protocol === "http:" && isLoopbackHostname(parsed.hostname);
    if (
      (parsed.protocol !== "https:" && !localHttp) ||
      !parsed.hostname ||
      parsed.username ||
      parsed.password ||
      parsed.search ||
      parsed.hash
    ) {
      return null;
    }
    return parsed.href.replace(/\/+$/, "");
  } catch {
    return null;
  }
}

export function getChimeraConfig(env: Record<string, string | undefined> = process.env): {
  baseUrl?: string;
  token?: string;
} {
  const baseUrl = normalizeChimeraBaseUrl(env.CHIMERA_API_URL);
  const token = env.CHIMERA_API_TOKEN?.trim();
  if (!baseUrl || !token || token.length < 32) return {};
  return { baseUrl, token };
}

type NormalizedPayload =
  | { ok: true; payload: ChimeraEvaluateInput }
  | { ok: false; error: string };

function invalid(field: string): { ok: false; error: string } {
  return { ok: false, error: `${field} is invalid` };
}

export function normalizeChimeraPayload(
  input: Partial<ChimeraEvaluateInput> | null | undefined,
): NormalizedPayload {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return { ok: false, error: "input must be an object" };
  }

  const required: Partial<ChimeraEvaluateInput> = {};
  for (const [field, max] of [
    ["company_name", 160],
    ["role_title", 160],
    ["location", 200],
  ] as const) {
    const value = input[field];
    if (typeof value !== "string" || !value.trim() || value.trim().length > max) {
      return invalid(field);
    }
    required[field] = value.trim();
  }

  const payload: ChimeraEvaluateInput = {
    company_name: required.company_name!,
    role_title: required.role_title!,
    location: required.location!,
  };

  for (const [field, max] of [
    ["job_description", 20_000],
    ["external_job_id", 256],
    ["ats_platform", 120],
  ] as const) {
    const value = input[field];
    if (value === undefined) continue;
    if (typeof value !== "string" || value.length > max) return invalid(field);
    if (value.trim()) payload[field] = value.trim();
  }

  if (input.job_url !== undefined && input.job_url !== null) {
    if (typeof input.job_url !== "string" || input.job_url.length > 2048) {
      return invalid("job_url");
    }
    try {
      const url = new URL(input.job_url);
      if (
        url.protocol !== "https:" ||
        !url.hostname ||
        url.username ||
        url.password
      ) {
        return invalid("job_url");
      }
      payload.job_url = url.href;
    } catch {
      return invalid("job_url");
    }
  } else if (input.job_url === null) {
    payload.job_url = null;
  }

  for (const field of [
    "expected_salary",
    "published_salary_min",
    "published_salary_max",
  ] as const) {
    const value = input[field];
    if (value === undefined) continue;
    if (
      value !== null &&
      (typeof value !== "number" ||
        !Number.isInteger(value) ||
        value < 0 ||
        value > MAX_SALARY_SAR)
    ) {
      return invalid(field);
    }
    payload[field] = value;
  }
  if (
    payload.published_salary_min != null &&
    payload.published_salary_max != null &&
    payload.published_salary_min > payload.published_salary_max
  ) {
    return { ok: false, error: "published salary range is invalid" };
  }

  if (input.required_years_exp !== undefined) {
    const value = input.required_years_exp;
    if (
      value !== null &&
      (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 80)
    ) {
      return invalid("required_years_exp");
    }
    payload.required_years_exp = value;
  }

  return { ok: true, payload };
}

async function readLimitedJson(response: Response): Promise<Record<string, unknown>> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_RESPONSE_BYTES) {
    throw new Error("response too large");
  }

  let bytes: Uint8Array;
  if (!response.body) {
    bytes = new TextEncoder().encode(await response.text());
  } else {
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > MAX_RESPONSE_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new Error("response too large");
      }
      chunks.push(value);
    }
    bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
  }
  if (bytes.byteLength > MAX_RESPONSE_BYTES) throw new Error("response too large");

  const parsed: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("invalid JSON response");
  }
  return parsed as Record<string, unknown>;
}

export async function callChimeraHealth(
  fetchImpl: typeof fetch = fetch,
  env: Record<string, string | undefined> = process.env,
): Promise<ChimeraResponse<{ status: string }>> {
  const baseUrl = normalizeChimeraBaseUrl(env.CHIMERA_API_URL);
  if (!baseUrl) {
    return { ok: false, configured: false, error: "Chimera health URL is not configured securely" };
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetchImpl(`${baseUrl}/health`, {
      method: "GET",
      headers: { Accept: "application/json" },
      redirect: "manual",
      signal: controller.signal,
    });
    if (!response.ok) {
      return { ok: false, configured: true, error: `Health check failed (${response.status})` };
    }
    const data = await readLimitedJson(response);
    if (typeof data.status !== "string" || !data.status.trim()) {
      return { ok: false, configured: true, error: "Health check returned an invalid response" };
    }
    return { ok: true, data: { status: data.status.trim().slice(0, 40) } };
  } catch {
    return { ok: false, configured: true, error: "Chimera health check failed or timed out" };
  } finally {
    clearTimeout(timer);
  }
}

export async function callChimeraEvaluate(
  input: Partial<ChimeraEvaluateInput>,
  fetchImpl: typeof fetch = fetch,
  env: Record<string, string | undefined> = process.env,
): Promise<ChimeraResponse<ChimeraEvaluationResult>> {
  const { baseUrl, token } = getChimeraConfig(env);
  if (!baseUrl || !token) {
    return {
      ok: false,
      configured: false,
      error: "Chimera evaluation API is not configured securely",
    };
  }

  const normalized = normalizeChimeraPayload(input);
  if (!normalized.ok) {
    return { ok: false, configured: true, error: normalized.error };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetchImpl(`${baseUrl}/career/evaluate`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(normalized.payload),
      redirect: "manual",
      signal: controller.signal,
    });
    let body: Record<string, unknown>;
    try {
      body = await readLimitedJson(response);
    } catch {
      if (response.ok) {
        return {
          ok: false,
          configured: true,
          error: "Chimera returned an invalid or oversized response",
        };
      }
      body = {};
    }
    if (!response.ok) {
      return {
        ok: false,
        configured: true,
        error:
          typeof body.error === "string"
            ? body.error.slice(0, 200)
            : `Chimera evaluation failed (${response.status})`,
      };
    }

    const reasons = Array.isArray(body.reasons)
      ? body.reasons
          .filter((reason): reason is string => typeof reason === "string")
          .map((reason) => reason.trim().slice(0, 500))
          .filter(Boolean)
          .slice(0, 30)
      : [];
    const salary = body.expected_salary_sar;
    return {
      ok: true,
      data: {
        decision:
          typeof body.decision === "string" && body.decision.trim()
            ? body.decision.trim().slice(0, 40)
            : "review",
        reasons,
        expected_salary_sar:
          typeof salary === "number" &&
          Number.isInteger(salary) &&
          salary >= 0 &&
          salary <= MAX_SALARY_SAR
            ? salary
            : null,
        current_salary_sar: null,
        // Never coerce strings such as "false" to true. This flag never sends anything.
        submission_authorized: body.submission_authorized === true,
        request_id:
          typeof body.request_id === "string" ? body.request_id.slice(0, 128) : "",
      },
    };
  } catch {
    return {
      ok: false,
      configured: true,
      error: "Chimera evaluation request failed, was invalid, or timed out",
    };
  } finally {
    clearTimeout(timer);
  }
}

export const checkChimeraHealth = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const { allowServiceRequest } = await import("./service-rate-limit");
    if (!(await allowServiceRequest(context.userId, "chimera_health", 30))) {
      return {
        ok: false as const,
        configured: Boolean(readEnv("CHIMERA_API_URL")),
        error: "Chimera health-check limit reached; try again later",
      };
    }
    return callChimeraHealth(fetch, { CHIMERA_API_URL: readEnv("CHIMERA_API_URL") });
  });

export const evaluateJobWithChimera = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: Partial<ChimeraEvaluateInput>) => input)
  .handler(async ({ context, data }) => {
    const normalized = normalizeChimeraPayload(data);
    if (!normalized.ok) {
      return {
        ok: false as const,
        configured: Boolean(readEnv("CHIMERA_API_URL")),
        error: normalized.error,
      };
    }
    const { allowServiceRequest } = await import("./service-rate-limit");
    if (!(await allowServiceRequest(context.userId, "chimera", 40))) {
      return {
        ok: false as const,
        configured: Boolean(readEnv("CHIMERA_API_URL")),
        error: "Chimera evaluation limit reached; try again later",
      };
    }
    return callChimeraEvaluate(normalized.payload, fetch, process.env);
  });
