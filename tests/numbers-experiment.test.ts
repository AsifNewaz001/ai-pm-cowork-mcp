import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import { EXAMPLES_DIR } from "../src/config.js";
import { near, setup } from "./helpers.js";

const ROWS = [
  { id: "1", date: "2026-03-02", status: "delivered", amount: "100", test: "false" },
  { id: "2", date: "2026-03-05", status: "delivered", amount: "50", test: "false" },
  { id: "2", date: "2026-03-05", status: "delivered", amount: "50", test: "false" }, // exported twice
  { id: "3", date: "2026-02-27", status: "delivered", amount: "70", test: "false" }, // February
  { id: "4", date: "2026-03-09", status: "delivered", amount: "500", test: "true" }, // test order
  { id: "5", date: "2026-03-10", status: "returned", amount: "30", test: "false" }
];
const BASE = { rows: ROWS, id_field: "id", date_field: "date", period_start: "2026-03-01", period_end: "2026-03-31", exclude: [{ field: "test", op: "eq", value: true }] };
const revenue = { aggregation: "sum", field: "amount" };

test("check_reported_numbers recomputes and names the contamination", async () => {
  const { call } = setup();
  const result = await call("check_reported_numbers", {
    ...BASE,
    claims: [
      { label: "revenue with duplicates", reported: 230, definition: revenue },
      { label: "revenue with February", reported: 250, definition: revenue },
      { label: "revenue with test orders", reported: 680, definition: revenue },
      { label: "revenue uncleaned", reported: 800, definition: revenue },
      { label: "revenue rounded", reported: 181, definition: revenue },
      { label: "revenue too low", reported: 150, definition: revenue },
      { label: "delivered", reported: 2, definition: { aggregation: "count", filter: [{ field: "status", op: "eq", value: "delivered" }] } }
    ]
  });
  const byLabel = Object.fromEntries(result.data.results.map((item: { label: string }) => [item.label, item]));
  assert.equal(byLabel["revenue with duplicates"].recomputed, 180);
  assert.equal(byLabel["revenue with duplicates"].verdict, "overstated");
  assert.match(byLabel["revenue with duplicates"].likely_cause, /duplicate records/);
  assert.match(byLabel["revenue with February"].likely_cause, /outside the reporting period/);
  assert.match(byLabel["revenue with test orders"].likely_cause, /excluded records/);
  assert.match(byLabel["revenue uncleaned"].likely_cause, /nothing is cleaned/);
  assert.equal(byLabel["revenue rounded"].verdict, "matches");
  assert.equal(byLabel["revenue too low"].verdict, "understated");
  assert.equal(byLabel["revenue too low"].likely_cause, null);
  assert.equal(byLabel.delivered.verdict, "matches");
  assert.deepEqual(result.data.summary, { claims: 7, overstated: 4, understated: 1, matches: 2 });
  assert.deepEqual(result.data.data_quality, { raw_rows: 6, clean_rows: 3, duplicate_rows: 1, rows_outside_period: 1, excluded_rows: 1 });
  assert.match(result.markdown, /4 of 7 reported numbers overstate performance/);
});

test("check_reported_numbers treats a lower-is-better metric the right way round", async () => {
  const { call } = setup();
  const returnRate = { aggregation: "ratio", numerator_filter: [{ field: "status", op: "eq", value: "returned" }], as_percent: true };
  const result = await call("check_reported_numbers", { ...BASE, claims: [{ label: "return rate", reported: 20, definition: returnRate, higher_is_better: false }] });
  assert.ok(near(result.data.results[0].recomputed, 33.333, 1e-2));
  assert.equal(result.data.results[0].verdict, "overstated");
  assert.match(result.markdown, /OVERSTATED \(lower is better\)/);
});

test("check_reported_numbers on the example report finds the three planted errors", async () => {
  const { call } = setup();
  const example = JSON.parse(fs.readFileSync(path.join(EXAMPLES_DIR, "weekly_report.json"), "utf-8"));
  const result = await call("check_reported_numbers", example.arguments);
  const verdicts = result.data.results.map((item: { verdict: string }) => item.verdict);
  assert.deepEqual(verdicts, ["overstated", "overstated", "matches", "overstated"]);
  assert.equal(result.data.results[0].recomputed, example.truth.orders_delivered);
  assert.ok(near(result.data.results[1].recomputed, example.truth.gmv, 0.01));
  assert.equal(result.data.results[3].recomputed, example.truth.active_customers);
  assert.match(result.data.results[0].likely_cause, /duplicate/);
  assert.match(result.data.results[1].likely_cause, /outside the reporting period/);
  assert.match(result.data.results[3].likely_cause, /excluded records/);
});

test("check_reported_numbers explains bad input", async () => {
  const { call } = setup();
  await assert.rejects(call("check_reported_numbers", { rows: ROWS, claims: [{ label: "x", reported: 1, metric: "no_such_metric" }] }), /not defined in the config/);
  await assert.rejects(call("check_reported_numbers", { rows: ROWS, period_start: "2026-03-01", claims: [{ label: "x", reported: 1, definition: revenue }] }), /need date_field/);
  await assert.rejects(call("check_reported_numbers", { claims: [{ label: "x", reported: 1, definition: revenue }] }), /exactly one of rows, file or source/);
  await assert.rejects(call("check_reported_numbers", { rows: ROWS, claims: [] }), /Invalid input/);
});

test("analyze_experiment: a clear win", async () => {
  const { call } = setup();
  const result = await call("analyze_experiment", { control: { users: 1000, conversions: 100 }, variants: [{ users: 1000, conversions: 130 }] });
  assert.equal(result.data.verdict, "ship_candidate");
  assert.ok(near(result.data.variants[0].p_value, 0.0355, 5e-4));
  assert.equal(result.data.sample_ratio_mismatch.failed, false);
  assert.match(result.markdown, /\+3\.00 pp/);
});

test("analyze_experiment: an uneven split is not trusted, whatever the metric says", async () => {
  const { call } = setup();
  const result = await call("analyze_experiment", { control: { users: 1000, conversions: 100 }, variants: [{ users: 1200, conversions: 180 }] });
  assert.equal(result.data.verdict, "do_not_trust");
  assert.equal(result.data.sample_ratio_mismatch.failed, true);
  const planned = await call("analyze_experiment", { control: { users: 900, conversions: 90 }, variants: [{ users: 100, conversions: 10 }], expected_split: [9, 1] });
  assert.equal(planned.data.sample_ratio_mismatch.failed, false);
});

test("analyze_experiment: inconclusive results say what could be detected", async () => {
  const { call } = setup();
  const result = await call("analyze_experiment", { control: { users: 1000, conversions: 100 }, variants: [{ users: 1000, conversions: 105 }] });
  assert.equal(result.data.verdict, "inconclusive");
  assert.ok(result.data.variants[0].smallest_detectable_diff > 0.03);
  assert.match(result.markdown, /could reliably detect a difference of about/);
});

test("analyze_experiment: guardrails, losses, means and several variants", async () => {
  const { call } = setup();
  const breach = await call("analyze_experiment", {
    control: { users: 1000, conversions: 100 },
    variants: [{ users: 1000, conversions: 130 }],
    guardrails: [{ name: "refund requests", higher_is_better: false, control: { users: 1000, conversions: 50 }, variant: { users: 1000, conversions: 90 } }]
  });
  assert.equal(breach.data.verdict, "guardrail_breach");
  const loss = await call("analyze_experiment", { control: { users: 1000, conversions: 130 }, variants: [{ users: 1000, conversions: 100 }] });
  assert.equal(loss.data.verdict, "harmful");
  const lowerBetter = await call("analyze_experiment", { higher_is_better: false, control: { users: 1000, conversions: 130 }, variants: [{ users: 1000, conversions: 100 }] });
  assert.equal(lowerBetter.data.verdict, "ship_candidate");
  const mean = await call("analyze_experiment", { metric_type: "mean", control: { users: 50, mean: 10, sd: 2 }, variants: [{ users: 50, mean: 11, sd: 2 }] });
  assert.equal(mean.data.verdict, "ship_candidate");
  assert.ok(near(mean.data.variants[0].p_value, 0.0141, 5e-4));
  const two = await call("analyze_experiment", { control: { users: 1000, conversions: 100 }, variants: [{ name: "a", users: 1000, conversions: 130 }, { name: "b", users: 1000, conversions: 104 }] });
  assert.equal(two.data.alpha_per_comparison, 0.025);
  assert.equal(two.data.verdict, "inconclusive"); // p = 0.0355 does not clear the corrected 0.025
});

test("analyze_experiment rejects impossible input", async () => {
  const { call } = setup();
  await assert.rejects(call("analyze_experiment", { control: { users: 100, conversions: 120 }, variants: [{ users: 100, conversions: 10 }] }), /cannot exceed users/);
  await assert.rejects(call("analyze_experiment", { metric_type: "mean", control: { users: 100, mean: 1 }, variants: [{ users: 100, mean: 2, sd: 1 }] }), /needs 'mean' and 'sd'/);
  await assert.rejects(call("analyze_experiment", { control: { users: 100, conversions: 10 }, variants: [{ users: 100, conversions: 10 }], expected_split: [1, 1, 1] }), /expected_split needs 2 values/);
});

test("plan_experiment gives the textbook sample size and a duration", async () => {
  const { call } = setup();
  const result = await call("plan_experiment", { baseline_rate: 0.1, mde_absolute: 0.02, daily_users: 1000 });
  assert.equal(result.data.users_per_group, 3841);
  assert.equal(result.data.estimated_days, 8);
  const relative = await call("plan_experiment", { baseline_rate: 0.1, mde_relative: 0.2 });
  assert.equal(relative.data.users_per_group, 3841);
  const mean = await call("plan_experiment", { metric_type: "mean", baseline_sd: 10, mde_absolute: 2 });
  assert.equal(mean.data.users_per_group, 393);
  await assert.rejects(call("plan_experiment", { baseline_rate: 0.1 }), /exactly one of mde_relative or mde_absolute/);
});
