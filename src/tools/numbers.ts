// Sanity check of reported numbers against the raw records they were supposedly computed from.

import { z } from "zod";

import { conditionSchema, metricDefinitionSchema, type MetricDefinition } from "../config.js";
import { computeMetric, dataInputShape, loadRows, matchesAll, toDate, type Row } from "../data.js";
import { bullets, fmt, signedPct, table } from "../lib/format.js";
import { defineTool } from "../tool.js";

type Verdict = "matches" | "overstated" | "understated";

interface ClaimResult {
  label: string;
  reported: number;
  recomputed: number;
  gap: number;
  gap_pct: number | null;
  /** overstated: the report looks better than the records show. understated: it looks worse. */
  verdict: Verdict;
  higher_is_better: boolean;
  likely_cause: string | null;
  basis: string;
}

function withinTolerance(reported: number, actual: number, tolerancePct: number): boolean {
  if (actual === 0) return Math.abs(reported) < 1e-9;
  return (Math.abs(reported - actual) / Math.abs(actual)) * 100 <= tolerancePct;
}

function dedupe(rows: Row[], idField: string): Row[] {
  const seen = new Set<string>();
  return rows.filter((row) => {
    const key = String(row[idField] ?? "").trim();
    if (key === "") return true;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function inPeriod(row: Row, field: string, start?: string, end?: string): boolean {
  const date = toDate(row[field]);
  if (!date) return false;
  if (start && date.getTime() < new Date(start).getTime()) return false;
  if (end) {
    const limit = /T/.test(end) ? new Date(end).getTime() : new Date(`${end}T23:59:59.999Z`).getTime();
    if (date.getTime() > limit) return false;
  }
  return true;
}

export const checkReportedNumbers = defineTool({
  name: "check_reported_numbers",
  title: "Check reported numbers against raw records",
  description:
    "Recompute each reported figure from the raw records and flag any that are overstated (the report looks better than the records show) or understated. " +
    "Use it before a status update, a board slide or a launch readout goes out. For every claim give the reported value and how the metric is defined " +
    "(a metric name from the config, or an inline definition). The tool removes duplicate ids, rows outside the reporting period and rows you exclude " +
    "(for example test records), recomputes, and when a number is off it names the contamination that reproduces the reported value. Read-only.",
  readOnly: true,
  context: (config) => {
    const metrics = Object.entries(config.metrics).map(([name, metric]) => (metric.description ? `${name} (${metric.description})` : name));
    return `Metrics defined in this configuration: ${metrics.join("; ") || "none, so give an inline definition"}.`;
  },
  input: {
    claims: z
      .array(
        z.object({
          label: z.string().describe("How the number appears in the report, for example 'Orders delivered in March'"),
          reported: z.number().describe("The value as reported. For percentages defined with as_percent, pass 94.2, not 0.942."),
          metric: z.string().optional().describe("Name of a metric defined in the config"),
          definition: metricDefinitionSchema.optional().describe("Inline metric definition, used when `metric` is not given"),
          higher_is_better: z.boolean().default(true).describe("False for metrics where a lower value looks better, such as complaint rate")
        })
      )
      .min(1),
    ...dataInputShape,
    id_field: z.string().optional().describe("Column that uniquely identifies a record. Enables duplicate detection."),
    date_field: z.string().optional().describe("Column holding the record date. Needed with period_start or period_end."),
    period_start: z.string().optional().describe("First day of the reporting period, YYYY-MM-DD"),
    period_end: z.string().optional().describe("Last day of the reporting period, YYYY-MM-DD"),
    exclude: z.array(conditionSchema).optional().describe("Rows that must not count, for example [{field:'is_test', op:'eq', value:true}]"),
    tolerance_pct: z.number().min(0).max(100).default(1).describe("Relative difference, in percent, still treated as a match (covers rounding)")
  },
  async run(args, ctx) {
    const { rows, origin } = await loadRows(args, ctx);
    if ((args.period_start || args.period_end) && !args.date_field) {
      throw new Error("period_start and period_end need date_field, the column that holds each record's date.");
    }
    const tolerance = args.tolerance_pct;

    const hasPeriod = Boolean(args.date_field && (args.period_start || args.period_end));
    const inWindow = (row: Row) => !hasPeriod || inPeriod(row, args.date_field as string, args.period_start, args.period_end);
    const kept = (row: Row) => !args.exclude || args.exclude.length === 0 || !matchesAll(row, args.exclude);
    const unique = (set: Row[]) => (args.id_field ? dedupe(set, args.id_field) : set);

    const clean = unique(rows.filter((row) => inWindow(row) && kept(row)));
    const duplicateRows = args.id_field ? rows.length - dedupe(rows, args.id_field).length : 0;
    const outsidePeriod = hasPeriod ? rows.filter((row) => !inWindow(row)).length : 0;
    const excludedRows = args.exclude && args.exclude.length > 0 ? rows.filter((row) => !kept(row)).length : 0;

    // Each variant leaves exactly one kind of contamination in, to see whether it reproduces the reported value.
    const variants: Array<{ label: string; rows: Row[] }> = [];
    if (duplicateRows > 0) variants.push({ label: "duplicate records are counted", rows: rows.filter((row) => inWindow(row) && kept(row)) });
    if (outsidePeriod > 0) variants.push({ label: "records outside the reporting period are counted", rows: unique(rows.filter(kept)) });
    if (excludedRows > 0) variants.push({ label: "excluded records (such as test rows) are counted", rows: unique(rows.filter(inWindow)) });
    if (variants.length > 1) variants.push({ label: "nothing is cleaned (duplicates, out-of-period and excluded rows all counted)", rows });

    const results: ClaimResult[] = args.claims.map((claim) => {
      const definition: MetricDefinition | undefined = claim.definition ?? (claim.metric ? ctx.config.metrics[claim.metric] : undefined);
      if (!definition) {
        const known = Object.keys(ctx.config.metrics).join(", ") || "none";
        throw new Error(
          claim.metric
            ? `Claim '${claim.label}': metric '${claim.metric}' is not defined in the config. Defined metrics: ${known}.`
            : `Claim '${claim.label}' needs either 'metric' (a config metric name: ${known}) or an inline 'definition'.`
        );
      }
      const actual = computeMetric(definition, clean);
      const gap = claim.reported - actual.value;
      const gapPct = actual.value === 0 ? null : gap / Math.abs(actual.value);
      let verdict: Verdict = "matches";
      if (!withinTolerance(claim.reported, actual.value, tolerance)) {
        const flattering = claim.higher_is_better ? gap > 0 : gap < 0;
        verdict = flattering ? "overstated" : "understated";
      }
      let cause: string | null = null;
      if (verdict !== "matches") {
        const hit = variants.find((variant) => withinTolerance(claim.reported, computeMetric(definition, variant.rows).value, tolerance));
        cause = hit ? `The reported value is reproduced when ${hit.label}.` : null;
      }
      return {
        label: claim.label,
        reported: claim.reported,
        recomputed: actual.value,
        gap,
        gap_pct: gapPct,
        verdict,
        higher_is_better: claim.higher_is_better,
        likely_cause: cause,
        basis: actual.detail
      };
    });

    const overstated = results.filter((result) => result.verdict === "overstated");
    const understated = results.filter((result) => result.verdict === "understated");
    const headline =
      overstated.length + understated.length === 0
        ? `All ${results.length} reported numbers match the raw records (within ${tolerance}%).`
        : `${overstated.length} of ${results.length} reported numbers overstate performance` +
          (understated.length > 0 ? ` and ${understated.length} understate${understated.length === 1 ? "s" : ""} it` : "") +
          ". Do not circulate the report until they are corrected.";

    const quality = [
      `${rows.length} raw rows from ${origin}; ${clean.length} rows after cleaning.`,
      args.id_field ? `${duplicateRows} duplicate rows by ${args.id_field}.` : "No id_field given, so duplicates were not checked.",
      hasPeriod ? `${outsidePeriod} rows outside the reporting period.` : "No reporting period given, so every date was counted.",
      args.exclude && args.exclude.length > 0 ? `${excludedRows} rows matched the exclude rule.` : "No exclude rule given."
    ];

    const markdown = [
      `**${headline}**`,
      "",
      table(
        ["Claim", "Reported", "Recomputed", "Gap", "Verdict"],
        results.map((result) => [
          result.label,
          fmt(result.reported),
          fmt(result.recomputed),
          result.gap_pct === null ? fmt(result.gap) : `${fmt(result.gap)} (${signedPct(result.gap_pct)})`,
          result.verdict.toUpperCase() + (result.verdict !== "matches" && !result.higher_is_better ? " (lower is better)" : "")
        ])
      ),
      "",
      "Why the numbers differ:",
      bullets(
        results
          .filter((result) => result.verdict !== "matches")
          .map((result) => `${result.label}: ${result.likely_cause ?? "No single cleaning step reproduces the reported value. Check the metric definition and the data source used for the report."}`),
        "Nothing to explain."
      ),
      "",
      "Data quality:",
      bullets(quality)
    ].join("\n");

    return {
      markdown,
      data: {
        summary: { claims: results.length, overstated: overstated.length, understated: understated.length, matches: results.length - overstated.length - understated.length },
        results,
        data_quality: { raw_rows: rows.length, clean_rows: clean.length, duplicate_rows: duplicateRows, rows_outside_period: outsidePeriod, excluded_rows: excludedRows }
      }
    };
  }
});
