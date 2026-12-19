// Loading and filtering tabular records. Tools accept records three ways:
// inline `rows`, a `file` inside an allowed directory, or a named `source` served by an adapter.

import fs from "node:fs";
import path from "node:path";
import { z } from "zod";

import { conditionSchema, type Condition, type Config, type MetricDefinition } from "./config.js";
import { parseCsv } from "./lib/csv.js";
import type { ToolContext } from "./tool.js";

export type Row = Record<string, unknown>;

export const dataInputShape = {
  rows: z.array(z.record(z.string(), z.unknown())).optional().describe("Records passed inline, one object per row"),
  file: z.string().optional().describe("Path to a .csv or .json file. Must be inside the working directory or a configured data directory."),
  source: z.string().optional().describe("Name of a data source from the config, read through its adapter (for example 'orders')"),
  where: z.array(conditionSchema).optional().describe("Keep only rows that match all of these conditions, applied before the analysis")
};

export interface DataInput {
  rows?: Row[];
  file?: string;
  source?: string;
  where?: Condition[];
}

/** Resolve a user-supplied path and refuse anything outside the allowed data directories. */
export function resolveDataFile(requested: string, config: Config): string {
  const candidates = path.isAbsolute(requested) ? [requested] : config.data_dirs.map((dir) => path.resolve(dir, requested));
  for (const candidate of candidates) {
    const inside = config.data_dirs.some((dir) => {
      const relative = path.relative(dir, candidate);
      return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
    });
    if (inside && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  throw new Error(
    `File '${requested}' was not found inside an allowed data directory (${config.data_dirs.join(", ")}). ` +
      "Move the file there, or add its folder to data_dirs in the config."
  );
}

export function readDataFile(absolutePath: string): Row[] {
  const text = fs.readFileSync(absolutePath, "utf-8");
  if (absolutePath.toLowerCase().endsWith(".json")) {
    const parsed: unknown = JSON.parse(text);
    if (Array.isArray(parsed)) return parsed as Row[];
    if (parsed && typeof parsed === "object" && Array.isArray((parsed as { rows?: unknown }).rows)) {
      return (parsed as { rows: Row[] }).rows;
    }
    throw new Error(`${path.basename(absolutePath)} must contain a JSON array of objects, or an object with a 'rows' array.`);
  }
  return parseCsv(text);
}

export async function loadRows(input: DataInput, ctx: ToolContext): Promise<{ rows: Row[]; origin: string }> {
  const given = [input.rows !== undefined, input.file !== undefined, input.source !== undefined].filter(Boolean).length;
  if (given !== 1) {
    const sources = Object.keys(ctx.config.data_sources).join(", ") || "none configured";
    throw new Error(`Provide exactly one of rows, file or source (${given} given). Configured sources: ${sources}.`);
  }
  let rows: Row[];
  let origin: string;
  if (input.rows) {
    rows = input.rows;
    origin = `${rows.length} inline rows`;
  } else if (input.file) {
    const resolved = resolveDataFile(input.file, ctx.config);
    rows = readDataFile(resolved);
    origin = path.basename(resolved);
  } else {
    const name = input.source as string;
    const { provider, entity } = ctx.adapters.records(name);
    rows = await provider.listRecords({ entity });
    origin = `source '${name}' (${provider.name} adapter)`;
  }
  if (input.where && input.where.length > 0) {
    const total = rows.length;
    rows = rows.filter((row) => matchesAll(row, input.where));
    origin += `, ${rows.length} of ${total} rows after the 'where' filter`;
  }
  return { rows, origin };
}

export function toNumber(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "boolean" || value === null || value === undefined) return null;
  const text = String(value).trim().replace(/,/g, "");
  if (text === "" || !/^-?\d+(\.\d+)?$/.test(text)) return null;
  return Number(text);
}

export function toDate(value: unknown): Date | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value !== "string" && typeof value !== "number") return null;
  if (typeof value === "string" && !/^\d{4}-\d{2}-\d{2}/.test(value.trim())) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function normalise(value: unknown): string {
  return String(value ?? "").trim().toLowerCase();
}

function isBlank(value: unknown): boolean {
  return value === undefined || value === null || String(value).trim() === "";
}

function compare(left: unknown, right: unknown): number | null {
  const a = toNumber(left);
  const b = toNumber(right);
  if (a !== null && b !== null) return a - b;
  const da = toDate(left);
  const db = toDate(right);
  if (da && db) return da.getTime() - db.getTime();
  return null;
}

export function matchesCondition(row: Row, condition: Condition): boolean {
  const actual = row[condition.field];
  const expected = condition.value;
  switch (condition.op) {
    case "exists":
      return !isBlank(actual);
    case "missing":
      return isBlank(actual);
    case "eq":
    case "neq": {
      const numeric = compare(actual, expected);
      const equal = numeric !== null ? numeric === 0 : normalise(actual) === normalise(expected);
      return condition.op === "eq" ? equal : !equal;
    }
    case "in":
    case "not_in": {
      const list = Array.isArray(expected) ? expected : [expected];
      const found = list.some((item) => normalise(item) === normalise(actual));
      return condition.op === "in" ? found : !found;
    }
    case "contains":
      return normalise(actual).includes(normalise(expected));
    default: {
      const result = compare(actual, expected);
      if (result === null) return false;
      if (condition.op === "gt") return result > 0;
      if (condition.op === "gte") return result >= 0;
      if (condition.op === "lt") return result < 0;
      return result <= 0;
    }
  }
}

export function matchesAll(row: Row, conditions: Condition[] | undefined): boolean {
  return (conditions ?? []).every((condition) => matchesCondition(row, condition));
}

export interface MetricValue {
  value: number;
  /** Rows the value was computed over, after `filter`. */
  rows: number;
  detail: string;
}

/** Compute a metric definition over a set of rows. Deterministic: same rows, same answer. */
export function computeMetric(definition: MetricDefinition, rows: Row[]): MetricValue {
  const base = rows.filter((row) => matchesAll(row, definition.filter));
  const needField = (kind: string): string => {
    if (!definition.field) throw new Error(`A '${kind}' metric needs a 'field'.`);
    return definition.field;
  };

  switch (definition.aggregation) {
    case "count":
      return { value: base.length, rows: base.length, detail: `${base.length} rows` };
    case "distinct_count": {
      const field = needField("distinct_count");
      const values = new Set(base.filter((row) => !isBlank(row[field])).map((row) => normalise(row[field])));
      return { value: values.size, rows: base.length, detail: `${values.size} distinct ${field} in ${base.length} rows` };
    }
    case "sum":
    case "avg": {
      const field = needField(definition.aggregation);
      const numbers = base.map((row) => toNumber(row[field])).filter((value): value is number => value !== null);
      const total = numbers.reduce((sum, value) => sum + value, 0);
      const skipped = base.length - numbers.length;
      const note = skipped > 0 ? `, ${skipped} rows without a numeric ${field} skipped` : "";
      if (definition.aggregation === "sum") {
        return { value: total, rows: base.length, detail: `sum of ${field} over ${numbers.length} rows${note}` };
      }
      return { value: numbers.length === 0 ? 0 : total / numbers.length, rows: base.length, detail: `mean of ${field} over ${numbers.length} rows${note}` };
    }
    case "ratio": {
      const numerator = base.filter((row) => matchesAll(row, definition.numerator_filter)).length;
      const denominator = base.filter((row) => matchesAll(row, definition.denominator_filter)).length;
      const ratio = denominator === 0 ? 0 : numerator / denominator;
      return {
        value: definition.as_percent ? ratio * 100 : ratio,
        rows: base.length,
        detail: `${numerator} / ${denominator}`
      };
    }
  }
}
