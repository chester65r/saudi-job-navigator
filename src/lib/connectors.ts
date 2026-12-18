import { createServerFn } from "@tanstack/react-start";
import { ConnectorType } from "@/lib/app-data";

function clean(value: unknown, max: number) {
  return String(value ?? "").trim().slice(0, max);
}

export const saveGmailDraft = createServerFn({ method: "POST" })
  .validator((input: { to?: string; subject?: string; body?: string }) => ({
    to: clean(input?.to, 200),
    subject: clean(input?.subject, 180),
    body: clean(input?.body, 8000),
  }))
  .handler(async ({ data }) => {
    if (!data.to.includes("@") || !data.subject || !data.body) {
      return { ok: false as const, error: "Add a recipient email on this role first" };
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
          ? "Gmail is connected to your account, not to this preview yet"
          : "Could not save the Gmail draft",
      };
    }
    return { ok: true as const };
  });

export const holdFollowUp = createServerFn({ method: "POST" })
  .validator((input: { summary?: string; description?: string; start?: string; end?: string }) => ({
    summary: clean(input?.summary, 140),
    description: clean(input?.description, 2000),
    start: clean(input?.start, 40),
    end: clean(input?.end, 40),
  }))
  .handler(async ({ data }) => {
    if (!data.summary || !data.start || !data.end) {
      return { ok: false as const, error: "Missing follow-up time" };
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
          ? "Calendar is connected to your account, not to this preview yet"
          : "Could not add the calendar hold",
      };
    }
    return { ok: true as const };
  });
