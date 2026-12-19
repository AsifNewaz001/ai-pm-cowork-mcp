import assert from "node:assert/strict";
import test from "node:test";

import { near, setup } from "./helpers.js";

test("prioritize_backlog ranks by RICE, shows the working and never scores missing inputs as zero", async () => {
  const { call } = setup();
  const result = await call("prioritize_backlog", {
    capacity: 5,
    items: [
      { name: "A", reach: 1000, impact: 2, confidence: 0.8, effort: 4 },
      { name: "B", reach: 500, impact: 1, confidence: 1, effort: 1, evidence: "Counted from last month's logs" },
      { name: "C", reach: 2000, impact: 0.5, confidence: 0.5, effort: 2 },
      { name: "D", reach: 9000, impact: 3, confidence: 1 }
    ]
  });
  assert.deepEqual(result.data.ranking.map((item: { name: string }) => item.name), ["B", "A", "C"]);
  assert.deepEqual(result.data.ranking.map((item: { score: number }) => item.score), [500, 400, 250]);
  assert.equal(result.data.ranking[1].working, "1,000 x 2 x 0.8 / 4");
  assert.deepEqual(result.data.not_scored, [{ name: "D", missing: ["effort"] }]);
  assert.deepEqual(result.data.ranking.map((item: { above_cut_line: boolean }) => item.above_cut_line), [true, true, false]);
  assert.ok(result.data.flags.some((flag: string) => /^A: high confidence/.test(flag)));
  assert.ok(!result.data.flags.some((flag: string) => /^B: high confidence/.test(flag)));
});

test("prioritize_backlog supports ICE, WSJF and weighted scoring, and flags close calls", async () => {
  const { call } = setup();
  const ice = await call("prioritize_backlog", { method: "ice", items: [{ name: "x", impact: 5, confidence: 4, ease: 3 }, { name: "y", impact: 6, confidence: 5, ease: 2 }] });
  assert.deepEqual(ice.data.ranking.map((item: { score: number }) => item.score), [60, 60]);
  assert.ok(ice.data.flags.some((flag: string) => /within 10% of each other/.test(flag)));
  const wsjf = await call("prioritize_backlog", { method: "wsjf", items: [{ name: "x", business_value: 8, time_criticality: 5, risk_reduction: 2, job_size: 5 }] });
  assert.equal(wsjf.data.ranking[0].score, 3);
  const weighted = await call("prioritize_backlog", { method: "weighted", weights: { revenue: 3, retention: 1 }, items: [{ name: "x", scores: { revenue: 4, retention: 2 } }, { name: "y", scores: { revenue: 1 } }] });
  assert.equal(weighted.data.ranking[0].score, 3.5);
  assert.deepEqual(weighted.data.not_scored, [{ name: "y", missing: ["scores.retention"] }]);
  await assert.rejects(call("prioritize_backlog", { items: [{ name: "x", reach: 1, impact: 1, confidence: 80, effort: 1 }] }), /fraction between 0 and 1/);
  await assert.rejects(call("prioritize_backlog", { method: "weighted", items: [{ name: "x" }] }), /needs 'weights'/);
});

test("score_decision_matrix reports when one criterion decides the result", async () => {
  const { call } = setup();
  const result = await call("score_decision_matrix", {
    decision: "Build or buy",
    criteria: [{ name: "cost", weight: 1 }, { name: "speed", weight: 1 }],
    options: [{ name: "build", scores: { cost: 5, speed: 1 } }, { name: "buy", scores: { cost: 2, speed: 3.5 } }]
  });
  assert.equal(result.data.winner, "build");
  assert.deepEqual(result.data.ranking.map((item: { total: number }) => item.total), [3, 2.75]);
  assert.deepEqual(result.data.winner_changes_without, [{ criterion: "cost", winner: "buy" }]);
  assert.match(result.markdown, /fragile/);
  await assert.rejects(call("score_decision_matrix", { decision: "x", criteria: [{ name: "cost", weight: 1 }], options: [{ name: "a", scores: {} }, { name: "b", scores: { cost: 1 } }] }), /has no score for: cost/);
});

test("synthesize_feedback counts themes, detects convergence and removes personal data", async () => {
  const { call } = setup();
  const result = await call("synthesize_feedback", {
    rows: [
      { id: "f1", channel: "ticket", text: "My refund still has not arrived, email me at sam@example.com please." },
      { id: "f2", channel: "interview", text: "The refund process takes weeks and nobody answers." },
      { id: "f3", channel: "ticket", text: "Checkout is slow on my phone every single evening." },
      { id: "f4", channel: "ticket", text: "We translate the catalogue ourselves, it works fine." },
      { id: "f5", channel: "ticket", text: "" }
    ],
    source_field: "channel",
    themes: { refunds: { keywords: ["refund"], severity: 5 }, speed: { keywords: ["slow", "late"], severity: 2 } }
  });
  assert.equal(result.data.total_items, 4);
  assert.equal(result.data.unmatched_items, 1);
  const refunds = result.data.themes[0];
  assert.equal(refunds.theme, "refunds");
  assert.equal(refunds.mentions, 2);
  assert.equal(refunds.convergent, true);
  assert.equal(refunds.score, 15);
  assert.deepEqual(refunds.row_ids, ["f1", "f2"]);
  assert.equal(result.data.themes[1].mentions, 1); // "translate" must not match "late"
  assert.deepEqual(result.data.pii_categories_redacted, ["email"]);
  assert.ok(!result.markdown.includes("sam@example.com"));
});

test("synthesize_feedback on the example data: rising trend and an emerging phrase", async () => {
  const { call } = setup();
  const result = await call("synthesize_feedback", { source: "feedback", source_field: "source", segment_field: "segment", date_field: "created_at" });
  assert.equal(result.data.total_items, 150);
  const delays = result.data.themes.find((theme: { theme: string }) => theme.theme === "delivery_delays");
  assert.equal(delays.trend, "rising");
  assert.equal(result.data.emerging_phrases[0].phrase, "bulk upload");
  assert.ok(result.data.pii_categories_redacted.length === 0 || !result.markdown.includes("example.com"));
  await assert.rejects(call("synthesize_feedback", { rows: [{ comment: "hello there" }] }), /No text found in column 'text'/);
});

test("analyze_funnel from totals and from events", async () => {
  const { call } = setup();
  const totals = await call("analyze_funnel", { steps: [{ name: "a", count: 100 }, { name: "b", count: 40 }, { name: "c", count: 10 }] });
  assert.equal(totals.data.overall_conversion, 0.1);
  assert.equal(totals.data.biggest_drop, "c");
  const events = await call("analyze_funnel", {
    rows: [
      { user_id: "u1", event: "a" }, { user_id: "u1", event: "b" }, { user_id: "u1", event: "c" },
      { user_id: "u2", event: "a" }, { user_id: "u2", event: "c" },
      { user_id: "u3", event: "a" }, { user_id: "u3", event: "b" }, { user_id: "u3", event: "b" }
    ],
    step_order: ["a", "b", "c"]
  });
  assert.deepEqual(events.data.steps.map((step: { users: number }) => step.users), [3, 2, 1]);
  await assert.rejects(call("analyze_funnel", {}), /Pass either 'steps'/);
});

test("analyze_retention builds cohorts and averages only reachable periods", async () => {
  const { call } = setup();
  const result = await call("analyze_retention", {
    rows: [
      { user_id: "u1", occurred_at: "2026-03-02" }, { user_id: "u1", occurred_at: "2026-03-09" }, { user_id: "u1", occurred_at: "2026-03-16" },
      { user_id: "u2", occurred_at: "2026-03-03" }, { user_id: "u2", occurred_at: "2026-03-18" },
      { user_id: "u3", occurred_at: "2026-03-11" },
      { user_id: "", occurred_at: "2026-03-11" }
    ]
  });
  assert.equal(result.data.users, 3);
  assert.equal(result.data.rows_skipped, 1);
  assert.deepEqual(result.data.cohorts[0].retention.slice(0, 3), [1, 0.5, 1]);
  assert.deepEqual(result.data.cohorts[1].retention.slice(0, 3), [1, 0, null]);
  assert.ok(near(result.data.average_retention[1], 1 / 3, 1e-9));
  assert.equal(result.data.average_retention[2], 1);
});

test("analyze_survey computes NPS and CSAT with intervals and segment warnings", async () => {
  const { call } = setup();
  const nps = await call("analyze_survey", { rows: [10, 9, 9, 8, 7, 7, 6, 5, 3, 10].map((score) => ({ score })) });
  assert.ok(near(nps.data.overall.score, 10, 1e-9));
  assert.ok(nps.data.overall.ci_low < 10 && nps.data.overall.ci_high > 10);
  const csat = await call("analyze_survey", { kind: "csat", rows: [5, 4, 3, 2, 5].map((score) => ({ score })) });
  assert.ok(near(csat.data.overall.score, 60, 1e-9));
  const example = await call("analyze_survey", { source: "survey", segment_field: "segment" });
  assert.equal(example.data.overall.responses, 194);
  assert.match(example.markdown, /Too few responses to read on their own \(under 30\): Partner \(12\)/);
  await assert.rejects(call("analyze_survey", { rows: [{ score: 11 }] }), /between 0 and 10/);
});

test("size_market, calculate_unit_economics and grade_okrs show their working", async () => {
  const { call } = setup();
  const market = await call("size_market", {
    bottom_up: { potential_customers: { value: 10000, source: "Registry count" }, annual_revenue_per_customer: { value: 500 }, serviceable_share: { value: 0.4 }, obtainable_share: { value: 0.05 } },
    top_down: { total_market_value: { value: 6000000 }, serviceable_share: { value: 0.5 }, obtainable_share: { value: 0.25 } }
  });
  assert.deepEqual(market.data.estimates[0], { method: "Bottom-up", tam: 5000000, sam: 2000000, som: 100000 });
  assert.equal(market.data.estimates[1].som, 750000);
  assert.equal(market.data.unsourced_assumptions.length, 6);
  assert.ok(market.data.flags.some((flag: string) => /Top-down obtainable share is 25%/.test(flag)));
  await assert.rejects(call("size_market", { top_down: { total_market_value: { value: 1 }, serviceable_share: { value: 40 }, obtainable_share: { value: 0.1 } } }), /fraction between 0 and 1/);

  const unit = await call("calculate_unit_economics", { monthly_revenue_per_customer: 100, gross_margin: 0.8, monthly_churn_rate: 0.05, cac: 400 });
  assert.ok(near(unit.data.ltv, 1600, 1e-9) && near(unit.data.ltv_to_cac, 4, 1e-9) && near(unit.data.payback_months, 5, 1e-9));
  const derived = await call("calculate_unit_economics", { monthly_revenue_per_customer: 100, gross_margin: 0.8, monthly_churn_rate: 0.05, acquisition_spend: 40000, new_customers: 100 });
  assert.equal(derived.data.cac, 400);

  const okrs = await call("grade_okrs", {
    objectives: [{ objective: "Faster payouts", key_results: [{ name: "up", start: 10, target: 20, current: 17 }, { name: "down", start: 100, target: 50, current: 60 }, { name: "wrong way", start: 5, target: 10, current: 3 }] }]
  });
  assert.deepEqual(okrs.data.objectives[0].key_results.map((kr: { progress: number }) => Math.round(kr.progress * 100) / 100), [0.7, 0.8, 0]);
  assert.ok(near(okrs.data.objectives[0].score, 0.5, 1e-9));
  assert.ok(okrs.data.flags.some((flag: string) => /moved the wrong way/.test(flag)));
});

test("get_status_updates summarises the mock source and finds stalled records", async () => {
  const { call } = setup();
  const result = await call("get_status_updates", { stalled_after_hours: 72 });
  assert.equal(result.data.records, 90);
  assert.ok(result.data.stalled.length > 0);
  assert.ok(result.data.stalled.every((item: { status: string }) => !["delivered", "returned"].includes(item.status)));
  const one = await call("get_status_updates", { record_id: result.data.stalled[0].record_id });
  assert.equal(one.data.records, 1);
  const none = await call("get_status_updates", { record_id: "does-not-exist" });
  assert.equal(none.data.events, 0);
  await assert.rejects(call("get_status_updates", { source: "nope" }), /Unknown data source 'nope'/);
});
