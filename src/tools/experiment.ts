// Experiment analysis and planning. All statistics are computed here, not by the model.

import { z } from "zod";

import { bullets, fmt, pct, pValue, signedPct, table } from "../lib/format.js";
import { normalInv, sampleRatioMismatch, sampleSizeMeans, sampleSizeProportions, twoProportionTest, welchTest } from "../lib/stats.js";
import { defineTool } from "../tool.js";

const groupShape = {
  name: z.string().optional(),
  users: z.number().int().positive().describe("Users (or sessions) assigned to this group"),
  conversions: z.number().int().min(0).optional().describe("For conversion metrics: users who converted"),
  mean: z.number().optional().describe("For mean metrics: average value per user"),
  sd: z.number().min(0).optional().describe("For mean metrics: standard deviation")
};

const guardrailSchema = z.object({
  name: z.string(),
  higher_is_better: z.boolean().default(true),
  control: z.object({ users: z.number().int().positive(), conversions: z.number().int().min(0) }),
  variant: z.object({ users: z.number().int().positive(), conversions: z.number().int().min(0) })
});

interface VariantResult {
  name: string;
  control_value: number;
  variant_value: number;
  absolute_diff: number;
  relative_lift: number | null;
  ci_low: number;
  ci_high: number;
  p_value: number;
  significant: boolean;
  smallest_detectable_diff: number;
  call: "win" | "loss" | "no_clear_difference";
}

export const analyzeExperiment = defineTool({
  name: "analyze_experiment",
  title: "Analyze an A/B experiment",
  description:
    "Analyze an A/B test from group totals: lift, confidence interval and p-value for each variant against control, a sample ratio mismatch check, " +
    "and what size of effect the test could reliably have detected. Conversion metrics use a two-proportion z-test; mean metrics (revenue per user, time on task) " +
    "use Welch's t-test. With several variants the significance level is Bonferroni-corrected. Returns a plain verdict: ship candidate, harmful, " +
    "inconclusive, or do not trust the result. Read-only.",
  readOnly: true,
  input: {
    metric: z.string().default("conversion rate").describe("Name of the primary metric"),
    metric_type: z.enum(["conversion", "mean"]).default("conversion"),
    higher_is_better: z.boolean().default(true),
    control: z.object(groupShape),
    variants: z.array(z.object(groupShape)).min(1),
    alpha: z.number().gt(0).lt(0.5).default(0.05).describe("Significance level"),
    expected_split: z.array(z.number().positive()).optional().describe("Planned traffic shares, control first (for example [50, 50]). Defaults to an equal split."),
    guardrails: z.array(guardrailSchema).optional().describe("Secondary conversion metrics that must not get worse, compared between control and the first variant")
  },
  run(args) {
    const groups = [args.control, ...args.variants];
    if (args.metric_type === "conversion") {
      groups.forEach((group, index) => {
        if (group.conversions === undefined) throw new Error(`Group ${index === 0 ? "control" : group.name ?? `variant ${index}`} needs 'conversions' for a conversion metric.`);
        if (group.conversions > group.users) throw new Error("conversions cannot exceed users.");
      });
    } else {
      groups.forEach((group, index) => {
        if (group.mean === undefined || group.sd === undefined) {
          throw new Error(`Group ${index === 0 ? "control" : group.name ?? `variant ${index}`} needs 'mean' and 'sd' for a mean metric.`);
        }
      });
    }
    if (args.expected_split && args.expected_split.length !== groups.length) {
      throw new Error(`expected_split needs ${groups.length} values (control first), got ${args.expected_split.length}.`);
    }

    const split = args.expected_split ?? groups.map(() => 1);
    const srm = sampleRatioMismatch(groups.map((group) => group.users), split);
    const srmFailed = srm.pValue < 0.001;

    const comparisons = args.variants.length;
    const alpha = args.alpha / comparisons;
    const powerZ = normalInv(1 - alpha / 2) + normalInv(0.8);

    const results: VariantResult[] = args.variants.map((variant, index) => {
      const name = variant.name ?? (comparisons === 1 ? "variant" : `variant ${index + 1}`);
      const stats =
        args.metric_type === "conversion"
          ? (() => {
              const test = twoProportionTest(args.control.conversions as number, args.control.users, variant.conversions as number, variant.users, alpha);
              return { a: test.rateA, b: test.rateB, diff: test.absoluteDiff, lift: test.relativeLift, low: test.ciLow, high: test.ciHigh, p: test.pValue, se: test.standardError };
            })()
          : (() => {
              const test = welchTest(args.control.mean as number, args.control.sd as number, args.control.users, variant.mean as number, variant.sd as number, variant.users, alpha);
              return { a: args.control.mean as number, b: variant.mean as number, diff: test.diff, lift: test.relativeLift, low: test.ciLow, high: test.ciHigh, p: test.pValue, se: test.standardError };
            })();
      const significant = stats.p < alpha;
      const improved = args.higher_is_better ? stats.diff > 0 : stats.diff < 0;
      return {
        name,
        control_value: stats.a,
        variant_value: stats.b,
        absolute_diff: stats.diff,
        relative_lift: stats.lift,
        ci_low: stats.low,
        ci_high: stats.high,
        p_value: stats.p,
        significant,
        smallest_detectable_diff: powerZ * stats.se,
        call: significant ? (improved ? "win" : "loss") : "no_clear_difference"
      };
    });

    const guardrails = (args.guardrails ?? []).map((guardrail) => {
      const test = twoProportionTest(guardrail.control.conversions, guardrail.control.users, guardrail.variant.conversions, guardrail.variant.users, args.alpha);
      const worse = guardrail.higher_is_better ? test.absoluteDiff < 0 : test.absoluteDiff > 0;
      return {
        name: guardrail.name,
        control_rate: test.rateA,
        variant_rate: test.rateB,
        p_value: test.pValue,
        breached: worse && test.pValue < args.alpha
      };
    });
    const breached = guardrails.filter((guardrail) => guardrail.breached);

    const wins = results.filter((result) => result.call === "win");
    const losses = results.filter((result) => result.call === "loss");
    let verdict: string;
    let verdictCode: "do_not_trust" | "ship_candidate" | "guardrail_breach" | "harmful" | "inconclusive";
    if (srmFailed) {
      verdictCode = "do_not_trust";
      verdict = "Do not trust this result. The group sizes do not match the planned split, which usually means a bug in assignment or tracking. Fix that and rerun.";
    } else if (wins.length > 0 && breached.length > 0) {
      verdictCode = "guardrail_breach";
      verdict = `The primary metric improved, but a guardrail got significantly worse (${breached.map((item) => item.name).join(", ")}). Do not ship as is.`;
    } else if (wins.length > 0) {
      verdictCode = "ship_candidate";
      verdict = `Ship candidate: ${wins.map((item) => item.name).join(", ")} beat control on ${args.metric} with statistical significance.`;
    } else if (losses.length > 0) {
      verdictCode = "harmful";
      verdict = `Harmful: ${losses.map((item) => item.name).join(", ")} did significantly worse than control on ${args.metric}. Do not ship.`;
    } else {
      verdictCode = "inconclusive";
      verdict = "Inconclusive: no variant is significantly different from control. This is not proof of no effect; see what the test could detect below.";
    }

    const isRate = args.metric_type === "conversion";
    const show = (value: number) => (isRate ? pct(value, 2) : fmt(value, 3));
    const showDiff = (value: number) => (isRate ? `${value >= 0 ? "+" : ""}${(value * 100).toFixed(2)} pp` : `${value >= 0 ? "+" : ""}${fmt(value, 3)}`);

    const notes: string[] = [
      `Sample ratio check: p = ${pValue(srm.pValue)} (${srmFailed ? "FAILED, below 0.001" : "passed"}). Observed users: ${groups.map((group) => group.users).join(" / ")}.`
    ];
    if (comparisons > 1) notes.push(`${comparisons} variants compared, so each is tested at alpha ${alpha.toFixed(4)} (Bonferroni correction of ${args.alpha}).`);
    for (const result of results) {
      if (!result.significant) {
        notes.push(`${result.name}: with this sample the test could reliably detect a difference of about ${showDiff(result.smallest_detectable_diff)} or more (80% power). Smaller effects would be missed.`);
      }
    }
    for (const guardrail of guardrails) {
      notes.push(`Guardrail ${guardrail.name}: ${pct(guardrail.control_rate, 2)} vs ${pct(guardrail.variant_rate, 2)}, p = ${pValue(guardrail.p_value)} (${guardrail.breached ? "BREACHED" : "ok"}).`);
    }

    const markdown = [
      `**${verdict}**`,
      "",
      table(
        ["Group", args.metric, "Difference", "Relative lift", `${((1 - alpha) * 100).toFixed(alpha === args.alpha ? 0 : 2)}% CI of difference`, "p-value"],
        [
          ["control", show(results[0].control_value), "", "", "", ""],
          ...results.map((result) => [
            result.name,
            show(result.variant_value),
            showDiff(result.absolute_diff),
            result.relative_lift === null ? "n/a" : signedPct(result.relative_lift),
            `${showDiff(result.ci_low)} to ${showDiff(result.ci_high)}`,
            pValue(result.p_value)
          ])
        ]
      ),
      "",
      bullets(notes)
    ].join("\n");

    return {
      markdown,
      data: {
        verdict: verdictCode,
        metric: args.metric,
        alpha_per_comparison: alpha,
        sample_ratio_mismatch: { p_value: srm.pValue, failed: srmFailed },
        variants: results,
        guardrails
      }
    };
  }
});

export const planExperiment = defineTool({
  name: "plan_experiment",
  title: "Plan an experiment's sample size",
  description:
    "Work out how many users each group needs, and how many days that takes, before an A/B test starts. Give the baseline and the smallest effect worth detecting. " +
    "For a conversion metric pass baseline_rate and either a relative or an absolute minimum detectable effect; for a mean metric pass baseline_sd and mde_absolute. " +
    "Use it to avoid running a test that cannot answer the question. Read-only.",
  readOnly: true,
  input: {
    metric_type: z.enum(["conversion", "mean"]).default("conversion"),
    baseline_rate: z.number().gt(0).lt(1).optional().describe("Current conversion rate as a fraction, for example 0.10"),
    mde_relative: z.number().gt(0).optional().describe("Smallest relative lift worth detecting, as a fraction (0.10 means +10% on the baseline)"),
    mde_absolute: z.number().gt(0).optional().describe("Smallest absolute change worth detecting (0.02 means two percentage points for a rate)"),
    baseline_sd: z.number().gt(0).optional().describe("For mean metrics: standard deviation of the metric per user"),
    alpha: z.number().gt(0).lt(0.5).default(0.05),
    power: z.number().gt(0.5).lt(1).default(0.8),
    groups: z.number().int().min(2).max(10).default(2).describe("Number of groups including control"),
    daily_users: z.number().positive().optional().describe("Eligible users per day across all groups, to estimate duration")
  },
  run(args) {
    const comparisons = args.groups - 1;
    const alpha = args.alpha / comparisons;
    let perGroup: number;
    let assumption: string;

    if (args.metric_type === "conversion") {
      if (args.baseline_rate === undefined) throw new Error("A conversion metric needs baseline_rate.");
      if ((args.mde_relative === undefined) === (args.mde_absolute === undefined)) {
        throw new Error("Give exactly one of mde_relative or mde_absolute.");
      }
      const target = args.mde_absolute !== undefined ? args.baseline_rate + args.mde_absolute : args.baseline_rate * (1 + (args.mde_relative as number));
      if (target >= 1) throw new Error("The baseline plus the minimum detectable effect must stay below 100%.");
      perGroup = sampleSizeProportions(args.baseline_rate, target, alpha, args.power);
      assumption = `Detect a change from ${pct(args.baseline_rate, 2)} to ${pct(target, 2)}`;
    } else {
      if (args.baseline_sd === undefined || args.mde_absolute === undefined) throw new Error("A mean metric needs baseline_sd and mde_absolute.");
      perGroup = sampleSizeMeans(args.baseline_sd, args.mde_absolute, alpha, args.power);
      assumption = `Detect a change of ${fmt(args.mde_absolute, 3)} in a metric with standard deviation ${fmt(args.baseline_sd, 3)}`;
    }

    const total = perGroup * args.groups;
    const days = args.daily_users ? Math.ceil(total / args.daily_users) : null;
    const notes = [
      `${assumption}, two-sided test, alpha ${alpha.toFixed(4)}${comparisons > 1 ? ` (Bonferroni for ${comparisons} comparisons)` : ""}, power ${pct(args.power, 0)}.`,
      "Decide the sample size before starting and do not stop early because the result looks good."
    ];
    if (days !== null) {
      notes.push(`At ${fmt(args.daily_users as number, 0)} eligible users per day this takes about ${days} days.`);
      if (days < 7) notes.push("Run for at least one full week anyway, so weekday and weekend behaviour are both covered.");
      if (days > 42) notes.push("More than six weeks is rarely practical. Accept a larger minimum detectable effect, or test a bolder change.");
    }

    return {
      markdown: [`**${fmt(perGroup, 0)} users per group, ${fmt(total, 0)} in total.**`, "", bullets(notes)].join("\n"),
      data: { users_per_group: perGroup, total_users: total, estimated_days: days, alpha_per_comparison: alpha, power: args.power }
    };
  }
});
