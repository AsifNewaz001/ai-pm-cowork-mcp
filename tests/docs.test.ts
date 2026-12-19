import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import { FRAMEWORKS_DIR, PACKAGE_ROOT } from "../src/config.js";
import { parseDoc } from "../src/addons/knowledge/index.js";
import { setup } from "./helpers.js";

const read = (name: string) => fs.readFileSync(path.join(PACKAGE_ROOT, name), "utf-8");

test("the README documents every tool and prompt", () => {
  const readme = read("README.md");
  const { tools, prompts } = setup({ env: { PMCOWORK_ADDONS: "knowledge" } });
  for (const tool of tools) assert.ok(readme.includes(`\`${tool.name}\``), `README does not mention ${tool.name}`);
  for (const prompt of prompts) assert.ok(readme.includes(`\`${prompt}\``), `README does not mention the prompt ${prompt}`);
});

test("the example config in the repository is valid", () => {
  const example = JSON.parse(read("pmcowork.config.example.json"));
  const built = setup({ config: example, files: { "data/orders.csv": "order_id,created_at,status\n1,2026-03-01,delivered\n", "notes/a.md": "# A note\n\n## Part\nText here.\n" } });
  assert.equal(built.tools.length, 26);
  assert.equal(built.context.adapters.records("orders").provider.name, "file");
  assert.equal(built.context.adapters.tracker("jira").name, "jira");
});

test("every framework note has a title, a credit and the five standard sections", () => {
  const files = fs.readdirSync(FRAMEWORKS_DIR).filter((file) => file.endsWith(".md"));
  assert.equal(files.length, 19);
  for (const file of files) {
    const doc = parseDoc(path.join(FRAMEWORKS_DIR, file), "bundled");
    assert.ok(doc.meta.title && doc.meta.credit && doc.meta.category, `${file} is missing front matter`);
    for (const heading of ["What it is", "When to use it", "How to apply it", "Watch out for", "In this server"]) {
      assert.ok(doc.body.includes(`## ${heading}`), `${file} is missing the section '${heading}'`);
    }
    assert.ok(doc.body.split(/\s+/).length < 330, `${file} is too long for a reminder note`);
  }
});

test("the methodology covers every tool that computes something", () => {
  const methodology = read("docs/METHODOLOGY.md");
  for (const name of ["check_reported_numbers", "analyze_experiment", "plan_experiment", "prioritize_backlog", "score_decision_matrix", "synthesize_feedback", "analyze_survey", "analyze_funnel", "analyze_retention", "size_market", "calculate_unit_economics", "grade_okrs", "review_document", "check_claims_against_evidence", "check_math", "create_execution_plan", "run_pm_council"]) {
    assert.ok(methodology.includes(name), `METHODOLOGY.md does not cover ${name}`);
  }
});
