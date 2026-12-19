import { createServerFn } from "@tanstack/react-start";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import {
  listCareerApplications,
  recordCareerEvaluation,
  upsertCareerApplication,
} from "@/lib/career-persistence";
import { ensureDbReady, getSql } from "@/lib/db";
import { secureExternalUrl } from "@/lib/url-utils";

function isSafeExternalUrl(value: string): boolean {
  return value === "" || secureExternalUrl(value) !== null;
}

const applicationInputSchema = z.object({
  id: z.string().trim().min(1).max(128),
  company: z.string().trim().max(160).default(""),
  role: z.string().trim().min(1).max(160),
  city: z.string().trim().max(80).default(""),
  url: z
    .string()
    .trim()
    .max(1024)
    .default("")
    .refine(isSafeExternalUrl, "Application URL must be a valid HTTPS URL"),
  status: z
    .enum(["saved", "opened", "applied", "contacted", "interview", "offer", "rejected"])
    .default("saved"),
  steps: z
    .object({
      read: z.boolean().optional(),
      cv: z.boolean().optional(),
      letter: z.boolean().optional(),
      sent: z.boolean().optional(),
      follow: z.boolean().optional(),
    })
    .strict()
    .default({}),
});

const evaluationInputSchema = z.object({
  application_id: z.string().trim().min(1).max(128).nullable().optional(),
  company: z.string().trim().min(1).max(160),
  role: z.string().trim().min(1).max(160),
  location: z.string().trim().min(1).max(200),
  decision: z.string().trim().min(1).max(40).default("review"),
  reasons: z.array(z.string().trim().min(1).max(500)).max(30).default([]),
  expected_salary_sar: z
    .number()
    .int()
    .min(0)
    .max(10_000_000)
    .nullable()
    .default(null),
  request_id: z.string().trim().max(128).default(""),
});

export const loadCareerApplicationsFn = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    await ensureDbReady();
    const sql = await getSql();
    return listCareerApplications(sql, context.userId);
  });

export const syncCareerApplicationFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(applicationInputSchema)
  .handler(async ({ context, data }) => {
    await ensureDbReady();
    const sql = await getSql();
    const rows = await upsertCareerApplication(sql, {
      id: data.id,
      user_id: context.userId,
      company: data.company,
      role: data.role,
      city: data.city,
      url: data.url,
      status: data.status,
      steps: {
        read: data.steps.read ?? false,
        cv: data.steps.cv ?? false,
        letter: data.steps.letter ?? false,
        sent: data.steps.sent ?? false,
        follow: data.steps.follow ?? false,
      },
    });
    if (!rows[0]) {
      throw new Error("The selected application does not belong to this account");
    }
    return rows[0];
  });

export const saveCareerEvaluationFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(evaluationInputSchema)
  .handler(async ({ context, data }) => {
    await ensureDbReady();
    const sql = await getSql();
    const rows = await recordCareerEvaluation(sql, {
      id: randomUUID(),
      user_id: context.userId,
      application_id: data.application_id ?? null,
      company: data.company,
      role: data.role,
      location: data.location,
      decision: data.decision,
      reasons: data.reasons,
      expected_salary_sar: data.expected_salary_sar,
      request_id: data.request_id,
    });
    if (!rows[0]) {
      throw new Error("The selected application does not belong to this account");
    }
    return rows[0];
  });
