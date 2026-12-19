// Tracker adapters. `mock` keeps tickets in memory. Jira, Linear and Notion call the vendors'
// public REST or GraphQL APIs with credentials taken from environment variables only.

import type { AdapterEnvironment, Ticket, TrackerAdapter, TrackerAdapterFactory, TrackerResult } from "./types.js";

function describe(ticket: Ticket): string {
  const criteria = ticket.acceptance_criteria.length > 0 ? `\n\nAcceptance criteria:\n- ${ticket.acceptance_criteria.join("\n- ")}` : "";
  return `${ticket.description}${criteria}`;
}

function requireEnv(environment: AdapterEnvironment, names: string[], adapter: string): Record<string, string> {
  const missing = names.filter((name) => !environment.env[name]);
  if (missing.length > 0) {
    throw new Error(`The ${adapter} adapter needs these environment variables: ${missing.join(", ")}.`);
  }
  return Object.fromEntries(names.map((name) => [name, environment.env[name] as string]));
}

async function postJson(
  environment: AdapterEnvironment,
  url: string,
  headers: Record<string, string>,
  body: unknown
): Promise<{ ok: boolean; status: number; json: Record<string, unknown>; text: string }> {
  const response = await environment.fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body)
  });
  const text = await response.text().catch(() => "");
  let json: Record<string, unknown> = {};
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    // Non-JSON error bodies are reported through `text`.
  }
  return { ok: response.ok, status: response.status, json, text };
}

function failure(ticket: Ticket, status: number, text: string): TrackerResult {
  return { ticket_id: ticket.id, ok: false, detail: `Request failed (${status}): ${text.slice(0, 200)}` };
}

export class MockTracker implements TrackerAdapter {
  readonly name = "mock";
  readonly created: Ticket[] = [];

  async createTickets(tickets: Ticket[]): Promise<TrackerResult[]> {
    return tickets.map((ticket) => {
      this.created.push(ticket);
      return { ticket_id: ticket.id, ok: true, external_id: `MOCK-${this.created.length}`, detail: "Stored in memory by the mock tracker" };
    });
  }
}

class JiraTracker implements TrackerAdapter {
  readonly name = "jira";
  constructor(private readonly environment: AdapterEnvironment, private readonly options: Record<string, unknown>) {}

  async createTickets(tickets: Ticket[]): Promise<TrackerResult[]> {
    const vars = requireEnv(this.environment, ["JIRA_BASE_URL", "JIRA_EMAIL", "JIRA_API_TOKEN", "JIRA_PROJECT_KEY"], "jira");
    const base = vars.JIRA_BASE_URL.replace(/\/$/, "");
    const auth = Buffer.from(`${vars.JIRA_EMAIL}:${vars.JIRA_API_TOKEN}`).toString("base64");
    const issueType = typeof this.options.issue_type === "string" ? this.options.issue_type : "Task";
    const results: TrackerResult[] = [];
    for (const ticket of tickets) {
      const response = await postJson(this.environment, `${base}/rest/api/3/issue`, { Authorization: `Basic ${auth}` }, {
        fields: {
          project: { key: vars.JIRA_PROJECT_KEY },
          summary: ticket.title,
          description: {
            type: "doc",
            version: 1,
            content: [{ type: "paragraph", content: [{ type: "text", text: describe(ticket) }] }]
          },
          issuetype: { name: issueType },
          labels: ticket.labels ?? [],
          ...(ticket.due_date ? { duedate: ticket.due_date } : {})
        }
      });
      if (!response.ok) {
        results.push(failure(ticket, response.status, response.text));
        continue;
      }
      const key = String(response.json.key ?? "");
      results.push({ ticket_id: ticket.id, ok: true, external_id: key, url: key ? `${base}/browse/${key}` : undefined, detail: "Created" });
    }
    return results;
  }
}

class LinearTracker implements TrackerAdapter {
  readonly name = "linear";
  constructor(private readonly environment: AdapterEnvironment) {}

  async createTickets(tickets: Ticket[]): Promise<TrackerResult[]> {
    const vars = requireEnv(this.environment, ["LINEAR_API_KEY", "LINEAR_TEAM_ID"], "linear");
    const results: TrackerResult[] = [];
    for (const ticket of tickets) {
      const response = await postJson(this.environment, "https://api.linear.app/graphql", { Authorization: vars.LINEAR_API_KEY }, {
        query: "mutation IssueCreate($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { identifier url } } }",
        variables: {
          input: {
            teamId: vars.LINEAR_TEAM_ID,
            title: ticket.title,
            description: describe(ticket),
            ...(ticket.due_date ? { dueDate: ticket.due_date } : {})
          }
        }
      });
      const errors = response.json.errors;
      if (!response.ok || errors) {
        results.push(failure(ticket, response.status, errors ? JSON.stringify(errors) : response.text));
        continue;
      }
      const issue = ((response.json.data as Record<string, unknown> | undefined)?.issueCreate as Record<string, unknown> | undefined)?.issue as
        | Record<string, unknown>
        | undefined;
      results.push({
        ticket_id: ticket.id,
        ok: true,
        external_id: issue?.identifier ? String(issue.identifier) : undefined,
        url: issue?.url ? String(issue.url) : undefined,
        detail: "Created"
      });
    }
    return results;
  }
}

class NotionTracker implements TrackerAdapter {
  readonly name = "notion";
  constructor(private readonly environment: AdapterEnvironment, private readonly options: Record<string, unknown>) {}

  async createTickets(tickets: Ticket[]): Promise<TrackerResult[]> {
    const vars = requireEnv(this.environment, ["NOTION_API_KEY", "NOTION_DATABASE_ID"], "notion");
    // Property names differ per database, so they are configurable under trackers.<name>.options.properties.
    const names = { title: "Name", owner: "Owner", due_date: "Due Date", ticket_id: "Ticket ID", ...((this.options.properties as object) ?? {}) };
    const results: TrackerResult[] = [];
    for (const ticket of tickets) {
      const response = await postJson(
        this.environment,
        "https://api.notion.com/v1/pages",
        { Authorization: `Bearer ${vars.NOTION_API_KEY}`, "Notion-Version": "2022-06-28" },
        {
          parent: { database_id: vars.NOTION_DATABASE_ID },
          properties: {
            [names.title]: { title: [{ text: { content: ticket.title } }] },
            [names.owner]: { rich_text: [{ text: { content: ticket.owner } }] },
            [names.ticket_id]: { rich_text: [{ text: { content: ticket.id } }] },
            ...(ticket.due_date ? { [names.due_date]: { date: { start: ticket.due_date } } } : {})
          },
          children: [{ object: "block", type: "paragraph", paragraph: { rich_text: [{ type: "text", text: { content: describe(ticket).slice(0, 1900) } }] } }]
        }
      );
      if (!response.ok) {
        results.push(failure(ticket, response.status, response.text));
        continue;
      }
      results.push({
        ticket_id: ticket.id,
        ok: true,
        external_id: response.json.id ? String(response.json.id) : undefined,
        url: response.json.url ? String(response.json.url) : undefined,
        detail: "Created"
      });
    }
    return results;
  }
}

export const trackerFactories: Record<string, TrackerAdapterFactory> = {
  mock: () => new MockTracker(),
  jira: (options, environment) => new JiraTracker(environment, options),
  linear: (_options, environment) => new LinearTracker(environment),
  notion: (options, environment) => new NotionTracker(environment, options)
};
