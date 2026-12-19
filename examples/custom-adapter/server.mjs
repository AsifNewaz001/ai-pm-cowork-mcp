// A complete custom records adapter in one file.
//
// It serves a tiny in-memory "support desk" so you can run it as is:
//   npm run build
//   node examples/custom-adapter/server.mjs --demo
//
// In your own project, install the package and import from "ai-pm-cowork-mcp" instead of the relative path.

import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { buildServer, loadConfig, registerRecordsAdapter, runTool } from "../../dist/src/api.js";

// Stand-in for a real system. A real adapter would call an API or a database here,
// using options from the config and credentials from environment.env.
const TICKETS = [
  { ticket_id: "T-1", opened_at: "2026-03-02T09:00:00Z", priority: "high", state: "resolved" },
  { ticket_id: "T-2", opened_at: "2026-03-03T11:30:00Z", priority: "low", state: "open" },
  { ticket_id: "T-3", opened_at: "2026-03-04T08:15:00Z", priority: "high", state: "open" }
];
const HISTORY = [
  { record_id: "T-1", status: "open", occurred_at: "2026-03-02T09:00:00Z", actor: "customer" },
  { record_id: "T-1", status: "resolved", occurred_at: "2026-03-02T15:40:00Z", actor: "agent" },
  { record_id: "T-2", status: "open", occurred_at: "2026-03-03T11:30:00Z", actor: "customer" },
  { record_id: "T-3", status: "open", occurred_at: "2026-03-04T08:15:00Z", actor: "customer" },
  { record_id: "T-3", status: "waiting_on_customer", occurred_at: "2026-03-04T10:05:00Z", actor: "agent", note: "Asked for a screenshot" }
];

registerRecordsAdapter("support-desk", (options, environment) => ({
  name: "support-desk",

  async listEntities() {
    return ["tickets"];
  },

  // Return plain rows. Tools filter, count and aggregate them; the adapter only fetches.
  async listRecords({ entity, limit }) {
    if (entity !== "tickets") throw new Error(`support-desk has no entity '${entity}'. Available: tickets.`);
    return limit ? TICKETS.slice(0, limit) : TICKETS;
  },

  // Return status changes in the common shape, oldest first.
  async getStatusUpdates({ record_id, status, limit }) {
    const updates = HISTORY.filter((item) => (!record_id || item.record_id === record_id) && (!status || item.status === status));
    return limit ? updates.slice(-limit) : updates;
  }
}));

// Point a data source at the adapter. Normally this lives in pmcowork.config.json:
//   "data_sources": { "tickets": { "adapter": "support-desk", "entity": "tickets" } }
const loaded = loadConfig();
loaded.config.data_sources.tickets = { adapter: "support-desk", entity: "tickets" };
const built = buildServer({ loaded });

if (process.argv.includes("--demo")) {
  const find = (name) => built.tools.find((tool) => tool.name === name);
  const updates = await runTool(find("get_status_updates"), { source: "tickets", stalled_after_hours: 24, as_of: "2026-03-06T00:00:00Z" }, built.context);
  console.log(updates.markdown);
  const check = await runTool(
    find("check_reported_numbers"),
    { source: "tickets", id_field: "ticket_id", claims: [{ label: "Open tickets", reported: 1, definition: { aggregation: "count", filter: [{ field: "state", op: "eq", value: "open" }] }, higher_is_better: false }] },
    built.context
  );
  console.log(`\n${check.markdown}`);
} else {
  await built.server.connect(new StdioServerTransport());
}
