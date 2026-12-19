import assert from "node:assert/strict";
import test from "node:test";

import {
  chiSquarePValue,
  incompleteBeta,
  lgamma,
  normalCdf,
  normalInv,
  sampleRatioMismatch,
  sampleSizeMeans,
  sampleSizeProportions,
  tCritical,
  tTestPValue,
  twoProportionTest,
  welchTest,
  wilsonInterval
} from "../src/lib/stats.js";
import { near } from "./helpers.js";

test("normal distribution matches published values", () => {
  assert.ok(near(normalCdf(0), 0.5, 1e-7));
  assert.ok(near(normalCdf(1.96), 0.975002, 1e-5));
  assert.ok(near(normalCdf(-1.6449), 0.05, 1e-4));
  assert.ok(near(normalInv(0.975), 1.959964, 1e-5));
  assert.ok(near(normalInv(0.8), 0.841621, 1e-5));
  assert.ok(near(normalInv(0.001), -3.090232, 1e-5));
});

test("gamma and beta functions match known values", () => {
  assert.ok(near(lgamma(5), Math.log(24), 1e-9));
  assert.ok(near(lgamma(0.5), Math.log(Math.sqrt(Math.PI)), 1e-9));
  assert.ok(near(incompleteBeta(0.5, 2, 2), 0.5, 1e-9));
  assert.ok(near(incompleteBeta(0.2, 1, 3), 1 - 0.8 ** 3, 1e-9));
});

test("t and chi-square p-values match tables", () => {
  assert.ok(near(tTestPValue(2.228, 10), 0.05, 5e-4));
  assert.ok(near(tTestPValue(2.5, 98), 0.0141, 5e-4));
  assert.ok(near(tCritical(0.05, 10), 2.228, 1e-3));
  assert.ok(near(chiSquarePValue(3.841, 1), 0.05, 5e-4));
  assert.ok(near(chiSquarePValue(5.991, 2), 0.05, 5e-4));
  assert.ok(near(chiSquarePValue(11.07, 5), 0.05, 5e-4));
});

test("two-proportion test: 100/1000 against 130/1000", () => {
  const result = twoProportionTest(100, 1000, 130, 1000);
  assert.ok(near(result.z, 2.1027, 1e-3));
  assert.ok(near(result.pValue, 0.0355, 5e-4));
  assert.ok(near(result.absoluteDiff, 0.03, 1e-12));
  assert.ok(near(result.relativeLift as number, 0.3, 1e-12));
  assert.ok(result.ciLow > 0 && result.ciHigh < 0.06);
});

test("Welch test from summary statistics", () => {
  const result = welchTest(10, 2, 50, 11, 2, 50);
  assert.ok(near(result.t, 2.5, 1e-9));
  assert.ok(near(result.df, 98, 1e-9));
  assert.ok(near(result.pValue, 0.0141, 5e-4));
});

test("sample ratio mismatch detects an uneven split", () => {
  assert.ok(sampleRatioMismatch([1000, 1000], [1, 1]).pValue > 0.99);
  assert.ok(sampleRatioMismatch([1000, 1200], [1, 1]).pValue < 0.001);
  assert.ok(sampleRatioMismatch([900, 100], [9, 1]).pValue > 0.99);
});

test("sample sizes match the standard formulas", () => {
  assert.equal(sampleSizeProportions(0.1, 0.12), 3841);
  assert.equal(sampleSizeMeans(10, 2), 393);
});

test("Wilson interval for 50 of 100", () => {
  const interval = wilsonInterval(50, 100);
  assert.ok(near(interval.low, 0.4038, 1e-3));
  assert.ok(near(interval.high, 0.5962, 1e-3));
});
