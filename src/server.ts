// Builds the MCP server: tools, add-ons, prompts and resources, all driven by the config.

import fs from "node:fs";
import path from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { createAdapterRegistry, type AdapterRegistry } from "./adapters/index.js";
import { enabledAddonTools } from "./addons/index.js";
import { loadConfig, PACKAGE_ROOT, TEMPLATES_DIR, type Config, type LoadedConfig } from "./config.js";
import { registerPrompts } from "./prompts.js";
import type { AnyTool, ToolContext, ToolResult } from "./tool.js";
import { analyzeFunnel, analyzeRetention, analyzeSurvey } from "./tools/analytics.js";
import { calculateUnitEconomics, gradeOkrs, sizeMarket } from "./tools/business.js";
import { createDecisionRecord, createExecutionPlan, runPmCouncil } from "./tools/decisions.js";
import { checkClaimsTool, checkMathTool, draftPrd, reviewDocumentTool, validateBeforePublish } from "./tools/documents.js";
import { analyzeExperiment, planExperiment } from "./tools/experiment.js";
import { synthesizeFeedback } from "./tools/feedback.js";
import { checkReportedNumbers } from "./tools/numbers.js";
import { prioritizeBacklog, scoreDecisionMatrix } from "./tools/prioritize.js";
import { getStatusUpdates } from "./tools/status.js";
import { createTickets, syncTickets } from "./tools/tickets.js";

export const CORE_TOOLS: AnyTool[] = [
  draftPrd,
  reviewDocumentTool,
  checkClaimsTool,
  checkMathTool,
  validateBeforePublish,
  prioritizeBacklog,
  scoreDecisionMatrix,
  runPmCouncil,
  createDecisionRecord,
  synthesizeFeedback,
  analyzeSurvey,
  analyzeExperiment,
  planExperiment,
  analyzeFunnel,
  analyzeRetention,
  checkReportedNumbers,
  getStatusUpdates,
  sizeMarket,
  calculateUnitEconomics,
  gradeOkrs,
  createExecutionPlan,
  createTickets,
  syncTickets
];

export const VERSION: string = (JSON.parse(fs.readFileSync(path.join(PACKAGE_ROOT, "package.json"), "utf-8")) as { version: string }).version;

const formatParam = z
  .enum(["markdown", "json"])
  .default("markdown")
  .describe("markdown returns a short readable summary; json returns the full structured result");

function sourceNames(config: Config): string {
  return Object.keys(config.data_sources).join(", ") || "none";
}

/** A tool's description as clients see it: the fixed text plus the names available in this configuration. */
export function describeTool(tool: AnyTool, config: Config): string {
  const parts = [tool.description];
  if (tool.context) parts.push(tool.context(config));
  if ("source" in tool.input) parts.push(`Data sources in this configuration: ${sourceNames(config)}.`);
  return parts.join(" ");
}

/** A tool's input schema as clients see it: `source` lists the configured sources, and every tool gets `format`. */
function inputShape(tool: AnyTool, config: Config): z.ZodRawShape {
  const shape: Record<string, z.ZodType> = { ...tool.input };
  if (shape.source) {
    shape.source = shape.source.describe(`${shape.source.description ?? "Data source name"}. One of: ${sourceNames(config)}.`);
  }
  return { ...shape, format: formatParam };
}

/** Validate raw arguments against a tool's schema (applying defaults) and run it. Used by the server, the CLI and the tests. */
export async function runTool(tool: AnyTool, rawArgs: unknown, ctx: ToolContext): Promise<ToolResult> {
  const parsed = z.object(tool.input).safeParse(rawArgs ?? {});
  if (!parsed.success) {
    const problems = parsed.error.issues.map((issue) => `${issue.path.join(".") || "(input)"}: ${issue.message}`).join("; ");
    throw new Error(`Invalid input for ${tool.name}: ${problems}`);
  }
  return tool.run(parsed.data, ctx);
}

export interface BuildOptions {
  loaded?: LoadedConfig;
  adapters?: AdapterRegistry;
  now?: () => Date;
}

export interface Built {
  server: McpServer;
  tools: AnyTool[];
  prompts: string[];
  context: ToolContext;
  loaded: LoadedConfig;
}

export function buildServer(options: BuildOptions = {}): Built {
  const loaded = options.loaded ?? loadConfig();
  const { config } = loaded;
  const context: ToolContext = {
    config,
    adapters: options.adapters ?? createAdapterRegistry(config, { baseDir: loaded.baseDir }),
    now: options.now ?? (() => new Date())
  };

  const addonTools = enabledAddonTools(config, loaded.baseDir).flatMap((entry) => entry.tools);
  const tools = [...CORE_TOOLS, ...addonTools];

  const server = new McpServer(
    { name: "ai-pm-cowork-mcp", version: VERSION },
    {
      instructions:
        `Product management tools for ${config.company.name}. The server does the arithmetic, statistics and checks; you write the prose. ` +
        "Never state a number a tool did not return or the user did not give. Before any report goes out, run check_reported_numbers on its figures. " +
        "Before a document is shared, run validate_before_publish. sync_tickets and create_decision_record write outside this conversation: confirm with the user first. " +
        "Read the resource pmcowork://company for the company's glossary and metric definitions."
    }
  );

  for (const tool of tools) {
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: describeTool(tool, config),
        inputSchema: inputShape(tool, config),
        annotations: {
          title: tool.title,
          readOnlyHint: tool.readOnly,
          destructiveHint: false,
          idempotentHint: tool.readOnly,
          openWorldHint: tool.openWorld ?? false
        }
      },
      async (args: Record<string, unknown>) => {
        const { format, ...rest } = args;
        try {
          const result = await tool.run(rest, context);
          return { content: [{ type: "text" as const, text: format === "json" ? JSON.stringify(result.data, null, 2) : result.markdown }] };
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          return { content: [{ type: "text" as const, text: `Error: ${message}` }], isError: true };
        }
      }
    );
  }

  const prompts = registerPrompts(server, config);

  server.registerResource(
    "company",
    "pmcowork://company",
    { title: "Company context", description: "Company name, verticals, glossary, metric definitions and configured data sources", mimeType: "application/json" },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: "application/json",
          text: JSON.stringify(
            {
              company: config.company,
              glossary: config.glossary,
              metrics: config.metrics,
              data_sources: Object.fromEntries(Object.entries(config.data_sources).map(([name, ref]) => [name, { adapter: ref.adapter, entity: ref.entity ?? name }])),
              trackers: Object.keys(config.trackers),
              default_tracker: config.default_tracker,
              workspace_dir: config.workspace_dir,
              feedback_themes: Object.keys(config.feedback.themes),
              config_origin: loaded.origin
            },
            null,
            2
          )
        }
      ]
    })
  );

  const methodology = path.join(PACKAGE_ROOT, "docs", "METHODOLOGY.md");
  if (fs.existsSync(methodology)) {
    server.registerResource(
      "methodology",
      "pmcowork://methodology",
      { title: "Methodology", description: "Every formula and threshold the tools use", mimeType: "text/markdown" },
      async (uri) => ({ contents: [{ uri: uri.href, mimeType: "text/markdown", text: fs.readFileSync(methodology, "utf-8") }] })
    );
  }

  if (fs.existsSync(TEMPLATES_DIR)) {
    for (const file of fs.readdirSync(TEMPLATES_DIR).filter((name) => name.endsWith(".md")).sort()) {
      const id = file.replace(/\.md$/, "");
      server.registerResource(
        `template-${id}`,
        `pmcowork://templates/${id}`,
        { title: `Template: ${id}`, description: `Document template '${id}'`, mimeType: "text/markdown" },
        async (uri) => ({ contents: [{ uri: uri.href, mimeType: "text/markdown", text: fs.readFileSync(path.join(TEMPLATES_DIR, file), "utf-8") }] })
      );
    }
  }

  return { server, tools, prompts, context, loaded };
}
