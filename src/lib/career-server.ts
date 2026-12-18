import { createServerFn } from "@tanstack/react-start";
import { randomUUID } from "node:crypto";
import { authMiddleware } from "@/lib/auth/middleware";
import {
  listCareerApplications,
  recordCareerEvaluation,
  upsertCareerApplication,
} from "@/lib/career-persistence";
import { ensureDbReady, getSql } from "@/lib/db";

export const loadCareerApplicationsFn = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    await ensureDbReady();
    const sql = await getSql();
    return listCareerApplications(sql, context.userId);
  });

export const syncCareerApplicationFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    (input: {
      id: string;
      company?: string;
      role: string;
      city?: string;
      url?: string;
      status?: string;
      steps?: Record<string, boolean>;
    }) => input,
  )
  .handler(async ({ context, data }) => {
    await ensureDbReady();
    const sql = await getSql();
    const rows = await upsertCareerApplication(sql, {
      id: String(data.id).slice(0, 128),
      user_id: context.userId,
      company: String(data.company ?? "").slice(0, 160),
      role: String(data.role ?? "").slice(0, 160),
      city: String(data.city ?? "").slice(0, 80),
      url: String(data.url ?? "").slice(0, 1024),
      status: String(data.status ?? "saved").slice(0, 40),
      steps: data.steps ?? {},
    });
    return rows[0] ?? null;
  });

export const saveCareerEvaluationFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    (input: {
      application_id?: string | null;
      company: string;
      role: string;
      location: string;
      decision: string;
      reasons?: string[];
      expected_salary_sar?: number | null;
      request_id?: string;
    }) => input,
  )
  .handler(async ({ context, data }) => {
    await ensureDbReady();
    const sql = await getSql();
    const rows = await recordCareerEvaluation(sql, {
      id: randomUUID(),
      user_id: context.userId,
      application_id: data.application_id ?? null,
      company: String(data.company ?? "").slice(0, 160),
      role: String(data.role ?? "").slice(0, 160),
      location: String(data.location ?? "").slice(0, 200),
      decision: String(data.decision ?? "review").slice(0, 40),
      reasons: Array.isArray(data.reasons) ? data.reasons.map(String) : [],
      expected_salary_sar:
        typeof data.expected_salary_sar === "number" ? data.expected_salary_sar : null,
      request_id: String(data.request_id ?? "").slice(0, 128),
    });
    return rows[0] ?? null;
  });
