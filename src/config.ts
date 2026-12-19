// Company identity is configuration, not code. Everything a tool needs to know about
// the organisation it runs in comes from this file plus environment variables.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

export const PACKAGE_ROOT = path.resolve(fileURLToPath(import.meta.url), "../../..");
export const EXAMPLES_DIR = path.join(PACKAGE_ROOT, "examples");
export const FRAMEWORKS_DIR = path.join(PACKAGE_ROOT, "frameworks");
export const TEMPLATES_DIR = path.join(PACKAGE_ROOT, "templates");

export const conditionSchema = z.object({
  field: z.string().describe("Column to test"),
  op: z
    .enum(["eq", "neq", "in", "not_in", "gt", "gte", "lt", "lte", "contains", "exists", "missing"])
    .describe("Comparison. Text comparisons ignore case; gt/gte/lt/lte compare numbers, or dates when both sides are dates."),
  value: z.unknown().optional().describe("Value to compare with. A list for in/not_in. Not needed for exists/missing.")
});
export type Condition = z.infer<typeof conditionSchema>;

export const metricDefinitionSchema = z.object({
  description: z.string().optional(),
  aggregation: z
    .enum(["count", "distinct_count", "sum", "avg", "ratio"])
    .describe("count: rows. distinct_count: unique values of `field`. sum/avg: over `field`. ratio: rows matching numerator_filter divided by rows matching denominator_filter."),
  field: z.string().optional().describe("Column for distinct_count, sum and avg"),
  filter: z.array(conditionSchema).optional().describe("Rows the metric is computed over"),
  numerator_filter: z.array(conditionSchema).optional(),
  denominator_filter: z.array(conditionSchema).optional().describe("Defaults to every row that passes `filter`"),
  as_percent: z.boolean().optional().describe("For ratio: report 0 to 100 instead of 0 to 1")
});
export type MetricDefinition = z.infer<typeof metricDefinitionSchema>;

const adapterRefSchema = z.object({
  adapter: z.string(),
  entity: z.string().optional(),
  options: z.record(z.string(), z.unknown()).optional()
});

const lensSchema = z.object({
  title: z.string(),
  cares_about: z.array(z.string()),
  questions: z.array(z.string())
});

export const configSchema = z.object({
  company: z.object({
    name: z.string(),
    verticals: z.array(z.string()),
    currency: z.string()
  }),
  glossary: z.record(z.string(), z.string()),
  metrics: z.record(z.string(), metricDefinitionSchema),
  documents: z.object({
    required_sections: z.record(z.string(), z.array(z.string())),
    forbidden_phrases: z.array(z.string()),
    vague_terms: z.array(z.string())
  }),
  feedback: z.object({
    themes: z.record(z.string(), z.object({ keywords: z.array(z.string()), severity: z.number().min(1).max(5).optional() }))
  }),
  council: z.object({ lenses: z.record(z.string(), lensSchema) }),
  data_sources: z.record(z.string(), adapterRefSchema),
  trackers: z.record(z.string(), adapterRefSchema),
  default_tracker: z.string(),
  workspace_dir: z.string(),
  data_dirs: z.array(z.string()),
  addons: z.record(z.string(), z.record(z.string(), z.unknown()))
});
export type Config = z.infer<typeof configSchema>;

/** Built-in defaults: a fictional company, so the server runs with no setup at all. */
export const DEFAULT_CONFIG: Config = {
  company: {
    name: "Acme Commerce",
    verticals: ["Marketplace", "Logistics", "Payments"],
    currency: "USD"
  },
  glossary: {
    GMV: "Gross merchandise value: total value of orders placed, before cancellations and returns.",
    "Delivery success rate": "Delivered orders divided by orders that reached a final state (delivered or returned).",
    AOV: "Average order value: GMV divided by the number of orders."
  },
  metrics: {
    orders_delivered: {
      description: "Orders with status delivered",
      aggregation: "count",
      filter: [{ field: "status", op: "eq", value: "delivered" }]
    },
    delivery_success_rate: {
      description: "Delivered orders as a share of orders that reached a final state",
      aggregation: "ratio",
      numerator_filter: [{ field: "status", op: "eq", value: "delivered" }],
      denominator_filter: [{ field: "status", op: "in", value: ["delivered", "returned"] }],
      as_percent: true
    },
    gmv: {
      description: "Sum of order amounts, excluding cancelled orders",
      aggregation: "sum",
      field: "amount_usd",
      filter: [{ field: "status", op: "neq", value: "cancelled" }]
    },
    active_customers: {
      description: "Distinct customers with at least one order",
      aggregation: "distinct_count",
      field: "customer_id"
    }
  },
  documents: {
    required_sections: {
      prd: ["problem", "users", "goals", "non-goals", "requirements", "success metrics", "risks", "timeline"],
      one_pager: ["problem", "goals", "non-goals", "success metrics", "recommendation"],
      memo: ["context", "recommendation", "risks"]
    },
    forbidden_phrases: ["to be validated", "as an ai", "lorem ipsum"],
    vague_terms: ["improve", "better", "faster", "easier", "seamless", "robust", "user-friendly", "optimize", "world-class", "significant", "intuitive"]
  },
  feedback: {
    themes: {
      delivery_delays: { keywords: ["late", "delay", "delayed", "took too long", "still waiting", "not arrived"], severity: 4 },
      payouts_and_refunds: { keywords: ["payout", "refund", "settlement", "money back", "charged twice"], severity: 5 },
      app_performance: { keywords: ["crash", "crashes", "slow", "freezes", "loading", "bug"], severity: 3 },
      pricing: { keywords: ["expensive", "price", "pricing", "fee", "fees", "cost"], severity: 3 },
      onboarding: { keywords: ["sign up", "signup", "onboarding", "verification", "getting started", "setup"], severity: 2 },
      reporting: { keywords: ["report", "reports", "dashboard", "export", "analytics"], severity: 2 },
      support_quality: { keywords: ["support", "no reply", "no response", "agent", "rude"], severity: 3 }
    }
  },
  council: {
    lenses: {
      customer: {
        title: "Customer advocate",
        cares_about: ["the pain being solved", "who is affected and how often", "what changes for the user on day one"],
        questions: [
          "Which customer problem does this option solve, and what is the evidence that it is real?",
          "Who is worse off if we choose this option?"
        ]
      },
      strategy: {
        title: "Product strategy lead",
        cares_about: ["fit with the company goal", "what we will not do as a result", "sequencing"],
        questions: ["Which company goal does this option move, and by how much?", "What does this option stop us from doing for the next two quarters?"]
      },
      growth: {
        title: "Growth lead",
        cares_about: ["acquisition", "activation", "retention"],
        questions: ["Which step of the funnel does this option change?", "How soon would we see the effect in a metric we already track?"]
      },
      analytics: {
        title: "Analytics lead",
        cares_about: ["how we will know it worked", "baselines", "confounders"],
        questions: ["What is the baseline today, and what result would make us stop?", "Can this option be tested on part of the traffic first?"]
      },
      finance: {
        title: "Finance partner",
        cares_about: ["cost to build and run", "payback period", "margin"],
        questions: ["What does this option cost to build and to run each month?", "When does it pay back, under a cautious assumption?"]
      },
      design: {
        title: "Design lead",
        cares_about: ["the end-to-end flow", "added friction", "edge cases"],
        questions: ["Where does this option add a step or a decision for the user?", "Which edge case will generate the most support contacts?"]
      },
      engineering: {
        title: "Staff engineer",
        cares_about: ["complexity", "reliability", "what must be maintained afterwards"],
        questions: ["What is the riskiest technical assumption in this option?", "What do we have to keep running forever if we ship it?"]
      },
      operations: {
        title: "Operations lead",
        cares_about: ["manual work created", "training", "failure handling"],
        questions: ["Who does the manual work when this option fails?", "What needs to be trained or documented before launch?"]
      }
    }
  },
  data_sources: {
    orders: { adapter: "mock", entity: "orders" },
    status_events: { adapter: "mock", entity: "status_events" },
    feedback: { adapter: "mock", entity: "feedback" },
    events: { adapter: "mock", entity: "events" },
    survey: { adapter: "mock", entity: "survey" }
  },
  trackers: {
    mock: { adapter: "mock" }
  },
  default_tracker: "mock",
  workspace_dir: "./pm-workspace",
  data_dirs: [],
  addons: {
    knowledge: { enabled: false, paths: [] }
  }
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Section-level merge: user values replace defaults key by key, two levels deep. Arrays are replaced whole. */
function mergeConfig(base: Record<string, unknown>, override: Record<string, unknown>, depth = 0): Record<string, unknown> {
  const out: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(override)) {
    if (depth < 1 && isPlainObject(value) && isPlainObject(base[key])) {
      out[key] = mergeConfig(base[key] as Record<string, unknown>, value, depth + 1);
    } else {
      out[key] = value;
    }
  }
  return out;
}

export interface LoadConfigOptions {
  env?: Record<string, string | undefined>;
  cwd?: string;
}

export interface LoadedConfig {
  config: Config;
  /** Where the config came from, for the startup log and the config resource. */
  origin: string;
  /** Directory relative paths in the config are resolved against. */
  baseDir: string;
}

export function loadConfig(options: LoadConfigOptions = {}): LoadedConfig {
  const env = options.env ?? process.env;
  const cwd = options.cwd ?? process.cwd();

  let origin = "built-in defaults";
  let baseDir = cwd;
  let raw: Record<string, unknown> = {};

  const explicit = env.PMCOWORK_CONFIG;
  const candidate = explicit ? path.resolve(cwd, explicit) : path.join(cwd, "pmcowork.config.json");
  if (fs.existsSync(candidate)) {
    try {
      raw = JSON.parse(fs.readFileSync(candidate, "utf-8")) as Record<string, unknown>;
    } catch (error) {
      throw new Error(`Could not parse ${candidate} as JSON: ${error instanceof Error ? error.message : String(error)}`);
    }
    origin = candidate;
    baseDir = path.dirname(candidate);
  } else if (explicit) {
    throw new Error(`PMCOWORK_CONFIG points to ${candidate}, which does not exist.`);
  }

  const merged = mergeConfig(DEFAULT_CONFIG as unknown as Record<string, unknown>, raw);
  const parsed = configSchema.safeParse(merged);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`).join("; ");
    throw new Error(`Invalid config (${origin}): ${problems}`);
  }
  const config = parsed.data;

  if (env.PMCOWORK_COMPANY_NAME) config.company.name = env.PMCOWORK_COMPANY_NAME;
  if (env.PMCOWORK_WORKSPACE_DIR) config.workspace_dir = env.PMCOWORK_WORKSPACE_DIR;
  if (env.PMCOWORK_DATA_DIRS) config.data_dirs = env.PMCOWORK_DATA_DIRS.split(path.delimiter).filter(Boolean);
  if (env.PMCOWORK_ADDONS) {
    for (const name of env.PMCOWORK_ADDONS.split(",").map((item) => item.trim()).filter(Boolean)) {
      config.addons[name] = { ...(config.addons[name] ?? {}), enabled: true };
    }
  }

  config.workspace_dir = path.resolve(baseDir, config.workspace_dir);
  config.data_dirs = [...new Set([...config.data_dirs.map((dir) => path.resolve(baseDir, dir)), baseDir, EXAMPLES_DIR])];

  return { config, origin, baseDir };
}
