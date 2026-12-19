# AI PM Cowork MCP

[![CI](https://github.com/AsifNewaz001/ai-pm-cowork-mcp/actions/workflows/ci.yml/badge.svg)](https://github.com/AsifNewaz001/ai-pm-cowork-mcp/actions/workflows/ci.yml)

An MCP server that gives a product manager's AI assistant the things a language model is bad at: arithmetic, statistics, and checking a claim against the records behind it. Claude writes the PRD, the readout or the status update; this server ranks the backlog with the working shown, runs the A/B test statistics, groups the feedback into themes you can audit, and recomputes every number in a report from raw data before it goes out. It runs locally, needs no API key, and knows nothing about your company until you tell it in one config file.

## Why it is different

- **No model inside.** Every tool is deterministic: the same input gives the same output, and [the methodology](docs/METHODOLOGY.md) lists every formula and threshold.
- **Numbers you can check.** Scores show their working, feedback counts trace to row ids, and a mismatch between a report and the records comes with the likely cause.
- **Your company is configuration.** Name, glossary, metric definitions, feedback themes and data sources live in `pmcowork.config.json`. Out of the box it runs as a fictional company, Acme Commerce, on synthetic data.
- **Every external system sits behind an adapter.** Swap the mock data source for your order system, or the mock tracker for Jira, Linear or Notion, without touching a tool.

## Quickstart (about two minutes)

Requires Node.js 20 or later.

```bash
git clone https://github.com/AsifNewaz001/ai-pm-cowork-mcp.git
cd ai-pm-cowork-mcp
npm install
npm run demo
```

`npm run demo` builds the server and runs three tools on the bundled synthetic data. The first one checks a sample March report and finds three overstated numbers:

```
**3 of 4 reported numbers overstate performance. Do not circulate the report until they are corrected.**

| Claim | Reported | Recomputed | Gap | Verdict |
| --- | --- | --- | --- | --- |
| Orders delivered in March | 280 | 268 | 12 (+4.5%) | OVERSTATED |
| March GMV (USD) | 50,498 | 42,568.47 | 7,929.53 (+18.6%) | OVERSTATED |
| Delivery success rate (%) | 88.4 | 88.45 | -0.05 (-0.1%) | MATCHES |
| Active customers | 150 | 136 | 14 (+10.3%) | OVERSTATED |

Why the numbers differ:
- Orders delivered in March: The reported value is reproduced when duplicate records are counted.
- March GMV (USD): The reported value is reproduced when records outside the reporting period are counted.
- Active customers: The reported value is reproduced when excluded records (such as test rows) are counted.
```

Then connect it to your assistant.

### Claude Code

```bash
claude mcp add pm-cowork -- node /absolute/path/to/ai-pm-cowork-mcp/dist/src/index.js
```

With your own config and the knowledge add-on:

```bash
claude mcp add pm-cowork -e PMCOWORK_CONFIG=/absolute/path/to/pmcowork.config.json -e PMCOWORK_ADDONS=knowledge -- node /absolute/path/to/ai-pm-cowork-mcp/dist/src/index.js
```

### Claude Desktop

Add this to `claude_desktop_config.json` (macOS: `~/Library/Application Support/Claude/`, Windows: `%APPDATA%\Claude\`), then restart the app:

```json
{
  "mcpServers": {
    "pm-cowork": {
      "command": "node",
      "args": ["/absolute/path/to/ai-pm-cowork-mcp/dist/src/index.js"],
      "env": {
        "PMCOWORK_CONFIG": "/absolute/path/to/pmcowork.config.json",
        "PMCOWORK_ADDONS": "knowledge"
      }
    }
  }
}
```

The `env` block is optional. Any other MCP client that can start a stdio server works the same way. If you installed the package globally with npm, use the `ai-pm-cowork-mcp` command in place of `node /absolute/path/.../index.js`.

### Things to ask once it is connected

- "Check the numbers in this update against the orders source before I send it." (paste the update)
- "Here are the results of our checkout test: control 10,480 users and 1,153 conversions, variant 10,391 and 1,268. Should we ship?"
- "Rank these six ideas with RICE, we have nine person-months." (paste the ideas)
- "Synthesize the feedback source into themes and show me what is rising."
- "Turn these meeting notes into a PRD and tell me what is missing."

## Tool reference

Every tool takes an optional `format`: `markdown` (default, a short readable summary) or `json` (the full structured result). Tools that read records accept them three ways: inline `rows`, a `file` (CSV or JSON inside an allowed folder), or a named `source` from the config. An optional `where` filter narrows the rows first.

Tool descriptions are built from your config when the server starts, so the assistant can see which data sources, metrics, feedback themes, trackers and council lenses exist without being told.

### Trust the numbers

| Tool | Use it to |
| --- | --- |
| `check_reported_numbers` | Recompute reported figures from raw records and flag overstatement, with the likely cause (duplicates, wrong period, test rows). |
| `check_math` | Verify arithmetic written out in a document: sums, "15% of 200 = 30", "from 200 to 250, a 25% increase". |
| `check_claims_against_evidence` | Confirm every number in a document appears in the evidence supplied and carries a citation. |
| `get_status_updates` | Read status changes from any order, logistics or ticket system through an adapter, and list what has stalled. |

### Experiments and analytics

| Tool | Use it to |
| --- | --- |
| `plan_experiment` | Get the sample size per group and the duration before a test starts. |
| `analyze_experiment` | Get lift, confidence interval and p-value, a sample ratio mismatch check, guardrails and a plain verdict. |
| `analyze_funnel` | Compute step and overall conversion from totals or event rows, and name the biggest drop. |
| `analyze_retention` | Build a cohort retention table from activity rows. |
| `analyze_survey` | Compute NPS or CSAT with a 95% interval, by segment, with small-sample warnings. |
| `synthesize_feedback` | Group feedback into auditable themes with counts, trend, sources and quotes; personal data is removed from quotes. |

### Prioritize and decide

| Tool | Use it to |
| --- | --- |
| `prioritize_backlog` | Rank items by RICE, ICE, WSJF or your own weights, with the working, close calls and a capacity cut line. |
| `score_decision_matrix` | Compare options on weighted criteria and see whether one criterion decides the result. |
| `run_pm_council` | Put a decision in front of eight cross-functional lenses, then tally the ratings and the dissent. |
| `create_decision_record` | Save the decision, rationale, alternatives, owners and review date as a dated file. |
| `size_market` | Compute TAM, SAM and SOM bottom-up and top-down, and list unsourced assumptions. |
| `calculate_unit_economics` | Compute LTV, LTV to CAC and payback, with the working. |
| `grade_okrs` | Score key results from start, target and current values. |

### Write and ship

| Tool | Use it to |
| --- | --- |
| `draft_prd` | Sort rough notes into PRD sections and list the gaps and the numbers to verify. It never invents content. |
| `review_document` | Score a PRD, one-pager or memo out of 100 with every deduction listed. A heading alone earns nothing: metrics need numbers, timelines need dates, owners need names. |
| `validate_before_publish` | Run the review, the claims check and the math check as one pass or fail gate. |
| `create_execution_plan` | Schedule initiatives by owner and dependency, and warn when the plan does not fit. |
| `create_tickets` | Build and lint tickets from a list or from a PRD's requirements. |
| `sync_tickets` | Send tickets to a tracker through an adapter. Dry run by default. |

### Knowledge add-on (optional)

| Tool | Use it to |
| --- | --- |
| `search_knowledge` | Search the bundled framework library and your own notes by keyword. |
| `get_framework` | Read one framework in full: what it is, when to use it, how, pitfalls, credit. |
| `knowledge_stats` | See what the library contains. |

### Prompts and resources

Seven prompts chain the tools into workflows: `write_prd`, `check_my_update`, `experiment_readout`, `prioritize_quarter`, `feedback_readout`, `make_decision` and `pre_mortem`. In Claude Code they appear as slash commands.

Resources: `pmcowork://company` (your glossary, metric definitions and data sources), `pmcowork://methodology`, and five document templates under `pmcowork://templates/`.

## Configuration

Copy `pmcowork.config.example.json` to `pmcowork.config.json` in the folder the server starts in, or point `PMCOWORK_CONFIG` at it. Anything you leave out keeps its default.

| Section | What it controls |
| --- | --- |
| `company` | Name, verticals and currency used in prompts and results. |
| `glossary` | Your terms, exposed to the assistant through `pmcowork://company`. |
| `metrics` | Named metric definitions that `check_reported_numbers` can recompute. |
| `documents` | Required sections per document type, forbidden phrases, vague terms. |
| `feedback.themes` | Keyword lists and severity for `synthesize_feedback`. |
| `council.lenses` | The lenses and questions `run_pm_council` uses. |
| `data_sources` | Named sources, each mapped to a records adapter. |
| `trackers`, `default_tracker` | Issue trackers, each mapped to a tracker adapter. |
| `workspace_dir` | The only folder tools write to. Decision records go to `decision-log/` inside it. Default: `./pm-workspace` in the folder the server starts in; set `PMCOWORK_WORKSPACE_DIR` to pin it. |
| `data_dirs` | Extra folders tools may read data files from. |
| `addons` | Optional tool packs. |

A metric is defined once and then checked by name:

```json
"metrics": {
  "delivery_success_rate": {
    "aggregation": "ratio",
    "numerator_filter": [{ "field": "status", "op": "eq", "value": "delivered" }],
    "denominator_filter": [{ "field": "status", "op": "in", "value": ["delivered", "returned"] }],
    "as_percent": true
  }
}
```

Environment variables (see `.env.example`): `PMCOWORK_CONFIG`, `PMCOWORK_COMPANY_NAME`, `PMCOWORK_ADDONS`, `PMCOWORK_DATA_DIRS`, `PMCOWORK_WORKSPACE_DIR`, `PMCOWORK_WEBHOOK_URL`, the HTTP settings below, and the credentials of whichever tracker adapter you enable. Credentials are read from the environment only, never from the config file.

## Adapters

Tools never talk to an external system directly. They go through one of three small interfaces:

| Interface | Direction | Built in |
| --- | --- | --- |
| `RecordsProvider` | Read raw records and status changes | `mock` (synthetic data), `file` (a folder of CSV or JSON files) |
| `TrackerAdapter` | Create tickets | `mock`, `jira`, `linear`, `notion` |
| `Notifier` | Post a summary | webhook (any endpoint that accepts a JSON POST) |

To read from your own order system, logistics platform, warehouse table or CRM, implement three methods and register the adapter. [docs/ADAPTERS.md](docs/ADAPTERS.md) walks through it, and [examples/custom-adapter/server.mjs](examples/custom-adapter/server.mjs) is a complete adapter you can run:

```bash
node examples/custom-adapter/server.mjs --demo
```

## Add-ons

Add-ons are optional tool packs that stay out of the tool list until you switch them on with `"addons": { "<name>": { "enabled": true } }` or `PMCOWORK_ADDONS=<name>`.

**knowledge** ships 19 short framework notes written for this project (RICE, ICE, WSJF, MoSCoW, Kano, north star metric, HEART, pirate metrics, jobs to be done, opportunity solution tree, working backwards, pre-mortem, DACI, OKRs, NPS, market sizing, A/B testing, cohort retention, unit economics), each crediting its originator. Add your own folders of markdown or text notes and they are searched alongside:

```json
"addons": { "knowledge": { "enabled": true, "paths": ["./notes", "./research"] } }
```

Search is keyword based (BM25) and runs in process: no vector database, no embedding service, nothing leaves your machine. Only index material you have the right to use.

To write your own add-on, implement the `Addon` interface (a name and a function returning tools built with `defineTool`) and call `registerAddon` before `buildServer`. See [CONTRIBUTING.md](CONTRIBUTING.md).

## HTTP transport

```bash
npm run start:http
```

Serves streamable HTTP at `http://127.0.0.1:3333/mcp` with a health check at `/healthz`. Set `PMCOWORK_HTTP_PORT` and `PMCOWORK_HTTP_HOST` to change that. The server refuses to listen on a non-local host unless `PMCOWORK_BEARER_TOKEN` is set, and then requires `Authorization: Bearer <token>` on every request. Put it behind TLS if it leaves your machine.

## Safety

- Read tools only read files inside the working folder, `data_dirs`, and the bundled examples. Paths outside are refused.
- Only two tools write. `create_decision_record` writes markdown inside `workspace_dir`. `sync_tickets` calls a tracker, and is a dry run unless `dry_run` is set to `false`.
- No telemetry. The only network calls are the ones made by an adapter you configured.
- Quotes from feedback have emails, phone numbers and card numbers removed.

## Limits worth knowing

- Feedback themes are keyword matches. They do not read sentiment, so a thank-you that mentions "support" counts for a support theme. Read the quotes.
- The experiment tools assume independent users and a fixed sample size decided in advance. They do not correct for peeking or for several primary metrics.
- `check_reported_numbers` can only recompute what your metric definition describes. If the definition is wrong, the recomputed value is wrong in the same way.
- The Jira, Linear and Notion adapters are tested against the request shape each API documents, with a stand-in for the network. They have not been run against live accounts in this repository's tests.
- Developed and tested on Node.js 26.

## Development

```bash
npm test          # build, then run the offline test suite
npm run examples  # regenerate the synthetic data (seeded, so the output is identical)
node dist/src/index.js --list-tools
node dist/src/index.js --call plan_experiment '{"baseline_rate":0.1,"mde_relative":0.1}'
```

```
src/tools/      one file per group of tools
src/adapters/   adapter interfaces, the built-in adapters and the registry
src/addons/     optional tool packs
src/lib/        statistics, CSV, text and formatting helpers
frameworks/     the knowledge add-on's library
examples/       synthetic data and sample inputs
tests/          offline tests, including a full pass over the MCP protocol
```

## Credits

Built by Asif Newaz. The frameworks belong to the people who created them, and several features were shaped by other open projects. See [CREDITS.md](CREDITS.md).

## License

[MIT](LICENSE)
