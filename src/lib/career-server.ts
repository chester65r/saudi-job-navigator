import { createServerFn } from "@tanstack/react-start";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import {
  deleteCareerApplication,
  listAllCareerApplications,
  listDeletedApplicationIds,
  loadCareerProfile,
  recordCareerEvaluation,
  upsertCareerApplication,
  upsertCareerProfile,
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
  source: z.string().trim().max(80).default(""),
  email: z.string().trim().max(200).default(""),
  phone: z.string().trim().max(60).default(""),
  notes: z.string().trim().max(1000).default(""),
  posted: z.string().trim().max(80).default(""),
});

const profileInputSchema = z
  .object({
    name: z.string().trim().max(100),
    phone: z.string().trim().max(60),
    email: z.string().trim().max(200),
    linkedin: z
      .string()
      .trim()
      .max(1024)
      .refine(isSafeExternalUrl, "Profile URL must be a valid HTTPS URL"),
    city: z.string().trim().max(100),
    cvSummary: z.string().trim().max(3000),
    dailyGoalTarget: z.number().int().min(1).max(25),
    recommendationLang: z.enum(["bilingual", "ar", "en"]),
    customRoles: z.array(z.string().trim().min(1).max(60)).max(25),
  })
  .strict();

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

/** Everything this account has stored: applications, deletions, and profile. */
export const loadCareerWorkspaceFn = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    await ensureDbReady();
    const sql = await getSql();
    const [applications, deletedIds, profile] = await Promise.all([
      listAllCareerApplications(sql, context.userId),
      listDeletedApplicationIds(sql, context.userId),
      loadCareerProfile(sql, context.userId),
    ]);
    // JSON columns are untyped here; the client validates every field it uses.
    return {
      applications,
      deletedIds,
      profile: profile && {
        value: JSON.stringify(profile.profile ?? {}),
        updated_at: profile.updated_at,
      },
    };
  });

export const deleteCareerApplicationFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ id: z.string().trim().min(1).max(128) }))
  .handler(async ({ context, data }) => {
    await ensureDbReady();
    await deleteCareerApplication(await getSql(), context.userId, data.id);
    return { ok: true as const };
  });

export const syncCareerProfileFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(profileInputSchema)
  .handler(async ({ context, data }) => {
    await ensureDbReady();
    const saved = await upsertCareerProfile(await getSql(), context.userId, data);
    return { updated_at: saved.updated_at };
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
      source: data.source,
      email: data.email,
      phone: data.phone,
      notes: data.notes,
      posted: data.posted,
    });
    if (!rows[0]) {
      throw new Error("The selected application was deleted or belongs to another account");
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
