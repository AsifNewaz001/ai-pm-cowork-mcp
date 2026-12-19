import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import { loadConfig } from "../src/config.js";
import { computeMetric, matchesCondition, resolveDataFile, toNumber } from "../src/data.js";
import { parseCsv } from "../src/lib/csv.js";
import { containsPhrase, frequentPhrases, numericTokens, scrubPii } from "../src/lib/text.js";
import { setup } from "./helpers.js";

test("parseCsv handles quotes, commas and line breaks inside fields", () => {
  const rows = parseCsv('id,note\r\n1,"said ""hello"", then left"\n2,"line one\nline two"\n\n3,plain\n');
  assert.equal(rows.length, 3);
  assert.equal(rows[0].note, 'said "hello", then left');
  assert.equal(rows[1].note, "line one\nline two");
  assert.equal(rows[2].id, "3");
});

test("conditions compare text without case and numbers as numbers", () => {
  const row = { status: "Delivered ", amount: "1,250.50", is_test: "false", created: "2026-03-05T10:00:00Z", note: "" };
  assert.ok(matchesCondition(row, { field: "status", op: "eq", value: "delivered" }));
  assert.ok(matchesCondition(row, { field: "status", op: "in", value: ["returned", "DELIVERED"] }));
  assert.ok(matchesCondition(row, { field: "amount", op: "gt", value: 1000 }));
  assert.ok(!matchesCondition(row, { field: "amount", op: "lt", value: 1000 }));
  assert.ok(matchesCondition(row, { field: "is_test", op: "eq", value: false }));
  assert.ok(matchesCondition(row, { field: "created", op: "gte", value: "2026-03-01" }));
  assert.ok(matchesCondition(row, { field: "note", op: "missing" }));
  assert.ok(!matchesCondition(row, { field: "status", op: "gt", value: 5 }));
  assert.equal(toNumber("abc"), null);
});

test("computeMetric covers every aggregation", () => {
  const rows = [
    { id: "1", customer: "a", status: "delivered", amount: "10" },
    { id: "2", customer: "a", status: "returned", amount: "30" },
    { id: "3", customer: "b", status: "delivered", amount: "n/a" },
    { id: "4", customer: "", status: "cancelled", amount: "20" }
  ];
  assert.equal(computeMetric({ aggregation: "count", filter: [{ field: "status", op: "eq", value: "delivered" }] }, rows).value, 2);
  assert.equal(computeMetric({ aggregation: "distinct_count", field: "customer" }, rows).value, 2);
  assert.equal(computeMetric({ aggregation: "sum", field: "amount" }, rows).value, 60);
  assert.match(computeMetric({ aggregation: "sum", field: "amount" }, rows).detail, /1 rows without a numeric amount skipped/);
  assert.equal(computeMetric({ aggregation: "avg", field: "amount" }, rows).value, 20);
  const ratio = computeMetric(
    { aggregation: "ratio", numerator_filter: [{ field: "status", op: "eq", value: "delivered" }], denominator_filter: [{ field: "status", op: "in", value: ["delivered", "returned"] }], as_percent: true },
    rows
  );
  assert.ok(Math.abs(ratio.value - 66.6667) < 1e-3);
  assert.throws(() => computeMetric({ aggregation: "sum" }, rows), /needs a 'field'/);
});

test("data files can only be read from allowed directories", () => {
  const { dir, context } = setup({ files: { "data/mine.csv": "a,b\n1,2\n" } });
  assert.equal(resolveDataFile("data/mine.csv", context.config), fs.realpathSync(path.join(dir, "data/mine.csv")).replace(fs.realpathSync(dir), dir));
  assert.throws(() => resolveDataFile("../../../etc/hosts", context.config), /not found inside an allowed data directory/);
  assert.throws(() => resolveDataFile("/etc/hosts", context.config), /not found inside an allowed data directory/);
  assert.ok(resolveDataFile("data/orders.csv", context.config).endsWith(path.join("examples", "data", "orders.csv")));
});

test("config: file values merge over defaults and environment wins", () => {
  const withFile = setup({ config: { company: { name: "Globex" }, metrics: { signups: { aggregation: "count" } } } });
  assert.equal(withFile.context.config.company.name, "Globex");
  assert.deepEqual(withFile.context.config.company.verticals, ["Marketplace", "Logistics", "Payments"]);
  assert.ok(withFile.context.config.metrics.signups && withFile.context.config.metrics.gmv);
  const withEnv = setup({ config: { company: { name: "Globex" } }, env: { PMCOWORK_COMPANY_NAME: "Initech" } });
  assert.equal(withEnv.context.config.company.name, "Initech");
  assert.equal(setup().loaded.origin, "built-in defaults");
});

test("config: invalid values and missing files are reported clearly", () => {
  assert.throws(() => setup({ config: { company: { name: 42 } } }), /Invalid config .*company\.name/);
  assert.throws(() => loadConfig({ env: { PMCOWORK_CONFIG: "nope.json" }, cwd: "/tmp" }), /does not exist/);
});

test("text helpers: phrases, numbers and personal data", () => {
  assert.ok(containsPhrase("The parcel was late again", "late"));
  assert.ok(!containsPhrase("We translate the page", "late"));
  assert.ok(containsPhrase("still  waiting for it", "still waiting"));
  assert.deepEqual(numericTokens("1. Returns fell from 1,200 to 950, or 20.8%"), ["1200", "950", "20.8%"]);
  const scrubbed = scrubPii("Mail pat.lee@example.com or call +1 (555) 010-2030, card 4111 1111 1111 1111, order 100234.");
  assert.equal(scrubbed.text, "Mail [email] or call [phone], card [card number], order 100234.");
  assert.deepEqual(scrubbed.categories.sort(), ["card_number", "email", "phone"]);
  const phrases = frequentPhrases(["bulk upload fails often", "the bulk upload template is wrong", "bulk upload timed out", "nothing to see"]);
  assert.deepEqual(phrases, [{ phrase: "bulk upload", count: 3 }]);
});
