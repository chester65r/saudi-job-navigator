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
  source: string;
  email: string;
  phone: string;
  notes: string;
  posted: string;
  created_at?: string;
  updated_at?: string;
};

export type CareerProfileRecord = {
  profile: Record<string, unknown>;
  updated_at: string;
};

const APPLICATION_COLUMNS =
  "id, user_id, company, role, city, url, status, steps, source, email, phone, notes, posted, created_at, updated_at";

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
    `INSERT INTO career_applications (id, user_id, company, role, city, url, status, steps, source, email, phone, notes, posted, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11, $12, $13, NOW())
     ON CONFLICT (id) DO UPDATE SET
       company = EXCLUDED.company,
       role = EXCLUDED.role,
       city = EXCLUDED.city,
       url = EXCLUDED.url,
       status = EXCLUDED.status,
       steps = EXCLUDED.steps,
       source = EXCLUDED.source,
       email = EXCLUDED.email,
       phone = EXCLUDED.phone,
       notes = EXCLUDED.notes,
       posted = EXCLUDED.posted,
       updated_at = NOW()
     WHERE career_applications.user_id = EXCLUDED.user_id
       AND career_applications.deleted_at IS NULL
     RETURNING ${APPLICATION_COLUMNS}`,
    [
      app.id,
      app.user_id,
      app.company,
      app.role,
      app.city,
      app.url,
      app.status,
      JSON.stringify(app.steps ?? {}),
      app.source ?? "",
      app.email ?? "",
      app.phone ?? "",
      app.notes ?? "",
      app.posted ?? "",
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
    `SELECT ${APPLICATION_COLUMNS}
     FROM career_applications
     WHERE user_id = $1 AND deleted_at IS NULL
     ORDER BY updated_at DESC, id
     LIMIT $2`,
    [userId, safeLimit],
  );
}

/**
 * Every active application. One statement reads one snapshot, so an edit or
 * deletion made meanwhile cannot make another row disappear, as paging could.
 */
export async function listAllCareerApplications(
  sql: Sql,
  userId: string,
  maxRows = 2_000,
): Promise<CareerApplicationRecord[]> {
  return sql.query<CareerApplicationRecord>(
    `SELECT ${APPLICATION_COLUMNS}
     FROM career_applications
     WHERE user_id = $1 AND deleted_at IS NULL
     ORDER BY updated_at DESC, id
     LIMIT $2`,
    [userId, maxRows],
  );
}

/** Ids deleted by this account, so other devices can drop their local copies. */
export async function listDeletedApplicationIds(sql: Sql, userId: string): Promise<string[]> {
  const rows = await sql.query<{ id: string }>(
    "SELECT id FROM career_applications WHERE user_id = $1 AND deleted_at IS NOT NULL",
    [userId],
  );
  return rows.map((row) => row.id);
}

/**
 * Erase one owned application and its evaluations, leaving only a tombstone.
 * The tombstone is written even when no row exists yet, so an upload that was
 * still in flight when the user deleted it cannot bring the entry back.
 */
export async function deleteCareerApplication(
  sql: Sql,
  userId: string,
  id: string,
): Promise<void> {
  await sql.query(
    `WITH erased AS (
       INSERT INTO career_applications (id, user_id, company, role, status, deleted_at)
       VALUES ($1, $2, '', '', 'deleted', NOW())
       ON CONFLICT (id) DO UPDATE SET
         company = '', role = '', city = '', url = '', status = 'deleted', steps = '{}'::jsonb,
         source = '', email = '', phone = '', notes = '', posted = '',
         deleted_at = COALESCE(career_applications.deleted_at, NOW()), updated_at = NOW()
       WHERE career_applications.user_id = EXCLUDED.user_id
       RETURNING id
     )
     DELETE FROM career_evaluations
     WHERE user_id = $2 AND application_id IN (SELECT id FROM erased)`,
    [id, userId],
  );
}

export async function loadCareerProfile(
  sql: Sql,
  userId: string,
): Promise<CareerProfileRecord | null> {
  const rows = await sql.query<CareerProfileRecord>(
    "SELECT profile, updated_at FROM career_profiles WHERE user_id = $1",
    [userId],
  );
  return rows[0] ?? null;
}

export async function upsertCareerProfile(
  sql: Sql,
  userId: string,
  profile: Record<string, unknown>,
): Promise<CareerProfileRecord> {
  const rows = await sql.query<CareerProfileRecord>(
    `INSERT INTO career_profiles (user_id, profile, updated_at)
     VALUES ($1, $2::jsonb, NOW())
     ON CONFLICT (user_id) DO UPDATE SET profile = EXCLUDED.profile, updated_at = NOW()
     RETURNING profile, updated_at`,
    [userId, JSON.stringify(profile)],
  );
  return rows[0];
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
       WHERE id = $3 AND user_id = $2 AND deleted_at IS NULL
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
