// Tickets: build them from a list or a document, lint them, and send them to a tracker through an adapter.

import { z } from "zod";

import type { Ticket } from "../adapters/types.js";
import { bullets, table, truncate } from "../lib/format.js";
import { defineTool } from "../tool.js";

const VAGUE_START = /^(improve|fix|update|handle|support|enhance|optimi[sz]e|refactor|misc|stuff|various)\b/i;

function extractItems(document: string): string[] {
  const lines = document.split("\n");
  const wanted = /requirement|scope|user stor|functional|what we will build|solution/i;
  const collected: string[] = [];
  const all: string[] = [];
  let inWanted = false;
  for (const line of lines) {
    const heading = line.match(/^\s*#{1,6}\s+(.*)$/);
    if (heading) {
      inWanted = wanted.test(heading[1]) && !/non-goal|out of scope/i.test(heading[1]);
      continue;
    }
    const bullet = line.match(/^\s*(?:[-*]|\d+[.)])\s+(.*)$/);
    if (!bullet || bullet[1].trim().length < 5) continue;
    all.push(bullet[1].trim());
    if (inWanted) collected.push(bullet[1].trim());
  }
  return [...new Set(collected.length > 0 ? collected : all)].slice(0, 30);
}

function prefixFrom(name: string): string {
  const letters = name
    .split(/\s+/)
    .map((word) => word[0])
    .filter((char) => char && /[A-Za-z0-9]/.test(char))
    .join("")
    .toUpperCase();
  return letters.slice(0, 5) || "PM";
}

export const createTickets = defineTool({
  name: "create_tickets",
  title: "Create tickets",
  description:
    "Build sprint-ready tickets from a list of work items, or from the requirement bullets of a PRD, and lint them. Each ticket gets an id, an owner (assigned in rotation " +
    "when you pass owners) and a due date spread across the sprint. The lint flags tickets with no acceptance criteria, vague titles and no owner; it never invents " +
    "acceptance criteria. Nothing is sent anywhere: pass the returned tickets to sync_tickets when they are ready. Read-only.",
  readOnly: true,
  input: {
    project_name: z.string(),
    items: z
      .array(
        z.object({
          title: z.string(),
          description: z.string().optional(),
          acceptance_criteria: z.array(z.string()).optional(),
          owner: z.string().optional(),
          estimate: z.number().positive().optional().describe("Story points or days")
        })
      )
      .optional(),
    source_document: z.string().optional().describe("A PRD in markdown. Bullets under requirement, scope or user story headings become tickets."),
    owners: z.array(z.string()).optional().describe("Assigned in rotation to tickets without an owner"),
    ticket_prefix: z.string().optional(),
    start_date: z.string().optional().describe("Sprint start, YYYY-MM-DD"),
    sprint_length_days: z.number().int().min(1).max(60).default(14),
    labels: z.array(z.string()).optional()
  },
  run(args, ctx) {
    const items = args.items && args.items.length > 0 ? args.items : args.source_document ? extractItems(args.source_document).map((title) => ({ title })) : [];
    if (items.length === 0) {
      throw new Error("No work items found. Pass 'items', or a 'source_document' with bullet points under a Requirements or Scope heading.");
    }
    const prefix = (args.ticket_prefix ?? prefixFrom(args.project_name)).replace(/[^A-Za-z0-9]/g, "").toUpperCase() || "PM";
    const start = args.start_date ? new Date(args.start_date) : ctx.now();
    if (Number.isNaN(start.getTime())) throw new Error("start_date must be a date in the form YYYY-MM-DD.");

    const lint: string[] = [];
    const tickets: Ticket[] = items.map((item: { title: string; description?: string; acceptance_criteria?: string[]; owner?: string; estimate?: number }, index) => {
      const id = `${prefix}-${String(index + 1).padStart(3, "0")}`;
      const owner = item.owner ?? (args.owners && args.owners.length > 0 ? args.owners[index % args.owners.length] : "unassigned");
      const due = new Date(start.getTime() + Math.ceil(((index + 1) / items.length) * args.sprint_length_days) * 86_400_000);
      const criteria = item.acceptance_criteria ?? [];
      if (criteria.length === 0) lint.push(`${id}: no acceptance criteria. Add how you will know it is done.`);
      if (item.title.trim().split(/\s+/).length < 3 || VAGUE_START.test(item.title.trim())) lint.push(`${id}: title "${truncate(item.title, 60)}" is vague. Say what changes and for whom.`);
      if (owner === "unassigned") lint.push(`${id}: no owner.`);
      return {
        id,
        title: item.title.trim(),
        description: item.description?.trim() || `Part of ${args.project_name}.`,
        owner,
        due_date: due.toISOString().slice(0, 10),
        estimate: item.estimate,
        acceptance_criteria: criteria,
        labels: args.labels
      };
    });

    const markdown = [
      `**${tickets.length} tickets for ${args.project_name}; ${lint.length} lint finding${lint.length === 1 ? "" : "s"}.**`,
      "",
      table(
        ["Id", "Title", "Owner", "Due", "Acceptance criteria"],
        tickets.map((ticket) => [ticket.id, truncate(ticket.title, 70), ticket.owner, ticket.due_date ?? "", ticket.acceptance_criteria.length])
      ),
      "",
      "Fix before sending to a tracker:",
      bullets(lint, "Nothing to fix."),
      "",
      "To send them, call sync_tickets with these tickets. It runs as a dry run unless you set dry_run to false."
    ].join("\n");

    return { markdown, data: { project_name: args.project_name, tickets, lint } };
  }
});

const ticketSchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string(),
  owner: z.string().default("unassigned"),
  due_date: z.string().optional(),
  estimate: z.number().optional(),
  acceptance_criteria: z.array(z.string()).default([]),
  labels: z.array(z.string()).optional()
});

export const syncTickets = defineTool({
  name: "sync_tickets",
  title: "Sync tickets to a tracker",
  description:
    "Create tickets in an issue tracker through the configured adapter (mock, jira, linear, notion, or your own). Runs as a dry run by default and only shows what would " +
    "be sent. Set dry_run to false only after the user has confirmed they want real tickets created; that call writes to an external system and cannot be undone from here. " +
    "Optionally posts a summary to the configured webhook.",
  readOnly: false,
  openWorld: true,
  context: (config) => `Trackers in this configuration: ${Object.keys(config.trackers).join(", ") || "none"} (default: ${config.default_tracker}).`,
  input: {
    tickets: z.array(ticketSchema).min(1).describe("Tickets as returned by create_tickets"),
    tracker: z.string().optional().describe("Tracker name from the config. Defaults to default_tracker."),
    dry_run: z.boolean().default(true),
    notify: z.boolean().default(false).describe("Also post a summary to the webhook in PMCOWORK_WEBHOOK_URL")
  },
  async run(args, ctx) {
    const trackerName = args.tracker ?? ctx.config.default_tracker;
    const tickets = args.tickets as Ticket[];
    if (args.dry_run) {
      // Resolving the adapter proves the tracker name is valid without calling it.
      const adapter = ctx.adapters.tracker(trackerName);
      return {
        markdown: [
          `**Dry run: ${tickets.length} tickets would be created in '${trackerName}' (${adapter.name} adapter). Nothing was sent.**`,
          "",
          table(["Id", "Title", "Owner", "Due"], tickets.map((ticket) => [ticket.id, truncate(ticket.title, 70), ticket.owner, ticket.due_date ?? ""])),
          "",
          "To create them for real, confirm with the user and call again with dry_run set to false."
        ].join("\n"),
        data: { dry_run: true, tracker: trackerName, adapter: adapter.name, would_create: tickets.length }
      };
    }

    const adapter = ctx.adapters.tracker(trackerName);
    const results = await adapter.createTickets(tickets);
    const failed = results.filter((result) => !result.ok);
    let notification: { ok: boolean; detail: string } | null = null;
    if (args.notify) {
      try {
        notification = await ctx.adapters.notifier().notify({
          title: `${results.length - failed.length} tickets created in ${trackerName}`,
          text: tickets.slice(0, 10).map((ticket) => `${ticket.id} ${ticket.title} (${ticket.owner})`).join("\n")
        });
      } catch (error) {
        notification = { ok: false, detail: error instanceof Error ? error.message : String(error) };
      }
    }

    const markdown = [
      `**${results.length - failed.length} of ${results.length} tickets created in '${trackerName}' (${adapter.name} adapter).**` + (failed.length > 0 ? ` ${failed.length} failed.` : ""),
      "",
      table(["Ticket", "Result", "Tracker id", "Detail"], results.map((result) => [result.ticket_id, result.ok ? "created" : "FAILED", result.external_id ?? "", result.url ?? result.detail])),
      ...(notification ? ["", `Notification: ${notification.ok ? "sent" : `not sent (${notification.detail})`}.`] : [])
    ].join("\n");

    return { markdown, data: { dry_run: false, tracker: trackerName, adapter: adapter.name, results, notification } };
  }
});
