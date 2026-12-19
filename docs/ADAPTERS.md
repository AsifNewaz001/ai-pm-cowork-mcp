# Writing an adapter

Tools never call an external system directly. They ask the adapter registry for a provider by the name used in the config, and the provider does the talking. Replacing a system means writing one small object and changing one line of config.

There are three interfaces, all in [`src/adapters/types.ts`](../src/adapters/types.ts).

## 1. Records provider: read from an order, logistics or ticket system

```ts
interface RecordsProvider {
  readonly name: string;
  listEntities(): Promise<string[]>;
  listRecords(query: RecordQuery): Promise<Row[]>;
  getStatusUpdates(query: StatusQuery): Promise<StatusUpdate[]>;
}
```

- `listEntities` returns the collections you serve, for example `["orders", "shipments"]`.
- `listRecords` returns plain rows (objects with scalar values) for one entity. Apply `since`, `until` and `limit` if your system can; tools do their own filtering afterwards, so returning more than asked is safe, returning less is not.
- `getStatusUpdates` returns status changes in one shape for every system, oldest first:

```ts
interface StatusUpdate {
  record_id: string;   // the order, shipment or ticket the change belongs to
  status: string;      // your system's own status name
  occurred_at: string; // ISO 8601 datetime
  actor?: string;
  location?: string;
  note?: string;
}
```

This is the general form of "status updates from any logistics or order system". `get_status_updates` uses it to answer where a record is, what changed in a period, and what has stalled. `check_reported_numbers`, `synthesize_feedback`, `analyze_funnel`, `analyze_retention` and `analyze_survey` use `listRecords`.

### A complete example

[`examples/custom-adapter/server.mjs`](../examples/custom-adapter/server.mjs) defines an adapter for a small in-memory support desk and runs two tools against it:

```bash
npm run build
node examples/custom-adapter/server.mjs --demo
```

The shape of a real one, calling a REST API:

```js
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { buildServer, registerRecordsAdapter } from "ai-pm-cowork-mcp";

registerRecordsAdapter("orders-api", (options, environment) => {
  // options: the adapter's block from the config. environment.env: process environment.
  // environment.fetch: use this instead of the global, so the adapter can be tested offline.
  const get = async (path) => {
    const response = await environment.fetch(`${options.base_url}${path}`, {
      headers: { Authorization: `Bearer ${environment.env.ORDERS_API_TOKEN}` }
    });
    if (!response.ok) throw new Error(`orders-api answered ${response.status} for ${path}`);
    return response.json();
  };

  return {
    name: "orders-api",
    async listEntities() {
      return ["orders"];
    },
    async listRecords({ entity, since, until, limit }) {
      const params = new URLSearchParams({ ...(since && { from: since }), ...(until && { to: until }), ...(limit && { limit: String(limit) }) });
      return (await get(`/${entity}?${params}`)).items;
    },
    async getStatusUpdates({ record_id, since }) {
      const events = (await get(`/events?${new URLSearchParams({ ...(record_id && { order: record_id }), ...(since && { from: since }) })}`)).items;
      return events.map((event) => ({ record_id: event.order, status: event.state, occurred_at: event.at, location: event.site }));
    }
  };
});

const { server } = buildServer();
await server.connect(new StdioServerTransport());
```

Then point a data source at it in `pmcowork.config.json`:

```json
"data_sources": {
  "orders": { "adapter": "orders-api", "entity": "orders", "options": { "base_url": "https://orders.internal.example" } }
}
```

and start your file instead of the stock entry point:

```json
{ "mcpServers": { "pm-cowork": { "command": "node", "args": ["/absolute/path/to/my-server.mjs"], "env": { "ORDERS_API_TOKEN": "..." } } } }
```

### Rules that keep an adapter safe

- Read credentials from `environment.env`. Never put them in the config file or in code.
- Throw an `Error` with a message that says what to fix. The message is shown to the assistant, so do not include secrets or full response bodies.
- Do not write to the source system from a records provider. It is a read interface.
- Return only the columns a PM needs. Leave personal data out at the adapter rather than hoping a tool will hide it.

### No code needed for files

If you can export CSV or JSON, the built-in `file` adapter is enough. Put one file per entity in a folder:

```json
"data_sources": {
  "orders": {
    "adapter": "file",
    "entity": "orders",
    "options": { "dir": "./data", "date_fields": { "orders": "created_at" } }
  },
  "status_events": {
    "adapter": "file",
    "entity": "status_events",
    "options": {
      "dir": "./data",
      "status": { "entity": "status_events", "id_field": "order_id", "status_field": "status", "time_field": "occurred_at", "location_field": "hub" }
    }
  }
}
```

`dir` is resolved against the folder that holds the config file.

## 2. Tracker adapter: create tickets

```ts
interface TrackerAdapter {
  readonly name: string;
  createTickets(tickets: Ticket[]): Promise<TrackerResult[]>;
}
```

Return one `TrackerResult` per ticket, with `ok: false` and a reason when a ticket could not be created, so one failure does not hide the others. Register with `registerTrackerAdapter(name, factory)` and refer to it under `trackers` in the config. The built-in `jira`, `linear` and `notion` adapters in [`src/adapters/trackers.ts`](../src/adapters/trackers.ts) are short and make good templates.

`sync_tickets` calls a tracker only when `dry_run` is `false`.

## 3. Notifier

The built-in notifier posts `{ "title": "...", "text": "..." }` as JSON to `PMCOWORK_WEBHOOK_URL`. Most chat tools' incoming webhooks accept a `text` field as is.

## Testing an adapter offline

`createAdapterRegistry(config, { env, fetch, baseDir })` accepts a stand-in for `fetch`. [`tests/adapters.test.ts`](../tests/adapters.test.ts) shows the pattern: record each request, answer from a script, and assert on the URL, headers and body. No test in this repository touches the network.
