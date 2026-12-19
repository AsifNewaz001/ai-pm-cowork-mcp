import assert from "node:assert/strict";
import test from "node:test";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import { setup, type SetupOptions } from "./helpers.js";

async function connect(options: SetupOptions = {}) {
  const built = setup(options);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await built.server.connect(serverSide);
  const client = new Client({ name: "test-client", version: "0.0.0" });
  await client.connect(clientSide);
  return { client, built };
}

const text = (result: unknown) => ((result as { content: Array<{ text: string }> }).content[0].text);

test("the server lists 23 well-described tools over the protocol", async () => {
  const { client } = await connect();
  const { tools } = await client.listTools();
  assert.equal(tools.length, 23);
  for (const tool of tools) {
    assert.match(tool.name, /^[a-z]+(_[a-z]+)+$/, tool.name);
    assert.ok((tool.description ?? "").length >= 120, `${tool.name} needs a fuller description`);
    assert.equal(tool.inputSchema.type, "object");
    assert.ok((tool.inputSchema.properties as Record<string, unknown>).format, `${tool.name} is missing the format parameter`);
    assert.equal(typeof tool.annotations?.readOnlyHint, "boolean");
  }
  const writers = tools.filter((tool) => tool.annotations?.readOnlyHint === false).map((tool) => tool.name).sort();
  assert.deepEqual(writers, ["create_decision_record", "sync_tickets"]);
  await client.close();
});

test("tool schemas name the sources, metrics, themes and trackers from the config", async () => {
  const { client } = await connect({
    config: {
      metrics: { signups: { description: "New accounts", aggregation: "count" } },
      data_sources: { deals: { adapter: "mock", entity: "orders" } },
      feedback: { themes: { billing: { keywords: ["invoice"] } } }
    }
  });
  const { tools } = await client.listTools();
  const find = (name: string) => tools.find((tool) => tool.name === name) as (typeof tools)[number];
  const sourceHelp = (name: string) => ((find(name).inputSchema.properties as Record<string, { description?: string }>).source.description ?? "");

  const check = find("check_reported_numbers");
  assert.match(check.description ?? "", /Metrics defined in this configuration: .*orders_delivered \(Orders with status delivered\).*signups \(New accounts\)/);
  assert.match(check.description ?? "", /Data sources in this configuration: orders, status_events, feedback, events, survey, deals\./);
  for (const name of ["check_reported_numbers", "synthesize_feedback", "analyze_survey", "analyze_funnel", "analyze_retention", "get_status_updates"]) {
    assert.match(sourceHelp(name), /One of: orders, status_events, feedback, events, survey, deals\./, name);
  }
  assert.match(find("synthesize_feedback").description ?? "", /Themes in this configuration: billing\./);
  assert.match(find("sync_tickets").description ?? "", /Trackers in this configuration: mock \(default: mock\)\./);
  assert.match(find("run_pm_council").description ?? "", /Lenses in this configuration: customer, strategy, /);
  assert.ok(!(find("plan_experiment").description ?? "").includes("in this configuration"));
  await client.close();
});

test("tools answer in markdown or json, and report errors as tool errors", async () => {
  const { client } = await connect();
  const args = { baseline_rate: 0.1, mde_absolute: 0.02 };
  const markdown = await client.callTool({ name: "plan_experiment", arguments: args });
  assert.match(text(markdown), /\*\*3,841 users per group/);
  const json = await client.callTool({ name: "plan_experiment", arguments: { ...args, format: "json" } });
  assert.equal(JSON.parse(text(json)).users_per_group, 3841);
  const failed = await client.callTool({ name: "plan_experiment", arguments: { baseline_rate: 0.1 } });
  assert.equal(failed.isError, true);
  assert.match(text(failed), /^Error: Give exactly one of mde_relative or mde_absolute/);
  const invalid = await client.callTool({ name: "plan_experiment", arguments: { baseline_rate: 5 } });
  assert.equal(invalid.isError, true);
  await client.close();
});

test("every tool runs end to end on the example data", async () => {
  const { client } = await connect();
  const cases: Record<string, Record<string, unknown>> = {
    draft_prd: { title: "Returns", notes: "Customers must be able to start a return from the order page" },
    review_document: { document: "## Problem\nReturns take 9 days." },
    check_claims_against_evidence: { document: "Returns take 9 days (source: ops).", evidence: [{ source_id: "ops", content: "9 days" }] },
    check_math: { document: "2 + 2 = 4" },
    validate_before_publish: { document: "## Problem\nReturns take 9 days." },
    prioritize_backlog: { items: [{ name: "a", reach: 10, impact: 1, confidence: 0.5, effort: 1 }] },
    score_decision_matrix: { decision: "d", criteria: [{ name: "c", weight: 1 }], options: [{ name: "a", scores: { c: 1 } }, { name: "b", scores: { c: 2 } }] },
    run_pm_council: { decision_topic: "d", options: ["a", "b"] },
    create_decision_record: { topic: "t", decision: "d", rationale: "r", write_file: false },
    synthesize_feedback: { source: "feedback" },
    analyze_survey: { source: "survey" },
    analyze_experiment: { control: { users: 100, conversions: 10 }, variants: [{ users: 100, conversions: 12 }] },
    plan_experiment: { baseline_rate: 0.1, mde_relative: 0.1 },
    analyze_funnel: { source: "events", step_order: ["visit", "signup", "activated"] },
    analyze_retention: { source: "events", where: [{ field: "event", op: "in", value: ["first_order", "repeat_order"] }] },
    check_reported_numbers: { source: "orders", id_field: "order_id", claims: [{ label: "delivered", reported: 1, metric: "orders_delivered" }] },
    get_status_updates: {},
    size_market: { top_down: { total_market_value: { value: 1000 }, serviceable_share: { value: 0.5 }, obtainable_share: { value: 0.1 } } },
    calculate_unit_economics: { monthly_revenue_per_customer: 50, gross_margin: 0.7, monthly_churn_rate: 0.04, cac: 300 },
    grade_okrs: { objectives: [{ objective: "o", key_results: [{ name: "k", start: 0, target: 10, current: 5 }] }] },
    create_execution_plan: { objective: "o", initiatives: ["a"] },
    create_tickets: { project_name: "p", items: [{ title: "Show payout state on the dashboard" }] },
    sync_tickets: { tickets: [{ id: "P-1", title: "t", description: "d" }] }
  };
  const { tools } = await client.listTools();
  assert.deepEqual(Object.keys(cases).sort(), tools.map((tool) => tool.name).sort());
  for (const [name, args] of Object.entries(cases)) {
    const result = await client.callTool({ name, arguments: args });
    assert.notEqual(result.isError, true, `${name} failed: ${text(result)}`);
    assert.ok(text(result).length > 20, name);
  }
  await client.close();
});

test("prompts and resources are available", async () => {
  const { client } = await connect({ env: { PMCOWORK_COMPANY_NAME: "Globex" } });
  const { prompts } = await client.listPrompts();
  assert.deepEqual(prompts.map((prompt) => prompt.name).sort(), ["check_my_update", "experiment_readout", "feedback_readout", "make_decision", "pre_mortem", "prioritize_quarter", "write_prd"]);
  const prompt = await client.getPrompt({ name: "write_prd", arguments: { title: "Returns", notes: "rough notes here" } });
  const message = (prompt.messages[0].content as { text: string }).text;
  assert.match(message, /at Globex/);
  assert.match(message, /rough notes here/);

  const { resources } = await client.listResources();
  const uris = resources.map((resource) => resource.uri).sort();
  assert.deepEqual(uris, ["pmcowork://company", "pmcowork://methodology", "pmcowork://templates/decision-record", "pmcowork://templates/experiment-brief", "pmcowork://templates/one-pager", "pmcowork://templates/prd", "pmcowork://templates/status-update"]);
  const read = async (uri: string) => ((await client.readResource({ uri })).contents[0] as { text: string }).text;
  const company = JSON.parse(await read("pmcowork://company"));
  assert.equal(company.company.name, "Globex");
  assert.ok(company.metrics.delivery_success_rate);
  assert.deepEqual(company.data_sources.orders, { adapter: "mock", entity: "orders" });
  const methodology = await read("pmcowork://methodology");
  assert.match(methodology, /Sample ratio mismatch/);
  await client.close();
});

test("the knowledge add-on is off by default and adds three tools when switched on", async () => {
  const off = await connect();
  assert.ok(!(await off.client.listTools()).tools.some((tool) => tool.name === "search_knowledge"));
  await off.client.close();

  const { client } = await connect({
    config: { addons: { knowledge: { enabled: true, paths: ["notes"] } } },
    files: { "notes/pricing.md": "# Pricing notes\n\n## Tiered discounts\nWe agreed the zebra tier starts at fifty seats.\n" }
  });
  const { tools } = await client.listTools();
  assert.equal(tools.length, 26);
  const search = JSON.parse(text(await client.callTool({ name: "search_knowledge", arguments: { query: "reach impact confidence effort", format: "json" } })));
  assert.equal(search.results[0].document, "RICE scoring");
  assert.match(search.results[0].credit, /Intercom/);
  const mine = JSON.parse(text(await client.callTool({ name: "search_knowledge", arguments: { query: "zebra tier", format: "json" } })));
  assert.deepEqual([mine.results[0].document, mine.results[0].origin], ["Pricing notes", "yours"]);
  assert.match(text(await client.callTool({ name: "get_framework", arguments: { name: "nsm" } })), /# North star metric/);
  const stats = JSON.parse(text(await client.callTool({ name: "knowledge_stats", arguments: { format: "json" } })));
  assert.equal(stats.documents.length, 20);
  const missing = await client.callTool({ name: "get_framework", arguments: { name: "does not exist" } });
  assert.equal(missing.isError, true);
  const nothing = await client.callTool({ name: "search_knowledge", arguments: { query: "xylophone quasar" } });
  assert.match(text(nothing), /Nothing in the library matches/);
  await client.close();

  const viaEnv = await connect({ env: { PMCOWORK_ADDONS: "knowledge" } });
  assert.equal((await viaEnv.client.listTools()).tools.length, 26);
  await viaEnv.client.close();
  assert.throws(() => setup({ config: { addons: { teleport: { enabled: true } } } }), /Add-on 'teleport' is enabled in the config but not installed/);
});
