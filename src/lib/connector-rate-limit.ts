import type { Sql } from "@/lib/db";

const CONNECTORS = new Set([
  "gmail",
  "google_calendar",
  "assist",
  "analysis",
  "live_jobs",
  "listing",
  "chimera",
  "chimera_health",
]);

/**
 * Atomically consume one request from a user's one-hour connector allowance.
 * Returns false when the limit has been reached. The database row lock makes
 * this safe across concurrent requests and serverless instances.
 */
export async function consumeConnectorRateLimit(
  sql: Sql,
  userId: string,
  connector: string,
  limit = 10,
): Promise<boolean> {
  if (!userId || userId.length > 128 || !CONNECTORS.has(connector)) {
    throw new Error("Invalid connector rate-limit identity");
  }
  const safeLimit = Math.max(1, Math.min(100, Math.trunc(limit)));
  const rows = await sql.query<{ request_count: number }>(
    `INSERT INTO connector_rate_limits
       (user_id, connector, window_started_at, request_count)
     VALUES ($1, $2, NOW(), 1)
     ON CONFLICT (user_id, connector) DO UPDATE SET
       window_started_at = CASE
         WHEN connector_rate_limits.window_started_at <= NOW() - INTERVAL '1 hour'
         THEN NOW() ELSE connector_rate_limits.window_started_at END,
       request_count = CASE
         WHEN connector_rate_limits.window_started_at <= NOW() - INTERVAL '1 hour'
         THEN 1 ELSE connector_rate_limits.request_count + 1 END
     WHERE connector_rate_limits.window_started_at <= NOW() - INTERVAL '1 hour'
        OR connector_rate_limits.request_count < $3
     RETURNING request_count`,
    [userId, connector, safeLimit],
  );
  return rows.length === 1;
}
