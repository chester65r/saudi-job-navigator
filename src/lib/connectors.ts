import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { ConnectorType } from "@/lib/app-data";
import { authMiddleware } from "@/lib/auth/middleware";
import { consumeConnectorRateLimit } from "@/lib/connector-rate-limit";
import { ensureDbReady, getSql } from "@/lib/db";

const gmailSchema = z
  .object({
    to: z.string().trim().email().max(200),
    subject: z.string().trim().min(1).max(180),
    body: z.string().trim().min(1).max(8000),
  })
  .strict();

const calendarSchema = z
  .object({
    summary: z.string().trim().min(1).max(140),
    description: z.string().trim().max(2000).default(""),
    start: z.string().datetime({ offset: true }),
    end: z.string().datetime({ offset: true }),
  })
  .strict()
  .refine(
    ({ start, end }) => Date.parse(end) > Date.parse(start),
    "Calendar end must be after its start",
  )
  .refine(
    ({ start, end }) => Date.parse(end) - Date.parse(start) <= 24 * 60 * 60 * 1000,
    "Calendar hold cannot exceed 24 hours",
  )
  .refine(
    ({ start }) => Date.parse(start) > Date.now() - 5 * 60 * 1000,
    "Calendar hold cannot be in the past",
  )
  .refine(
    ({ start }) => Date.parse(start) < Date.now() + 366 * 24 * 60 * 60 * 1000,
    "Calendar hold is too far in the future",
  );

async function allowConnectorRequest(userId: string, connector: "gmail" | "google_calendar") {
  await ensureDbReady();
  const sql = await getSql();
  return consumeConnectorRateLimit(sql, userId, connector, 10);
}

export const saveGmailDraft = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(gmailSchema)
  .handler(async ({ context, data }) => {
    if (!(await allowConnectorRequest(context.userId, "gmail"))) {
      return { ok: false as const, error: "Gmail draft limit reached; try again later" };
    }
    const { callTool } = await import("@/lib/app-data/client.server");
    const result = await callTool(
      "gmail_create_draft",
      { to: [data.to], subject: data.subject, body: data.body },
      { connectorType: ConnectorType.Gmail },
    );
    if (!result.ok) {
      return {
        ok: false as const,
        error: result.pending
          ? "Connect Gmail to this app before saving a draft"
          : "Could not save the Gmail draft",
      };
    }
    return { ok: true as const };
  });

export const holdFollowUp = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(calendarSchema)
  .handler(async ({ context, data }) => {
    if (!(await allowConnectorRequest(context.userId, "google_calendar"))) {
      return { ok: false as const, error: "Calendar hold limit reached; try again later" };
    }
    const { callTool } = await import("@/lib/app-data/client.server");
    const result = await callTool(
      "google_calendar_create_event",
      {
        summary: data.summary,
        description: data.description,
        start_time: data.start,
        end_time: data.end,
        timezone: "Asia/Riyadh",
        send_updates: "none",
      },
      { connectorType: ConnectorType.GoogleCalendar },
    );
    if (!result.ok) {
      return {
        ok: false as const,
        error: result.pending
          ? "Connect Google Calendar to this app before adding a hold"
          : "Could not add the calendar hold",
      };
    }
    return { ok: true as const };
  });
