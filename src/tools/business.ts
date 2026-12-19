// Market sizing, unit economics and OKR grading: small calculators with their assumptions on show.

import { z } from "zod";

import { bullets, fmt, pct, table } from "../lib/format.js";
import { defineTool } from "../tool.js";

const assumption = (description: string) =>
  z.object({
    value: z.number().describe(description),
    source: z.string().optional().describe("Where the number comes from. Unsourced assumptions are listed in the result.")
  });

export const sizeMarket = defineTool({
  name: "size_market",
  title: "Size a market (TAM, SAM, SOM)",
  description:
    "Calculate total, serviceable and obtainable market from explicit assumptions, bottom-up (customers x revenue per customer), top-down (total market value x shares), " +
    "or both. When both are given the two are compared, because a large gap means one set of assumptions is wrong. Lists every assumption that has no source " +
    "and flags an obtainable share that is unusually high. Read-only.",
  readOnly: true,
  input: {
    currency: z.string().optional().describe("Defaults to the company currency in the config"),
    bottom_up: z
      .object({
        potential_customers: assumption("Number of customers who could ever buy this kind of product"),
        annual_revenue_per_customer: assumption("Average yearly revenue from one customer"),
        serviceable_share: assumption("Fraction (0 to 1) of those customers you can actually reach and serve"),
        obtainable_share: assumption("Fraction (0 to 1) of the serviceable market you can realistically win in the planning period")
      })
      .optional(),
    top_down: z
      .object({
        total_market_value: assumption("Yearly spend in the whole market"),
        serviceable_share: assumption("Fraction (0 to 1) of that spend in segments and regions you serve"),
        obtainable_share: assumption("Fraction (0 to 1) of the serviceable market you can realistically win")
      })
      .optional()
  },
  run(args, ctx) {
    if (!args.bottom_up && !args.top_down) throw new Error("Give bottom_up, top_down, or both.");
    const currency = args.currency ?? ctx.config.company.currency;
    const unsourced: string[] = [];
    const flags: string[] = [];
    const share = (name: string, item: { value: number; source?: string }) => {
      if (item.value < 0 || item.value > 1) throw new Error(`${name} must be a fraction between 0 and 1 (0.2 = 20%), got ${item.value}.`);
    };
    const track = (name: string, item: { value: number; source?: string }) => {
      if (!item.source) unsourced.push(name);
    };

    const estimates: Array<{ method: string; tam: number; sam: number; som: number }> = [];
    if (args.bottom_up) {
      const b = args.bottom_up;
      share("bottom_up.serviceable_share", b.serviceable_share);
      share("bottom_up.obtainable_share", b.obtainable_share);
      Object.entries(b).forEach(([name, item]) => track(`bottom_up.${name}`, item));
      const tam = b.potential_customers.value * b.annual_revenue_per_customer.value;
      const sam = tam * b.serviceable_share.value;
      estimates.push({ method: "Bottom-up", tam, sam, som: sam * b.obtainable_share.value });
      if (b.obtainable_share.value > 0.2) flags.push(`Bottom-up obtainable share is ${pct(b.obtainable_share.value, 0)}. Winning more than 20% of a serviceable market in one planning period is rare; say what makes it plausible.`);
    }
    if (args.top_down) {
      const t = args.top_down;
      share("top_down.serviceable_share", t.serviceable_share);
      share("top_down.obtainable_share", t.obtainable_share);
      Object.entries(t).forEach(([name, item]) => track(`top_down.${name}`, item));
      const sam = t.total_market_value.value * t.serviceable_share.value;
      estimates.push({ method: "Top-down", tam: t.total_market_value.value, sam, som: sam * t.obtainable_share.value });
      if (t.obtainable_share.value > 0.2) flags.push(`Top-down obtainable share is ${pct(t.obtainable_share.value, 0)}. Winning more than 20% of a serviceable market in one planning period is rare; say what makes it plausible.`);
    }
    if (estimates.length === 2) {
      const [a, b] = estimates;
      const ratio = Math.max(a.sam, b.sam) / Math.max(1e-9, Math.min(a.sam, b.sam));
      flags.push(
        ratio > 2
          ? `The two methods disagree on the serviceable market by a factor of ${fmt(ratio, 1)}. Reconcile the assumptions before quoting either number.`
          : `The two methods agree on the serviceable market within a factor of ${fmt(ratio, 1)}, which supports the estimate.`
      );
    } else {
      flags.push("Only one method was used. A second, independent method is the cheapest check on a market size.");
    }

    const markdown = [
      `**${estimates.map((estimate) => `${estimate.method}: obtainable ${currency} ${fmt(estimate.som, 0)} per year`).join("; ")}.**`,
      "",
      table(
        ["Method", `TAM (${currency})`, `SAM (${currency})`, `SOM (${currency})`],
        estimates.map((estimate) => [estimate.method, fmt(estimate.tam, 0), fmt(estimate.sam, 0), fmt(estimate.som, 0)])
      ),
      "",
      "Checks:",
      bullets(flags),
      "",
      "Assumptions with no source:",
      bullets(unsourced, "None. Every assumption has a source.")
    ].join("\n");

    return { markdown, data: { currency, estimates, flags, unsourced_assumptions: unsourced } };
  }
});

export const calculateUnitEconomics = defineTool({
  name: "calculate_unit_economics",
  title: "Calculate unit economics",
  description:
    "Calculate customer lifetime value, the LTV to CAC ratio and CAC payback from four inputs: revenue per customer per month, gross margin, monthly churn and " +
    "customer acquisition cost. LTV = monthly revenue x gross margin / monthly churn. Compares the result with common rules of thumb (ratio of 3 or more, " +
    "payback within 12 months) and labels them as rules of thumb, not laws. Read-only.",
  readOnly: true,
  input: {
    monthly_revenue_per_customer: z.number().positive(),
    gross_margin: z.number().gt(0).max(1).describe("Fraction, for example 0.7"),
    monthly_churn_rate: z.number().gt(0).lt(1).describe("Fraction of customers lost per month, for example 0.03"),
    cac: z.number().positive().optional().describe("Cost to acquire one customer"),
    acquisition_spend: z.number().positive().optional().describe("Alternative to cac: total sales and marketing spend in a period"),
    new_customers: z.number().positive().optional().describe("Alternative to cac: customers won in the same period"),
    currency: z.string().optional()
  },
  run(args, ctx) {
    const currency = args.currency ?? ctx.config.company.currency;
    let cac = args.cac;
    if (cac === undefined) {
      if (args.acquisition_spend === undefined || args.new_customers === undefined) {
        throw new Error("Give cac, or both acquisition_spend and new_customers.");
      }
      cac = args.acquisition_spend / args.new_customers;
    }
    const monthlyMargin = args.monthly_revenue_per_customer * args.gross_margin;
    const lifetimeMonths = 1 / args.monthly_churn_rate;
    const ltv = monthlyMargin * lifetimeMonths;
    const ratio = ltv / cac;
    const paybackMonths = cac / monthlyMargin;

    const reading: string[] = [
      ratio >= 3
        ? `LTV to CAC of ${fmt(ratio, 1)} is at or above the common 3:1 rule of thumb.`
        : ratio >= 1
          ? `LTV to CAC of ${fmt(ratio, 1)} is below the common 3:1 rule of thumb: each customer returns more than they cost, but with little room for overheads.`
          : `LTV to CAC of ${fmt(ratio, 1)} is below 1: each customer costs more to win than they return.`,
      paybackMonths <= 12
        ? `CAC is paid back in ${fmt(paybackMonths, 1)} months, inside the common 12-month rule of thumb.`
        : `CAC takes ${fmt(paybackMonths, 1)} months to pay back, longer than the common 12-month rule of thumb.`,
      paybackMonths > lifetimeMonths ? `Payback (${fmt(paybackMonths, 1)} months) is longer than the average customer lifetime (${fmt(lifetimeMonths, 1)} months). Most customers leave before they pay back.` : "",
      "This model assumes constant churn and no expansion revenue. Check it against a real cohort before relying on it."
    ].filter(Boolean);

    const markdown = [
      `**LTV ${currency} ${fmt(ltv, 0)}, CAC ${currency} ${fmt(cac, 0)}, ratio ${fmt(ratio, 1)}, payback ${fmt(paybackMonths, 1)} months.**`,
      "",
      table(
        ["Measure", "Value", "Working"],
        [
          ["Gross margin per customer per month", `${currency} ${fmt(monthlyMargin)}`, `${fmt(args.monthly_revenue_per_customer)} x ${fmt(args.gross_margin)}`],
          ["Average customer lifetime", `${fmt(lifetimeMonths, 1)} months`, `1 / ${fmt(args.monthly_churn_rate, 4)}`],
          ["Lifetime value (LTV)", `${currency} ${fmt(ltv)}`, `${fmt(monthlyMargin)} x ${fmt(lifetimeMonths, 1)}`],
          ["Acquisition cost (CAC)", `${currency} ${fmt(cac)}`, args.cac !== undefined ? "given" : `${fmt(args.acquisition_spend as number)} / ${fmt(args.new_customers as number)}`],
          ["LTV to CAC", fmt(ratio, 2), `${fmt(ltv)} / ${fmt(cac)}`],
          ["CAC payback", `${fmt(paybackMonths, 1)} months`, `${fmt(cac)} / ${fmt(monthlyMargin)}`]
        ]
      ),
      "",
      bullets(reading)
    ].join("\n");

    return { markdown, data: { currency, ltv, cac, ltv_to_cac: ratio, payback_months: paybackMonths, average_lifetime_months: lifetimeMonths, monthly_margin_per_customer: monthlyMargin } };
  }
});

export const gradeOkrs = defineTool({
  name: "grade_okrs",
  title: "Grade OKRs",
  description:
    "Score key results from their start, target and current values: progress = (current - start) / (target - start), limited to 0 to 1, and works for " +
    "targets that go down as well as up. Averages key results into an objective score (optionally weighted) and flags results that moved the wrong way, " +
    "objectives where everything scored 1.0 (targets may have been too easy) and key results with no measurable target. Read-only.",
  readOnly: true,
  input: {
    objectives: z
      .array(
        z.object({
          objective: z.string(),
          key_results: z
            .array(
              z.object({
                name: z.string(),
                start: z.number(),
                target: z.number(),
                current: z.number(),
                weight: z.number().positive().default(1)
              })
            )
            .min(1)
        })
      )
      .min(1)
  },
  run(args) {
    const flags: string[] = [];
    const objectives = args.objectives.map((objective) => {
      const results = objective.key_results.map((kr) => {
        const span = kr.target - kr.start;
        if (span === 0) {
          flags.push(`${objective.objective} / ${kr.name}: target equals the starting value, so progress cannot be measured.`);
          return { ...kr, progress: null as number | null, raw: null as number | null };
        }
        const raw = (kr.current - kr.start) / span;
        if (raw < 0) flags.push(`${objective.objective} / ${kr.name}: moved the wrong way (from ${fmt(kr.start)} to ${fmt(kr.current)}, target ${fmt(kr.target)}).`);
        return { ...kr, progress: Math.min(1, Math.max(0, raw)), raw };
      });
      const measurable = results.filter((kr) => kr.progress !== null);
      const weight = measurable.reduce((sum, kr) => sum + kr.weight, 0);
      const score = weight === 0 ? null : measurable.reduce((sum, kr) => sum + (kr.progress as number) * kr.weight, 0) / weight;
      if (measurable.length > 1 && measurable.every((kr) => kr.progress === 1)) {
        flags.push(`${objective.objective}: every key result scored 1.0. Either a strong quarter, or the targets were set too low.`);
      }
      return { objective: objective.objective, score, key_results: results };
    });

    const label = (score: number | null) => (score === null ? "not measurable" : score >= 0.7 ? "on track" : score >= 0.4 ? "at risk" : "off track");
    const markdown = [
      `**${objectives.map((objective) => `${objective.objective}: ${objective.score === null ? "n/a" : fmt(objective.score, 2)} (${label(objective.score)})`).join("; ")}.**`,
      "",
      table(
        ["Objective", "Key result", "Start", "Target", "Current", "Progress"],
        objectives.flatMap((objective) =>
          objective.key_results.map((kr) => [objective.objective, kr.name, fmt(kr.start), fmt(kr.target), fmt(kr.current), kr.progress === null ? "n/a" : fmt(kr.progress, 2)])
        )
      ),
      "",
      "Scale: 0.7 and above on track, 0.4 to 0.7 at risk, below 0.4 off track.",
      "",
      "Flags:",
      bullets(flags, "None.")
    ].join("\n");

    return { markdown, data: { objectives, flags } };
  }
});
