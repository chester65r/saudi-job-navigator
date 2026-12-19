import type { Sql } from "./db";

export type CareerApplicationRecord = {
  id: string;
  user_id: string;
  company: string;
  role: string;
  city: string;
  url: string;
  status: string;
  steps: Record<string, boolean>;
  created_at?: string;
  updated_at?: string;
};

export type CareerEvaluationRecord = {
  id: string;
  user_id: string;
  application_id: string | null;
  company: string;
  role: string;
  location: string;
  decision: string;
  reasons: string[];
  expected_salary_sar: number | null;
  request_id: string;
  created_at?: string;
};

export async function upsertCareerApplication(
  sql: Sql,
  app: Omit<CareerApplicationRecord, "created_at" | "updated_at">,
): Promise<CareerApplicationRecord[]> {
  return sql.query<CareerApplicationRecord>(
    `INSERT INTO career_applications (id, user_id, company, role, city, url, status, steps, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, NOW())
     ON CONFLICT (id) DO UPDATE SET
       company = EXCLUDED.company,
       role = EXCLUDED.role,
       city = EXCLUDED.city,
       url = EXCLUDED.url,
       status = EXCLUDED.status,
       steps = EXCLUDED.steps,
       updated_at = NOW()
     WHERE career_applications.user_id = EXCLUDED.user_id
     RETURNING id, user_id, company, role, city, url, status, steps, created_at, updated_at`,
    [
      app.id,
      app.user_id,
      app.company,
      app.role,
      app.city,
      app.url,
      app.status,
      JSON.stringify(app.steps ?? {}),
    ],
  );
}

export async function listCareerApplications(
  sql: Sql,
  userId: string,
  limit = 100,
): Promise<CareerApplicationRecord[]> {
  const safeLimit = Math.max(1, Math.min(200, Math.trunc(limit)));
  return sql.query<CareerApplicationRecord>(
    `SELECT id, user_id, company, role, city, url, status, steps, created_at, updated_at
     FROM career_applications
     WHERE user_id = $1
     ORDER BY updated_at DESC
     LIMIT $2`,
    [userId, safeLimit],
  );
}

export async function recordCareerEvaluation(
  sql: Sql,
  evaluation: Omit<CareerEvaluationRecord, "created_at">,
): Promise<CareerEvaluationRecord[]> {
  return sql.query<CareerEvaluationRecord>(
    `INSERT INTO career_evaluations
       (id, user_id, application_id, company, role, location, decision, reasons, expected_salary_sar, request_id)
     SELECT $1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10
     WHERE $3::text IS NULL OR EXISTS (
       SELECT 1 FROM career_applications
       WHERE id = $3 AND user_id = $2
     )
     RETURNING id, user_id, application_id, company, role, location, decision, reasons, expected_salary_sar, request_id, created_at`,
    [
      evaluation.id,
      evaluation.user_id,
      evaluation.application_id,
      evaluation.company,
      evaluation.role,
      evaluation.location,
      evaluation.decision,
      JSON.stringify(evaluation.reasons ?? []),
      evaluation.expected_salary_sar,
      evaluation.request_id,
    ],
  );
}
