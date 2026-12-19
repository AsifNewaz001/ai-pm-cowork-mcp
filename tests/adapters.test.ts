import assert from "node:assert/strict";
import test from "node:test";

import { registerRecordsAdapter } from "../src/adapters/index.js";
import { setup } from "./helpers.js";

interface Captured {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

/** A stand-in for fetch that records every request and answers from a script. No network is touched. */
function fakeFetch(respond: (url: string) => { status?: number; json: unknown }): { fetch: typeof fetch; calls: Captured[] } {
  const calls: Captured[] = [];
  const fetchImpl = (async (input: unknown, init?: { headers?: Record<string, string>; body?: string }) => {
    const url = String(input);
    calls.push({ url, headers: init?.headers ?? {}, body: init?.body ? (JSON.parse(init.body) as Record<string, unknown>) : {} });
    const answer = respond(url);
    return new Response(JSON.stringify(answer.json), { status: answer.status ?? 200 });
  }) as unknown as typeof fetch;
  return { fetch: fetchImpl, calls };
}

const PRD = "# PRD\n## Requirements\n- Show each payout with its state and expected date\n- Fix stuff\n## Non-goals\n- Change the payout schedule\n";

test("create_tickets builds tickets from a PRD and lints them without inventing criteria", async () => {
  const { call } = setup();
  const result = await call("create_tickets", { project_name: "Payout Status", source_document: PRD, start_date: "2026-04-01" });
  assert.deepEqual(result.data.tickets.map((ticket: { id: string; due_date: string }) => [ticket.id, ticket.due_date]), [["PS-001", "2026-04-08"], ["PS-002", "2026-04-15"]]);
  assert.deepEqual(result.data.tickets[0].acceptance_criteria, []);
  assert.equal(result.data.lint.filter((line: string) => /no acceptance criteria/.test(line)).length, 2);
  assert.ok(result.data.lint.some((line: string) => /PS-002: title "Fix stuff" is vague/.test(line)));
  const explicit = await call("create_tickets", {
    project_name: "Payout Status",
    owners: ["Ana", "Ben"],
    items: [{ title: "Show payout state on the dashboard", acceptance_criteria: ["State matches the ledger"] }, { title: "Email sellers when a payout fails", acceptance_criteria: ["Sent within an hour"] }, { title: "Add expected date to each payout", acceptance_criteria: ["Date shown"] }]
  });
  assert.deepEqual(explicit.data.tickets.map((ticket: { owner: string }) => ticket.owner), ["Ana", "Ben", "Ana"]);
  assert.deepEqual(explicit.data.lint, []);
  await assert.rejects(call("create_tickets", { project_name: "x" }), /No work items found/);
});

test("sync_tickets is a dry run unless told otherwise", async () => {
  const { call } = setup();
  const { data } = await call("create_tickets", { project_name: "Payout Status", source_document: PRD });
  const dry = await call("sync_tickets", { tickets: data.tickets });
  assert.deepEqual([dry.data.dry_run, dry.data.would_create, dry.data.adapter], [true, 2, "mock"]);
  const live = await call("sync_tickets", { tickets: data.tickets, dry_run: false });
  assert.deepEqual(live.data.results.map((result: { external_id: string }) => result.external_id), ["MOCK-1", "MOCK-2"]);
  await assert.rejects(call("sync_tickets", { tickets: data.tickets, tracker: "trello" }), /Unknown tracker 'trello'/);
});

const TICKET = { id: "PS-001", title: "Show payout state", description: "Part of Payout Status.", owner: "Ana", due_date: "2026-04-08", acceptance_criteria: ["State matches the ledger"] };

test("jira adapter sends the documented request and reports the created issue", async () => {
  const fake = fakeFetch(() => ({ status: 201, json: { key: "PAY-7" } }));
  const { call } = setup({
    config: { trackers: { jira: { adapter: "jira", options: { issue_type: "Story" } } }, default_tracker: "jira" },
    env: { JIRA_BASE_URL: "https://tracker.example.test/", JIRA_EMAIL: "pm@example.test", JIRA_API_TOKEN: "not-a-real-token", JIRA_PROJECT_KEY: "PAY" },
    fetch: fake.fetch
  });
  const result = await call("sync_tickets", { tickets: [TICKET], dry_run: false });
  assert.equal(fake.calls[0].url, "https://tracker.example.test/rest/api/3/issue");
  assert.equal(fake.calls[0].headers.Authorization, `Basic ${Buffer.from("pm@example.test:not-a-real-token").toString("base64")}`);
  const fields = fake.calls[0].body.fields as Record<string, any>;
  assert.deepEqual([fields.project.key, fields.summary, fields.issuetype.name, fields.duedate], ["PAY", "Show payout state", "Story", "2026-04-08"]);
  assert.match(fields.description.content[0].content[0].text, /Acceptance criteria:\n- State matches the ledger/);
  assert.deepEqual(result.data.results[0], { ticket_id: "PS-001", ok: true, external_id: "PAY-7", url: "https://tracker.example.test/browse/PAY-7", detail: "Created" });
});

test("tracker adapters report failures and missing credentials instead of hiding them", async () => {
  const fake = fakeFetch(() => ({ status: 403, json: { error: "forbidden" } }));
  const env = { JIRA_BASE_URL: "https://tracker.example.test", JIRA_EMAIL: "pm@example.test", JIRA_API_TOKEN: "not-a-real-token", JIRA_PROJECT_KEY: "PAY" };
  const config = { trackers: { jira: { adapter: "jira" } }, default_tracker: "jira" };
  const refused = await setup({ config, env, fetch: fake.fetch }).call("sync_tickets", { tickets: [TICKET], dry_run: false });
  assert.equal(refused.data.results[0].ok, false);
  assert.match(refused.data.results[0].detail, /Request failed \(403\)/);
  assert.match(refused.markdown, /0 of 1 tickets created/);
  await assert.rejects(setup({ config, env: {}, fetch: fake.fetch }).call("sync_tickets", { tickets: [TICKET], dry_run: false }), /needs these environment variables: JIRA_BASE_URL, JIRA_EMAIL, JIRA_API_TOKEN, JIRA_PROJECT_KEY/);
});

test("linear and notion adapters send well-formed requests", async () => {
  const linear = fakeFetch(() => ({ json: { data: { issueCreate: { success: true, issue: { identifier: "ENG-12", url: "https://tracker.example.test/ENG-12" } } } } }));
  const linearResult = await setup({ config: { trackers: { linear: { adapter: "linear" } }, default_tracker: "linear" }, env: { LINEAR_API_KEY: "not-a-real-key", LINEAR_TEAM_ID: "team-1" }, fetch: linear.fetch }).call("sync_tickets", { tickets: [TICKET], dry_run: false });
  assert.equal(linear.calls[0].url, "https://api.linear.app/graphql");
  assert.equal(linear.calls[0].headers.Authorization, "not-a-real-key");
  assert.deepEqual((linear.calls[0].body.variables as any).input, { teamId: "team-1", title: "Show payout state", description: "Part of Payout Status.\n\nAcceptance criteria:\n- State matches the ledger", dueDate: "2026-04-08" });
  assert.equal(linearResult.data.results[0].external_id, "ENG-12");

  const notion = fakeFetch(() => ({ json: { id: "page-1", url: "https://tracker.example.test/page-1" } }));
  const notionResult = await setup({
    config: { trackers: { notion: { adapter: "notion", options: { properties: { title: "Task" } } } }, default_tracker: "notion" },
    env: { NOTION_API_KEY: "not-a-real-key", NOTION_DATABASE_ID: "db-1" },
    fetch: notion.fetch
  }).call("sync_tickets", { tickets: [TICKET], dry_run: false });
  assert.equal(notion.calls[0].url, "https://api.notion.com/v1/pages");
  assert.equal(notion.calls[0].headers.Authorization, "Bearer not-a-real-key");
  const body = notion.calls[0].body as Record<string, any>;
  assert.equal(body.parent.database_id, "db-1");
  assert.equal(body.properties.Task.title[0].text.content, "Show payout state");
  assert.equal(body.properties["Due Date"].date.start, "2026-04-08");
  assert.equal(notionResult.data.results[0].url, "https://tracker.example.test/page-1");
});

test("sync_tickets can notify a webhook, and says so when it cannot", async () => {
  const fake = fakeFetch(() => ({ json: {} }));
  const sent = await setup({ env: { PMCOWORK_WEBHOOK_URL: "https://hooks.example.test/abc" }, fetch: fake.fetch }).call("sync_tickets", { tickets: [TICKET], dry_run: false, notify: true });
  assert.equal(fake.calls[0].url, "https://hooks.example.test/abc");
  assert.match(String(fake.calls[0].body.text), /1 tickets created in mock/);
  assert.equal(sent.data.notification.ok, true);
  const unset = await setup().call("sync_tickets", { tickets: [TICKET], dry_run: false, notify: true });
  assert.deepEqual(unset.data.notification, { ok: false, detail: "Set PMCOWORK_WEBHOOK_URL to send notifications." });
});

test("the file records adapter reads a folder next to the config and honours date bounds", async () => {
  const { context, call } = setup({
    config: { data_sources: { visits: { adapter: "file", options: { dir: "./records", date_fields: { visits: "day" } } } } },
    files: { "records/visits.csv": "id,day\n1,2026-03-01\n2,2026-03-15\n3,2026-04-02\n", "records/extra.json": '[{"id": 9}]' }
  });
  const { provider, entity } = context.adapters.records("visits");
  assert.deepEqual([provider.name, entity], ["file", "visits"]);
  assert.deepEqual(await provider.listEntities(), ["extra", "visits"]);
  assert.deepEqual((await provider.listRecords({ entity, since: "2026-03-10", until: "2026-03-31" })).map((row) => row.id), ["2"]);
  assert.deepEqual(await provider.listRecords({ entity: "extra" }), [{ id: 9 }]);
  await assert.rejects(provider.listRecords({ entity: "invoices" }), /Entity 'invoices' not found/);
  const counted = await call("check_reported_numbers", { source: "visits", claims: [{ label: "visits", reported: 3, definition: { aggregation: "count" } }] });
  assert.equal(counted.data.results[0].verdict, "matches");
});

test("the mock adapter serves the bundled synthetic data", async () => {
  const { context } = setup();
  const { provider, entity } = context.adapters.records("orders");
  assert.equal(provider.name, "mock");
  assert.deepEqual(await provider.listEntities(), ["events", "feedback", "orders", "status_events", "survey"]);
  const oneDay = await provider.listRecords({ entity, since: "2026-03-10", until: "2026-03-10" });
  assert.ok(oneDay.length > 0 && oneDay.every((row) => String(row.created_at).startsWith("2026-03-10")));
});

test("a custom records adapter plugs into the existing tools", async () => {
  registerRecordsAdapter("in-memory-crm", (options) => ({
    name: "in-memory-crm",
    async listEntities() {
      return ["deals"];
    },
    async listRecords() {
      return [{ deal_id: "d1", stage: "won", value: 100 }, { deal_id: "d2", stage: "lost", value: 50 }, { deal_id: "d3", stage: String(options.default_stage), value: 70 }];
    },
    async getStatusUpdates() {
      return [{ record_id: "d1", status: "won", occurred_at: "2026-03-03T10:00:00Z" }];
    }
  }));
  const { call } = setup({ config: { data_sources: { deals: { adapter: "in-memory-crm", options: { default_stage: "won" } } } } });
  const check = await call("check_reported_numbers", { source: "deals", claims: [{ label: "Won value", reported: 220, definition: { aggregation: "sum", field: "value", filter: [{ field: "stage", op: "eq", value: "won" }] } }] });
  assert.equal(check.data.results[0].recomputed, 170);
  assert.equal(check.data.results[0].verdict, "overstated");
  const updates = await call("get_status_updates", { source: "deals" });
  assert.equal(updates.data.latest_status_counts.won, 1);
  await assert.rejects(setup({ config: { data_sources: { x: { adapter: "unregistered" } } } }).call("get_status_updates", { source: "x" }), /adapter 'unregistered', which is not registered/);
});
