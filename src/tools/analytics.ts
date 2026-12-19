// Funnel, retention and survey analysis from raw rows or simple totals.

import { z } from "zod";

import { dataInputShape, loadRows, toDate, toNumber, type Row } from "../data.js";
import { bullets, fmt, pct, table } from "../lib/format.js";
import { normalInv, wilsonInterval } from "../lib/stats.js";
import { defineTool } from "../tool.js";

export const analyzeFunnel = defineTool({
  name: "analyze_funnel",
  title: "Analyze a conversion funnel",
  description:
    "Compute step-by-step and overall conversion for a funnel and name the biggest drop. Either pass the step totals directly, or pass event rows with the " +
    "ordered step names; then a user counts at a step only if they also reached every earlier step. Read-only.",
  readOnly: true,
  input: {
    steps: z.array(z.object({ name: z.string(), count: z.number().min(0) })).min(2).optional().describe("Step totals in order, when you already have them"),
    ...dataInputShape,
    step_order: z.array(z.string()).min(2).optional().describe("With event rows: the event names that make up the funnel, in order"),
    user_field: z.string().default("user_id"),
    event_field: z.string().default("event")
  },
  async run(args, ctx) {
    let steps: Array<{ name: string; count: number }>;
    let origin = "step totals passed in";
    if (args.steps) {
      steps = args.steps;
    } else {
      if (!args.step_order) throw new Error("Pass either 'steps' (totals), or event rows together with 'step_order'.");
      const loaded = await loadRows(args, ctx);
      origin = loaded.origin;
      const usersByEvent = new Map<string, Set<string>>();
      for (const row of loaded.rows) {
        const event = String(row[args.event_field] ?? "").trim().toLowerCase();
        const user = String(row[args.user_field] ?? "").trim();
        if (!event || !user) continue;
        if (!usersByEvent.has(event)) usersByEvent.set(event, new Set());
        (usersByEvent.get(event) as Set<string>).add(user);
      }
      let reached: Set<string> | null = null;
      steps = args.step_order.map((name) => {
        const users = usersByEvent.get(name.toLowerCase()) ?? new Set<string>();
        const current: Set<string> = reached === null ? new Set(users) : new Set([...users].filter((user) => (reached as Set<string>).has(user)));
        reached = current;
        return { name, count: current.size };
      });
    }
    if (steps[0].count === 0) throw new Error(`The first step '${steps[0].name}' has no users, so there is no funnel to analyze.`);

    const rows = steps.map((step, index) => {
      const previous = index === 0 ? step.count : steps[index - 1].count;
      return {
        step: step.name,
        users: step.count,
        from_previous: index === 0 ? 1 : previous === 0 ? 0 : step.count / previous,
        from_start: step.count / steps[0].count,
        lost: index === 0 ? 0 : previous - step.count
      };
    });
    const worst = rows.slice(1).reduce((a, b) => (b.from_previous < a.from_previous ? b : a));
    const increases = rows.slice(1).filter((row) => row.lost < 0).map((row) => row.step);

    const markdown = [
      `**Overall conversion ${pct(rows[rows.length - 1].from_start)} (${fmt(steps[0].count, 0)} to ${fmt(steps[steps.length - 1].count, 0)}). Biggest drop: into '${worst.step}', where ${pct(1 - worst.from_previous)} of users are lost.**`,
      "",
      table(
        ["Step", "Users", "From previous step", "From start", "Lost"],
        rows.map((row, index) => [row.step, fmt(row.users, 0), index === 0 ? "" : pct(row.from_previous), pct(row.from_start), index === 0 ? "" : fmt(row.lost, 0)])
      ),
      "",
      `Source: ${origin}.` +
        (increases.length > 0 ? ` Warning: ${increases.join(", ")} has more users than the step before it, so the steps may be out of order or counted differently.` : "")
    ].join("\n");

    return { markdown, data: { steps: rows, biggest_drop: worst.step, overall_conversion: rows[rows.length - 1].from_start } };
  }
});

function periodStart(date: Date, period: "day" | "week" | "month"): number {
  const utc = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  if (period === "day") return utc;
  if (period === "month") return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1);
  const weekday = (new Date(utc).getUTCDay() + 6) % 7; // Monday is 0
  return utc - weekday * 86_400_000;
}

function periodsBetween(from: number, to: number, period: "day" | "week" | "month"): number {
  if (period === "month") {
    const a = new Date(from);
    const b = new Date(to);
    return (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + (b.getUTCMonth() - a.getUTCMonth());
  }
  return Math.round((to - from) / (period === "day" ? 86_400_000 : 7 * 86_400_000));
}

export const analyzeRetention = defineTool({
  name: "analyze_retention",
  title: "Analyze cohort retention",
  description:
    "Build a cohort retention table from activity rows (one row per user action with a date). Users are grouped by the day, week or month of their first activity, " +
    "and the table shows what share of each cohort was active again in each later period. Only periods a cohort could have reached are averaged. " +
    "Use it to see whether newer cohorts retain better than older ones. Read-only.",
  readOnly: true,
  input: {
    ...dataInputShape,
    user_field: z.string().default("user_id"),
    date_field: z.string().default("occurred_at"),
    period: z.enum(["day", "week", "month"]).default("week"),
    max_periods: z.number().int().min(1).max(24).default(8).describe("How many periods after the first to show")
  },
  async run(args, ctx) {
    const { rows, origin } = await loadRows(args, ctx);
    const activity = new Map<string, Set<number>>();
    let skipped = 0;
    for (const row of rows) {
      const user = String(row[args.user_field] ?? "").trim();
      const date = toDate(row[args.date_field]);
      if (!user || !date) {
        skipped += 1;
        continue;
      }
      if (!activity.has(user)) activity.set(user, new Set());
      (activity.get(user) as Set<number>).add(periodStart(date, args.period));
    }
    if (activity.size === 0) {
      throw new Error(`No usable rows: need '${args.user_field}' and a date in '${args.date_field}' (YYYY-MM-DD). Columns present: ${Object.keys(rows[0] ?? {}).join(", ") || "none"}.`);
    }

    const lastPeriod = Math.max(...[...activity.values()].flatMap((set) => [...set]));
    const cohorts = new Map<number, { size: number; active: number[] }>();
    for (const periods of activity.values()) {
      const first = Math.min(...periods);
      if (!cohorts.has(first)) cohorts.set(first, { size: 0, active: new Array(args.max_periods + 1).fill(0) });
      const cohort = cohorts.get(first) as { size: number; active: number[] };
      cohort.size += 1;
      for (const period of periods) {
        const offset = periodsBetween(first, period, args.period);
        if (offset >= 0 && offset <= args.max_periods) cohort.active[offset] += 1;
      }
    }

    const ordered = [...cohorts.entries()].sort((a, b) => a[0] - b[0]);
    const tableRows = ordered.map(([start, cohort]) => {
      const reachable = periodsBetween(start, lastPeriod, args.period);
      return {
        cohort: new Date(start).toISOString().slice(0, 10),
        size: cohort.size,
        retention: cohort.active.map((count, offset) => (offset <= reachable ? count / cohort.size : null))
      };
    });

    // Size-weighted average across the cohorts old enough to have reached each period.
    const average = Array.from({ length: args.max_periods + 1 }, (_, offset) => {
      const eligible = tableRows.filter((row) => row.retention[offset] !== null);
      const users = eligible.reduce((sum, row) => sum + row.size, 0);
      return users === 0 ? null : eligible.reduce((sum, row) => sum + (row.retention[offset] as number) * row.size, 0) / users;
    });

    const shown = Math.min(args.max_periods, Math.max(...tableRows.map((row) => row.retention.filter((value) => value !== null).length - 1)));
    const header = ["Cohort", "Users", ...Array.from({ length: shown }, (_, index) => `${args.period} ${index + 1}`)];
    const cell = (value: number | null) => (value === null ? "" : pct(value, 0));
    const firstReturn = average[1];

    const markdown = [
      `**${activity.size} users in ${ordered.length} ${args.period}ly cohorts.` +
        (firstReturn !== null && firstReturn !== undefined ? ` On average ${pct(firstReturn, 0)} are active again in ${args.period} 1.` : "") +
        "**",
      "",
      table(header, [
        ...tableRows.map((row) => [row.cohort, row.size, ...row.retention.slice(1, shown + 1).map(cell)]),
        ["Average", activity.size, ...average.slice(1, shown + 1).map(cell)]
      ]),
      "",
      `Source: ${origin}. A blank cell means the cohort is too recent to have reached that period.` + (skipped > 0 ? ` ${skipped} rows without a user or date were skipped.` : "")
    ].join("\n");

    return { markdown, data: { period: args.period, users: activity.size, cohorts: tableRows, average_retention: average, rows_skipped: skipped } };
  }
});

interface SurveySummary {
  segment: string;
  responses: number;
  score: number;
  ci_low: number;
  ci_high: number;
  detail: string;
}

function summarise(values: number[], segment: string, kind: "nps" | "csat", topBox: number, alpha: number): SurveySummary {
  const n = values.length;
  if (kind === "nps") {
    const promoters = values.filter((value) => value >= 9).length / n;
    const detractors = values.filter((value) => value <= 6).length / n;
    const nps = (promoters - detractors) * 100;
    const se = Math.sqrt((promoters + detractors - (promoters - detractors) ** 2) / n) * 100;
    const z = normalInv(1 - alpha / 2);
    return {
      segment,
      responses: n,
      score: nps,
      ci_low: Math.max(-100, nps - z * se),
      ci_high: Math.min(100, nps + z * se),
      detail: `${pct(promoters, 0)} promoters, ${pct(1 - promoters - detractors, 0)} passives, ${pct(detractors, 0)} detractors`
    };
  }
  const satisfied = values.filter((value) => value >= topBox).length;
  const interval = wilsonInterval(satisfied, n, alpha);
  return {
    segment,
    responses: n,
    score: (satisfied / n) * 100,
    ci_low: interval.low * 100,
    ci_high: interval.high * 100,
    detail: `${satisfied} of ${n} answered ${topBox} or higher`
  };
}

export const analyzeSurvey = defineTool({
  name: "analyze_survey",
  title: "Analyze an NPS or CSAT survey",
  description:
    "Compute NPS (0 to 10 answers: promoters 9 to 10 minus detractors 0 to 6) or CSAT (share of answers at or above a threshold) with a 95% confidence interval, " +
    "overall and by segment. Flags segments with too few responses to read and segment gaps that are inside the margin of error. Read-only.",
  readOnly: true,
  input: {
    ...dataInputShape,
    kind: z.enum(["nps", "csat"]).default("nps"),
    score_field: z.string().default("score").describe("Column holding the numeric answer"),
    segment_field: z.string().optional(),
    csat_satisfied_from: z.number().default(4).describe("CSAT: answers at or above this value count as satisfied (4 on a 1 to 5 scale)"),
    min_responses: z.number().int().min(1).default(30).describe("Segments with fewer responses are flagged as too small to read")
  },
  async run(args, ctx) {
    const { rows, origin } = await loadRows(args, ctx);
    const usable: Array<{ value: number; row: Row }> = [];
    for (const row of rows) {
      const value = toNumber(row[args.score_field]);
      if (value !== null) usable.push({ value, row });
    }
    if (usable.length === 0) {
      throw new Error(`No numeric answers in column '${args.score_field}'. Columns present: ${Object.keys(rows[0] ?? {}).join(", ") || "none"}.`);
    }
    if (args.kind === "nps" && usable.some((entry) => entry.value < 0 || entry.value > 10)) {
      throw new Error("NPS answers must be between 0 and 10. For a 1 to 5 satisfaction scale use kind 'csat'.");
    }

    const overall = summarise(usable.map((entry) => entry.value), "All responses", args.kind, args.csat_satisfied_from, 0.05);
    const segments: SurveySummary[] = [];
    if (args.segment_field) {
      const groups = new Map<string, number[]>();
      for (const entry of usable) {
        const key = String(entry.row[args.segment_field] ?? "").trim() || "(blank)";
        if (!groups.has(key)) groups.set(key, []);
        (groups.get(key) as number[]).push(entry.value);
      }
      for (const [segment, values] of groups) segments.push(summarise(values, segment, args.kind, args.csat_satisfied_from, 0.05));
      segments.sort((a, b) => b.score - a.score);
    }

    const unit = args.kind === "nps" ? "" : "%";
    const show = (summary: SurveySummary) => `${fmt(summary.score, 1)}${unit}`;
    const notes: string[] = [];
    const small = segments.filter((segment) => segment.responses < args.min_responses);
    if (small.length > 0) notes.push(`Too few responses to read on their own (under ${args.min_responses}): ${small.map((segment) => `${segment.segment} (${segment.responses})`).join(", ")}.`);
    if (segments.length >= 2) {
      const best = segments[0];
      const worst = segments[segments.length - 1];
      notes.push(
        best.ci_low > worst.ci_high
          ? `${best.segment} scores clearly higher than ${worst.segment}: their intervals do not overlap.`
          : `The gap between ${best.segment} and ${worst.segment} is inside the margin of error. Do not report it as a difference.`
      );
    }
    if (overall.responses < args.min_responses) notes.push(`Only ${overall.responses} responses in total. Treat the score as a rough signal.`);

    const markdown = [
      `**${args.kind.toUpperCase()} ${show(overall)} (95% interval ${fmt(overall.ci_low, 1)} to ${fmt(overall.ci_high, 1)}) from ${overall.responses} responses.** ${overall.detail}.`,
      ...(segments.length > 0
        ? [
            "",
            table(
              ["Segment", "Responses", args.kind.toUpperCase(), "95% interval", "Detail"],
              segments.map((segment) => [segment.segment, segment.responses, show(segment), `${fmt(segment.ci_low, 1)} to ${fmt(segment.ci_high, 1)}`, segment.detail])
            )
          ]
        : []),
      "",
      bullets(notes, `Source: ${origin}.`)
    ].join("\n");

    return { markdown, data: { kind: args.kind, overall, segments, rows_without_answer: rows.length - usable.length } };
  }
});
