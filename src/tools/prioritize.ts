// Backlog prioritisation and option comparison with every formula shown.

import { z } from "zod";

import { bullets, fmt, pct, table } from "../lib/format.js";
import { defineTool } from "../tool.js";

const itemSchema = z.object({
  name: z.string(),
  reach: z.number().min(0).optional().describe("RICE: people or accounts affected per period"),
  impact: z.number().min(0).optional().describe("RICE: 0.25 minimal, 0.5 low, 1 medium, 2 high, 3 massive. ICE: 1 to 10."),
  confidence: z.number().min(0).optional().describe("RICE: 0 to 1 (0.5 = 50%). ICE: 1 to 10."),
  effort: z.number().positive().optional().describe("RICE: person-months, or any consistent unit"),
  ease: z.number().min(0).optional().describe("ICE: 1 to 10, higher is easier"),
  business_value: z.number().min(0).optional().describe("WSJF"),
  time_criticality: z.number().min(0).optional().describe("WSJF"),
  risk_reduction: z.number().min(0).optional().describe("WSJF: risk reduction or opportunity enablement"),
  job_size: z.number().positive().optional().describe("WSJF"),
  scores: z.record(z.string(), z.number()).optional().describe("Weighted method: score per criterion"),
  evidence: z.string().optional().describe("What the estimates are based on")
});
type Item = z.infer<typeof itemSchema>;

type Method = "rice" | "ice" | "wsjf" | "weighted";

const REQUIRED: Record<Exclude<Method, "weighted">, Array<keyof Item>> = {
  rice: ["reach", "impact", "confidence", "effort"],
  ice: ["impact", "confidence", "ease"],
  wsjf: ["business_value", "time_criticality", "risk_reduction", "job_size"]
};

const FORMULA: Record<Method, string> = {
  rice: "reach x impact x confidence / effort",
  ice: "impact x confidence x ease",
  wsjf: "(business value + time criticality + risk reduction) / job size",
  weighted: "sum(weight x score) / sum(weights)"
};

function score(item: Item, method: Method, weights: Record<string, number>): { value: number; working: string } | { missing: string[] } {
  if (method === "weighted") {
    const missing = Object.keys(weights).filter((criterion) => item.scores?.[criterion] === undefined);
    if (missing.length > 0) return { missing: missing.map((criterion) => `scores.${criterion}`) };
    const totalWeight = Object.values(weights).reduce((sum, weight) => sum + weight, 0);
    const total = Object.entries(weights).reduce((sum, [criterion, weight]) => sum + weight * (item.scores as Record<string, number>)[criterion], 0);
    const working = Object.entries(weights)
      .map(([criterion, weight]) => `${fmt(weight)}x${fmt((item.scores as Record<string, number>)[criterion])}`)
      .join(" + ");
    return { value: total / totalWeight, working: `(${working}) / ${fmt(totalWeight)}` };
  }
  const missing = REQUIRED[method].filter((field) => item[field] === undefined);
  if (missing.length > 0) return { missing: missing.map(String) };
  if (method === "rice") {
    const { reach, impact, confidence, effort } = item as Required<Item>;
    return { value: (reach * impact * confidence) / effort, working: `${fmt(reach)} x ${fmt(impact)} x ${fmt(confidence)} / ${fmt(effort)}` };
  }
  if (method === "ice") {
    const { impact, confidence, ease } = item as Required<Item>;
    return { value: impact * confidence * ease, working: `${fmt(impact)} x ${fmt(confidence)} x ${fmt(ease)}` };
  }
  const { business_value, time_criticality, risk_reduction, job_size } = item as Required<Item>;
  return {
    value: (business_value + time_criticality + risk_reduction) / job_size,
    working: `(${fmt(business_value)} + ${fmt(time_criticality)} + ${fmt(risk_reduction)}) / ${fmt(job_size)}`
  };
}

export const prioritizeBacklog = defineTool({
  name: "prioritize_backlog",
  title: "Prioritize a backlog",
  description:
    "Rank a list of backlog items with a transparent scoring method and show the arithmetic for every item. Methods: rice (reach x impact x confidence / effort), " +
    "ice (impact x confidence x ease), wsjf (cost of delay / job size) and weighted (your own criteria and weights). " +
    "Items with missing inputs are listed, never silently scored as zero. Also flags pairs too close to call, high confidence stated without evidence, " +
    "and where a capacity budget cuts the list. Read-only.",
  readOnly: true,
  input: {
    items: z.array(itemSchema).min(1),
    method: z.enum(["rice", "ice", "wsjf", "weighted"]).default("rice"),
    weights: z.record(z.string(), z.number().positive()).optional().describe("Weighted method: weight per criterion, for example {revenue: 3, retention: 2, effort_saved: 1}"),
    capacity: z.number().positive().optional().describe("Total effort (RICE) or job size (WSJF) the team can take on; shows where the cut line falls"),
    close_call_pct: z.number().min(0).max(100).default(10).describe("Adjacent items whose scores differ by less than this percentage are flagged as too close to call")
  },
  run(args) {
    const method = args.method;
    if (method === "weighted" && (!args.weights || Object.keys(args.weights).length === 0)) {
      throw new Error("The weighted method needs 'weights', for example {revenue: 3, retention: 2}.");
    }
    if (method === "rice") {
      const bad = args.items.filter((item) => item.confidence !== undefined && item.confidence > 1);
      if (bad.length > 0) {
        throw new Error(`RICE confidence is a fraction between 0 and 1 (0.8 = 80%). Fix: ${bad.map((item) => item.name).join(", ")}.`);
      }
    }
    const weights = args.weights ?? {};

    const scored: Array<{ item: Item; value: number; working: string }> = [];
    const incomplete: Array<{ name: string; missing: string[] }> = [];
    for (const item of args.items) {
      const result = score(item, method, weights);
      if ("missing" in result) incomplete.push({ name: item.name, missing: result.missing });
      else scored.push({ item, ...result });
    }
    scored.sort((a, b) => b.value - a.value);

    const flags: string[] = [];
    for (let i = 0; i + 1 < scored.length; i += 1) {
      const top = scored[i].value;
      if (top > 0 && ((top - scored[i + 1].value) / top) * 100 < args.close_call_pct) {
        flags.push(`#${i + 1} ${scored[i].item.name} and #${i + 2} ${scored[i + 1].item.name} are within ${args.close_call_pct}% of each other. Treat their order as a judgment call.`);
      }
    }
    if (method === "rice" || method === "ice") {
      const threshold = method === "rice" ? 0.8 : 8;
      for (const entry of scored) {
        if ((entry.item.confidence as number) >= threshold && !entry.item.evidence) {
          flags.push(`${entry.item.name}: high confidence (${fmt(entry.item.confidence as number)}) with no evidence noted. Say what it is based on, or lower it.`);
        }
      }
    }

    const sizeOf = (item: Item) => (method === "rice" ? item.effort : method === "wsjf" ? item.job_size : undefined);
    let cutAfter: number | null = null;
    if (args.capacity !== undefined && (method === "rice" || method === "wsjf")) {
      let used = 0;
      cutAfter = 0;
      for (const entry of scored) {
        const size = sizeOf(entry.item) as number;
        if (used + size > args.capacity) break;
        used += size;
        cutAfter += 1;
      }
      flags.push(
        cutAfter === scored.length
          ? `All ${scored.length} scored items fit inside the capacity of ${fmt(args.capacity)}.`
          : `Capacity of ${fmt(args.capacity)} covers the top ${cutAfter} item${cutAfter === 1 ? "" : "s"} (${fmt(used)} used). Everything below the line waits.`
      );
    } else if (args.capacity !== undefined) {
      flags.push("capacity is only applied for the rice and wsjf methods, which carry an effort or size per item.");
    }

    const total = scored.reduce((sum, entry) => sum + entry.value, 0);
    const rows = scored.flatMap((entry, index) => {
      const row = [index + 1, entry.item.name, fmt(entry.value), entry.working, total > 0 ? pct(entry.value / total, 0) : "n/a"];
      return cutAfter !== null && index === cutAfter ? [["", "(capacity ends here)", "", "", ""], row] : [row];
    });

    const markdown = [
      `**Ranked by ${method.toUpperCase()}: ${FORMULA[method]}.**`,
      "",
      table(["Rank", "Item", "Score", "Working", "Share of total"], rows),
      "",
      "Not scored (missing inputs):",
      bullets(incomplete.map((entry) => `${entry.name}: needs ${entry.missing.join(", ")}`)),
      "",
      "Things to check before committing:",
      bullets(flags, "Nothing flagged.")
    ].join("\n");

    return {
      markdown,
      data: {
        method,
        formula: FORMULA[method],
        ranking: scored.map((entry, index) => ({ rank: index + 1, name: entry.item.name, score: entry.value, working: entry.working, above_cut_line: cutAfter === null ? null : index < cutAfter })),
        not_scored: incomplete,
        flags
      }
    };
  }
});

export const scoreDecisionMatrix = defineTool({
  name: "score_decision_matrix",
  title: "Score a decision matrix",
  description:
    "Compare two or more options against weighted criteria and show how robust the winner is. Give each criterion a weight and each option a score per criterion " +
    "(any consistent scale, for example 1 to 5). Returns the weighted totals, the margin between first and second, and which single criterion, if removed, " +
    "would change the winner. Use it for build-versus-buy, vendor choice or which bet to fund. Read-only.",
  readOnly: true,
  input: {
    decision: z.string().describe("The decision being made"),
    criteria: z.array(z.object({ name: z.string(), weight: z.number().positive() })).min(1),
    options: z.array(z.object({ name: z.string(), scores: z.record(z.string(), z.number()).describe("Score per criterion name") })).min(2)
  },
  run(args) {
    for (const option of args.options) {
      const missing = args.criteria.filter((criterion) => option.scores[criterion.name] === undefined).map((criterion) => criterion.name);
      if (missing.length > 0) throw new Error(`Option '${option.name}' has no score for: ${missing.join(", ")}.`);
    }
    const totalFor = (criteria: typeof args.criteria) => {
      const weightSum = criteria.reduce((sum, criterion) => sum + criterion.weight, 0);
      return args.options
        .map((option) => ({ name: option.name, total: criteria.reduce((sum, criterion) => sum + criterion.weight * option.scores[criterion.name], 0) / weightSum }))
        .sort((a, b) => b.total - a.total);
    };

    const ranking = totalFor(args.criteria);
    const winner = ranking[0];
    const runnerUp = ranking[1];
    const margin = winner.total === 0 ? 0 : (winner.total - runnerUp.total) / Math.abs(winner.total);

    const flips =
      args.criteria.length < 2
        ? []
        : args.criteria
            .map((criterion) => ({ criterion: criterion.name, winner: totalFor(args.criteria.filter((other) => other.name !== criterion.name))[0].name }))
            .filter((result) => result.winner !== winner.name);

    const robustness =
      flips.length === 0 && margin >= 0.05
        ? `${winner.name} wins whichever single criterion is removed, by a margin of ${pct(margin)} over ${runnerUp.name}.`
        : flips.length === 0
          ? `${winner.name} leads ${runnerUp.name} by only ${pct(margin)}. The order holds when any one criterion is removed, but the gap is small.`
          : `The result is fragile: without ${flips.map((flip) => `'${flip.criterion}'`).join(" or ")}, ${[...new Set(flips.map((flip) => flip.winner))].join(" or ")} would win. Check those scores and weights first.`;

    const markdown = [
      `**${args.decision}: ${winner.name} scores highest (${fmt(winner.total)}).** ${robustness}`,
      "",
      table(
        ["Option", ...args.criteria.map((criterion) => `${criterion.name} (w ${fmt(criterion.weight)})`), "Weighted total"],
        ranking.map((entry) => {
          const option = args.options.find((candidate) => candidate.name === entry.name) as (typeof args.options)[number];
          return [entry.name, ...args.criteria.map((criterion) => fmt(option.scores[criterion.name])), fmt(entry.total)];
        })
      )
    ].join("\n");

    return { markdown, data: { decision: args.decision, ranking, winner: winner.name, margin_over_runner_up: margin, winner_changes_without: flips } };
  }
});
