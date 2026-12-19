// Status updates from any order, logistics or ticket system, through a records adapter.

import { z } from "zod";

import { bullets, fmt, table } from "../lib/format.js";
import { defineTool } from "../tool.js";
import type { StatusUpdate } from "../adapters/types.js";

const HOUR = 3_600_000;

export const getStatusUpdates = defineTool({
  name: "get_status_updates",
  title: "Get status updates",
  description:
    "Read status changes of records (orders, shipments, tickets) from a configured data source and summarise them: latest status per record, " +
    "counts by status, and records that have stalled. Works with any system that has an adapter; the built-in 'mock' adapter serves synthetic data. " +
    "Use it to answer 'where is X', 'what changed since Monday' or 'what is stuck'. Read-only.",
  readOnly: true,
  openWorld: true,
  input: {
    source: z.string().default("status_events").describe("Data source name from the config"),
    record_id: z.string().optional().describe("Only this record, for example one order id"),
    status: z.string().optional().describe("Only events with this status"),
    since: z.string().optional().describe("Only events on or after this date, YYYY-MM-DD or ISO datetime"),
    until: z.string().optional().describe("Only events on or before this date"),
    stalled_after_hours: z.number().positive().optional().describe("Flag records whose latest status is not final and is older than this many hours"),
    final_statuses: z
      .array(z.string())
      .default(["delivered", "returned", "cancelled", "completed", "closed", "resolved"])
      .describe("Statuses that end a record's journey; these never count as stalled"),
    as_of: z.string().optional().describe("Reference time for the stalled check. Defaults to the latest event in the result."),
    limit: z.number().int().min(1).max(500).default(30).describe("How many of the most recent events to list")
  },
  async run(args, ctx) {
    const { provider } = ctx.adapters.records(args.source);
    const updates = await provider.getStatusUpdates({ record_id: args.record_id, status: args.status, since: args.since, until: args.until });
    if (updates.length === 0) {
      return { markdown: "No status updates match those filters.", data: { events: 0, records: 0, latest: [], stalled: [], timeline: [] } };
    }

    const latest = new Map<string, StatusUpdate>();
    for (const update of updates) latest.set(update.record_id, update);

    const byStatus = new Map<string, number>();
    for (const update of latest.values()) byStatus.set(update.status, (byStatus.get(update.status) ?? 0) + 1);

    const reference = args.as_of ? new Date(args.as_of).getTime() : new Date(updates[updates.length - 1].occurred_at).getTime();
    const finals = new Set(args.final_statuses.map((status) => status.toLowerCase()));
    const stalled =
      args.stalled_after_hours === undefined
        ? []
        : [...latest.values()]
            .filter((update) => !finals.has(update.status.toLowerCase()))
            .map((update) => ({ ...update, hours_since_update: (reference - new Date(update.occurred_at).getTime()) / HOUR }))
            .filter((update) => update.hours_since_update >= (args.stalled_after_hours as number))
            .sort((a, b) => b.hours_since_update - a.hours_since_update);

    const timeline = updates.slice(-args.limit);
    const sections = [
      `**${updates.length} status updates across ${latest.size} records** (${provider.name} adapter, source '${args.source}').`,
      "",
      "Latest status per record:",
      table(
        ["Status", "Records"],
        [...byStatus.entries()].sort((a, b) => b[1] - a[1]).map(([status, count]) => [status, count])
      )
    ];
    if (args.stalled_after_hours !== undefined) {
      sections.push(
        "",
        `Stalled for ${args.stalled_after_hours}+ hours (as of ${new Date(reference).toISOString()}):`,
        bullets(
          stalled.slice(0, 20).map((item) => `${item.record_id}: ${item.status} for ${fmt(item.hours_since_update, 0)} h${item.location ? ` at ${item.location}` : ""}`),
          "None."
        )
      );
      if (stalled.length > 20) sections.push(`…and ${stalled.length - 20} more. Narrow the filters to see them.`);
    }
    sections.push(
      "",
      `Most recent ${timeline.length} events:`,
      table(
        ["Time", "Record", "Status", "Where", "Note"],
        timeline.map((update) => [update.occurred_at, update.record_id, update.status, update.location ?? "", update.note ?? ""])
      )
    );

    return {
      markdown: sections.join("\n"),
      data: {
        events: updates.length,
        records: latest.size,
        latest_status_counts: Object.fromEntries(byStatus),
        stalled,
        timeline
      }
    };
  }
});
