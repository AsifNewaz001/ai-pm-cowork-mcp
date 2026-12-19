// A one-minute tour on the synthetic data: `npm run demo`.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { buildServer, runTool } from "../dist/src/api.js";

const root = path.resolve(fileURLToPath(import.meta.url), "../..");
const example = (name) => JSON.parse(fs.readFileSync(path.join(root, "examples", name), "utf-8")).arguments;
const built = buildServer();
const run = async (name, args) => (await runTool(built.tools.find((tool) => tool.name === name), args, built.context)).markdown;

console.log("=== 1. A March report with three overstated numbers (check_reported_numbers) ===\n");
console.log(await run("check_reported_numbers", example("weekly_report.json")));
console.log("\n=== 2. An A/B test with a guardrail (analyze_experiment) ===\n");
console.log(await run("analyze_experiment", example("experiment.json")));
console.log("\n=== 3. A backlog ranked with RICE and a capacity limit (prioritize_backlog) ===\n");
console.log(await run("prioritize_backlog", example("backlog.json")));
