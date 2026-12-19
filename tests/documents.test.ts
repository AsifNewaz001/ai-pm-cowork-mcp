import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import { setup } from "./helpers.js";

const GOOD_PRD = `# Payout status page

Owner: product lead for Payments.

## Problem
Sellers contact support to ask where their payout is. It was the top contact reason last quarter (source: support-export).

## Users
Sellers who receive weekly payouts.

## Goals
Sellers can see the state of every payout without contacting support.

## Non-goals
Changing the payout schedule.

## Requirements
- Show each payout with its state and expected date.

## Success metrics
Reduce payout contacts from 400 to 280 per month by the end of the third quarter (source: support-export).

## Risks
The bank status feed may lag. Owner: engineering lead.

## Timeline
Design in July, build in August, launch in September.
`;
const EVIDENCE = [{ source_id: "support-export", content: "Payout contacts: 400 per month. Target agreed with support: 280." }];

test("draft_prd sorts notes into sections and lists the gaps without inventing content", async () => {
  const { call } = setup();
  const result = await call("draft_prd", {
    title: "Payout status",
    notes: [
      "- Sellers complain that payouts take too long, it is a real pain today",
      "- Must show payout status on the dashboard",
      "- Target: reduce payout tickets by 30% by end of Q3",
      "- Out of scope: changing the payout schedule",
      "- Risk: depends on the bank API",
      "- Who approves the copy?"
    ].join("\n")
  });
  const sections = result.data.sections;
  assert.equal(sections.problem.length, 1);
  assert.deepEqual(sections.requirements, ["Must show payout status on the dashboard"]);
  assert.deepEqual(sections["success metrics"], ["Target: reduce payout tickets by 30% by end of Q3"]);
  assert.deepEqual(sections["non-goals"], ["Out of scope: changing the payout schedule"]);
  assert.deepEqual(sections.risks, ["Risk: depends on the bank API"]);
  assert.deepEqual(result.data.open_questions, ["Who approves the copy?"]);
  assert.deepEqual(result.data.gaps, ["users", "goals", "timeline"]);
  assert.deepEqual(result.data.numbers_to_verify, ["Target: reduce payout tickets by 30% by end of Q3"]);
  const onePager = await call("draft_prd", { title: "x", notes: "We recommend option B", document_type: "one_pager" });
  assert.deepEqual(onePager.data.sections.recommendation, ["We recommend option B"]);
});

test("review_document scores structure and lists every deduction", async () => {
  const { call } = setup();
  const good = await call("review_document", { document: GOOD_PRD });
  assert.equal(good.data.score, 100);
  assert.deepEqual(good.data.findings, []);
  const weak = await call("review_document", { document: "# Idea\n\n## Problem\nThings are slow. We will improve it and make it better and more seamless. Details TBD.", must_include: ["rollback"] });
  const titles = weak.data.findings.map((finding: { title: string }) => finding.title);
  assert.ok(titles.includes("Missing section: timeline"));
  assert.ok(titles.includes("No measurable targets"));
  assert.ok(titles.includes("Required phrase missing: rollback"));
  assert.ok(titles.some((title: string) => /placeholder/.test(title)));
  assert.ok(titles.includes("Vague wording with no number attached"));
  assert.equal(weak.data.score, Math.max(0, 100 - weak.data.findings.reduce((sum: number, finding: { points: number }) => sum + finding.points, 0)));
  assert.ok(weak.data.score < 40);
  const memo = await call("review_document", { document: "## Context\nx\n## Recommendation\nDo it by 1 May, owner Sam.\n## Risks\nNone big.", document_type: "memo" });
  assert.ok(memo.data.score >= 85);
});

test("review_document does not give full marks for headings alone", async () => {
  const { call } = setup();
  const hollow = [
    "# Payout status page",
    "## Problem",
    "Sellers ask support where their payout is.",
    "## Users",
    "Sellers on weekly payouts.",
    "## Goals",
    "Fewer payout questions reach support.",
    "## Non-goals",
    "Changing the payout schedule.",
    "## Requirements",
    "- Show each payout with its state.",
    "## Success metrics",
    "Payout contacts go down.",
    "## Risks",
    "The bank feed may lag.",
    "## Timeline",
    "Design first, then build, then launch.",
    "## Open questions",
    "- Who is the owner on the Finance side?",
    "- Owner: Sam, if Finance agrees"
  ].join("\n");
  const result = await call("review_document", { document: hollow });
  const titles = result.data.findings.map((finding: { title: string }) => finding.title);
  assert.deepEqual(titles, ["Success metrics has no number", "Timeline has no dates", "Ownership is raised but not assigned"]);
  assert.equal(result.data.score, 77);
  assert.ok(!result.data.strengths.includes("Names owners."));
  assert.match(result.markdown, /Workable draft with material gaps/);

  const targetOnly = await call("review_document", { document: hollow.replace("Payout contacts go down.", "Payout contacts fall to 280 per month.") });
  assert.ok(targetOnly.data.findings.some((finding: { title: string }) => finding.title === "Success metrics gives a target without a baseline"));

  const fixed = hollow
    .replace("Payout contacts go down.", "Payout contacts fall from 400 to 280 per month.")
    .replace("Design first, then build, then launch.", "Design in week 1, build by week 4, launch in Q3.")
    .replace("The bank feed may lag.", "The bank feed may lag. Owner: engineering lead.");
  const clean = await call("review_document", { document: fixed });
  assert.equal(clean.data.score, 100);
  assert.match(clean.markdown, /No structural gaps found/);
  assert.match(clean.markdown, /No findings\./);
});

test("owners count only when someone is actually assigned", async () => {
  const { namesOwners } = await import("../src/tools/documents.js");
  for (const text of ["Owner: Sam", "This is owned by the payments team.", "Launch, owner Sam.", "Priya is responsible for the rollout.", "| Risk | Owner |\n| --- | --- |\n| Feed lag | Ana |"]) {
    assert.equal(namesOwners(text), true, text);
  }
  for (const text of ["Who is the owner?", "Owner: TBD", "Owner: to be confirmed", "We need an owner.", "| Risk | Owner |\n| --- | --- |\n| Feed lag | TBD |", "## Open questions\nOwner: Sam", "The feed may lag in May."]) {
    assert.equal(namesOwners(text), false, text);
  }
});

test("check_claims_against_evidence matches numbers exactly and checks citations", async () => {
  const { call } = setup();
  const result = await call("check_claims_against_evidence", {
    document: "Returns fell to 1,200 last quarter [[source:ops]]. Churn was 12% (source: survey). We expect 500 new sellers. We had 12 escalations (source: ops). Growth was 3% (source: nowhere).",
    evidence: [{ source_id: "ops", content: "Returns were 1200 in the quarter. Escalations: 120." }, { source_id: "survey", content: "Churn: 12% of accounts." }]
  });
  assert.equal(result.data.passed, false);
  assert.equal(result.data.claims_checked, 5);
  assert.deepEqual(result.data.unsupported.map((item: { numbers: string[] }) => item.numbers), [["500"], ["12"], ["3%"]]);
  assert.equal(result.data.uncited.length, 1);
  assert.deepEqual(result.data.unknown_sources, ["nowhere"]);
  const clean = await call("check_claims_against_evidence", { document: "Returns fell to 1,200 (source: ops).", evidence: [{ source_id: "ops", content: "1200 returns" }] });
  assert.equal(clean.data.passed, true);
});

test("check_math verifies written-out arithmetic", async () => {
  const { call } = setup();
  const result = await call("check_math", {
    document: "15% of 200 = 40. We sold 120 + 30 = 160 units. Orders went from 200 to 250, a 25% increase. Revenue grew from 100 to 130 (a 20% increase). Total 42 = 12 + 30. Costs fell from $1,000 to $900, a 10% reduction. 6 x 7 = 42."
  });
  assert.equal(result.data.checked, 7);
  assert.deepEqual(result.data.failures.map((failure: { correct: number }) => failure.correct), [150, 30, 30]);
  const none = await call("check_math", { document: "No sums here, only the 2026 plan." });
  assert.equal(none.data.checked, 0);
  assert.equal(none.data.passed, true);
});

test("validate_before_publish passes a sound document and blocks a weak one", async () => {
  const { call } = setup();
  const pass = await call("validate_before_publish", { document: GOOD_PRD, evidence: EVIDENCE });
  assert.equal(pass.data.pass, true, pass.markdown);
  const fail = await call("validate_before_publish", { document: `${GOOD_PRD}\nWe expect 9,000 new sellers and 15% of 200 = 40 fewer tickets.`, evidence: EVIDENCE });
  assert.equal(fail.data.pass, false);
  assert.ok(fail.data.blockers.some((blocker: string) => /not in the evidence/.test(blocker)));
  assert.ok(fail.data.blockers.some((blocker: string) => /no citation/.test(blocker)));
  assert.ok(fail.data.blockers.some((blocker: string) => /wrong calculation/.test(blocker)));
});

test("create_decision_record writes inside the workspace, or only previews", async () => {
  const { call, dir } = setup();
  const preview = await call("create_decision_record", { topic: "Payout page", decision: "Build it", rationale: "Top contact reason", write_file: false });
  assert.equal(preview.data.saved, false);
  assert.equal(preview.data.warnings.length, 3);
  assert.ok(!fs.existsSync(path.join(dir, "pm-workspace")));
  const saved = await call("create_decision_record", {
    topic: "Payout page / v1!",
    decision: "Build it",
    rationale: "Top contact reason",
    owners: ["Sam"],
    alternatives_considered: ["Do nothing"],
    review_date: "2026-07-01",
    status: "approved"
  });
  assert.equal(saved.data.file, path.join(dir, "pm-workspace", "decision-log", "2026-04-01-payout-page-v1.md"));
  const text = fs.readFileSync(saved.data.file, "utf-8");
  assert.match(text, /- Status: approved/);
  assert.match(text, /- Do nothing/);
  assert.deepEqual(saved.data.warnings, []);
});

test("run_pm_council briefs first, then tallies ratings and names the dissent", async () => {
  const { call } = setup();
  const brief = await call("run_pm_council", { decision_topic: "Returns", options: ["Self-serve", "Assisted"] });
  assert.equal(brief.data.stage, "brief");
  assert.equal(brief.data.lenses.length, 8);
  const tally = await call("run_pm_council", {
    decision_topic: "Returns",
    options: ["Self-serve", "Assisted"],
    lenses: ["customer", "finance", "engineering"],
    ratings: [
      { lens: "customer", option: "Self-serve", score: 5 },
      { lens: "customer", option: "Assisted", score: 2 },
      { lens: "finance", option: "Self-serve", score: 2, reason: "Build cost is not funded" },
      { lens: "finance", option: "Assisted", score: 4 },
      { lens: "engineering", option: "Self-serve", score: 4 }
    ]
  });
  assert.equal(tally.data.recommendation, "Self-serve");
  assert.equal(tally.data.contested, false);
  assert.deepEqual(tally.data.dissent, ["finance"]);
  assert.deepEqual(tally.data.missing_ratings, ['engineering has no rating for "Assisted"']);
  assert.match(tally.markdown, /Finance partner rates it 2: Build cost is not funded/);
  const split = await call("run_pm_council", {
    decision_topic: "x",
    options: ["a", "b"],
    lenses: ["customer", "finance"],
    ratings: [{ lens: "customer", option: "a", score: 4 }, { lens: "customer", option: "b", score: 3 }, { lens: "finance", option: "a", score: 3 }, { lens: "finance", option: "b", score: 4 }]
  });
  assert.equal(split.data.contested, true);
  await assert.rejects(call("run_pm_council", { decision_topic: "x", options: ["a", "b"], lenses: ["astrology"] }), /Unknown lens: astrology/);
  await assert.rejects(call("run_pm_council", { decision_topic: "x", options: ["a", "b"], ratings: [{ lens: "customer", option: "c", score: 3 }] }), /not in 'options'/);
});

test("create_execution_plan schedules by owner and dependency and warns when the plan does not fit", async () => {
  const { call } = setup();
  const result = await call("create_execution_plan", {
    objective: "Launch payout page",
    horizon_weeks: 3,
    start_date: "2026-04-06",
    metrics: ["payout contacts"],
    initiatives: [
      { name: "API", effort_weeks: 2, owner: "X" },
      { name: "UI", effort_weeks: 1, owner: "X", depends_on: ["API"] },
      { name: "Copy", effort_weeks: 3, owner: "Y" },
      { name: "Launch", effort_weeks: 1, owner: "Y", depends_on: ["UI"] }
    ]
  });
  const weeks = Object.fromEntries(result.data.plan.map((item: { name: string; start_week: number; end_week: number }) => [item.name, [item.start_week, item.end_week]]));
  assert.deepEqual(weeks, { API: [1, 2], UI: [3, 3], Copy: [1, 3], Launch: [4, 4] });
  assert.equal(result.data.fits_horizon, false);
  assert.equal(result.data.critical_chain[result.data.critical_chain.length - 1], "Launch");
  assert.ok(result.data.critical_chain.length >= 2);
  assert.match(result.markdown, /week 1 \(2026-04-06\)/);
  assert.match(result.markdown, /Not finished in time: Launch/);
  const simple = await call("create_execution_plan", { objective: "x", initiatives: ["one", "two"] });
  assert.equal(simple.data.finish_week, 2);
  assert.ok(simple.data.warnings.some((warning: string) => /no owner/.test(warning)));
  await assert.rejects(call("create_execution_plan", { objective: "x", initiatives: [{ name: "a", depends_on: ["b"] }, { name: "b", depends_on: ["a"] }] }), /Circular dependency/);
  await assert.rejects(call("create_execution_plan", { objective: "x", initiatives: [{ name: "a", depends_on: ["zzz"] }] }), /unknown initiative/);
});
