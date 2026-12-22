import { consumeConnectorRateLimit } from "@/lib/connector-rate-limit";
import { ensureDbReady, getSql } from "@/lib/db";

/** Server-only boundary shared by authenticated external-service functions. */
export async function allowServiceRequest(
  userId: string,
  service: string,
  limit: number,
): Promise<boolean> {
  await ensureDbReady();
  const sql = await getSql();
  return consumeConnectorRateLimit(sql, userId, service, limit);
}
