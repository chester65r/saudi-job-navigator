import { createServerFn } from "@tanstack/react-start";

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

function readEnv(key: string): string | undefined {
  const value = typeof process !== "undefined" ? process.env[key]?.trim() : undefined;
  return value ? value : undefined;
}

export function getChimeraConfig(env: Record<string, string | undefined> = process.env): {
  baseUrl?: string;
  token?: string;
} {
  const rawUrl = env.CHIMERA_API_URL?.trim();
  const token = env.CHIMERA_API_TOKEN?.trim();
  if (!rawUrl || !token) return {};
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return {};
    return { baseUrl: rawUrl.replace(/\/+$/, ""), token };
  } catch {
    return {};
  }
}

export function normalizeChimeraPayload(
  input: Partial<ChimeraEvaluateInput> | null | undefined,
): { ok: true; payload: ChimeraEvaluateInput } | { ok: false; error: string } {
  const company_name = String(input?.company_name ?? "").trim().slice(0, 160);
  const role_title = String(input?.role_title ?? "").trim().slice(0, 160);
  const location = String(input?.location ?? "").trim().slice(0, 200);

  if (!company_name) return { ok: false, error: "company_name is required" };
  if (!role_title) return { ok: false, error: "role_title is required" };
  if (!location) return { ok: false, error: "location is required" };

  const payload: ChimeraEvaluateInput = {
    company_name,
    role_title,
    location,
  };

  if (input?.job_description) payload.job_description = String(input.job_description).slice(0, 20000);
  if (input?.external_job_id) payload.external_job_id = String(input.external_job_id).slice(0, 256);
  if (input?.ats_platform) payload.ats_platform = String(input.ats_platform).slice(0, 120);
  if (input?.job_url) payload.job_url = String(input.job_url).slice(0, 1024);
  if (typeof input?.expected_salary === "number" && Number.isInteger(input.expected_salary)) {
    payload.expected_salary = input.expected_salary;
  }
  if (
    typeof input?.published_salary_min === "number" &&
    Number.isInteger(input.published_salary_min)
  ) {
    payload.published_salary_min = input.published_salary_min;
  }
  if (
    typeof input?.published_salary_max === "number" &&
    Number.isInteger(input.published_salary_max)
  ) {
    payload.published_salary_max = input.published_salary_max;
  }
  if (typeof input?.required_years_exp === "number" && Number.isFinite(input.required_years_exp)) {
    payload.required_years_exp = input.required_years_exp;
  }

  return { ok: true, payload };
}

export async function callChimeraHealth(
  fetchImpl: typeof fetch = fetch,
  env: Record<string, string | undefined> = process.env,
): Promise<ChimeraResponse<{ status: string }>> {
  const rawUrl = env.CHIMERA_API_URL?.trim();
  if (!rawUrl) {
    return { ok: false, configured: false, error: "CHIMERA_API_URL is not configured" };
  }
  const baseUrl = rawUrl.replace(/\/+$/, "");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetchImpl(`${baseUrl}/health`, {
      method: "GET",
      signal: controller.signal,
    });
    if (!res.ok) {
      return { ok: false, configured: true, error: `Health check failed (${res.status})` };
    }
    const data = (await res.json()) as { status?: string };
    return { ok: true, data: { status: String(data.status ?? "ok") } };
  } catch (err) {
    return {
      ok: false,
      configured: true,
      error: err instanceof Error ? err.message : "Chimera health check failed",
    };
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
      error: "Chimera evaluation API is not configured",
    };
  }

  const normalized = normalizeChimeraPayload(input);
  if (!normalized.ok) {
    return { ok: false, configured: true, error: normalized.error };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetchImpl(`${baseUrl}/career/evaluate`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(normalized.payload),
      signal: controller.signal,
    });
    const body = (await res.json().catch(() => ({}))) as Partial<ChimeraEvaluationResult> & {
      error?: string;
    };
    if (!res.ok) {
      return {
        ok: false,
        configured: true,
        error: body.error || `Chimera evaluation failed (${res.status})`,
      };
    }
    return {
      ok: true,
      data: {
        decision: String(body.decision ?? "review"),
        reasons: Array.isArray(body.reasons) ? body.reasons.map(String) : [],
        expected_salary_sar:
          typeof body.expected_salary_sar === "number" ? body.expected_salary_sar : null,
        current_salary_sar: null,
        submission_authorized: Boolean(body.submission_authorized),
        request_id: String(body.request_id ?? ""),
      },
    };
  } catch (err) {
    return {
      ok: false,
      configured: true,
      error: err instanceof Error ? err.message : "Chimera evaluation request failed",
    };
  } finally {
    clearTimeout(timer);
  }
}

export const checkChimeraHealth = createServerFn({ method: "GET" }).handler(async () => {
  return callChimeraHealth(fetch, { CHIMERA_API_URL: readEnv("CHIMERA_API_URL") });
});

export const evaluateJobWithChimera = createServerFn({ method: "POST" })
  .validator((input: Partial<ChimeraEvaluateInput>) => input)
  .handler(async ({ data }) => {
    return callChimeraEvaluate(data, fetch, process.env);
  });
