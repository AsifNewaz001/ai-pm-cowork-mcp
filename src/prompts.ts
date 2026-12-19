// MCP prompts: short workflows that chain the tools in the order an experienced PM would.

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import type { Config } from "./config.js";

interface PromptDef {
  name: string;
  title: string;
  description: string;
  args: Record<string, string>;
  text: (args: Record<string, string>, config: Config) => string;
}

const PROMPTS: PromptDef[] = [
  {
    name: "write_prd",
    title: "Write a PRD from notes",
    description: "Turn rough notes into a reviewed PRD without inventing facts.",
    args: { title: "Working title", notes: "Rough notes, pasted as they are" },
    text: (args, config) =>
      `Write a PRD for "${args.title}" at ${config.company.name}.\n\n` +
      "1. Call draft_prd with the title and the notes below.\n" +
      "2. Ask me the gap questions it returns, at most five, most important first. Wait for my answers.\n" +
      "3. Write the PRD from the notes and my answers only. Anything still unknown goes under Open questions with an owner.\n" +
      "4. Call review_document and fix every high-severity finding.\n" +
      "5. Call validate_before_publish with the evidence I gave you, and show me the result.\n\n" +
      `Notes:\n${args.notes}`
  },
  {
    name: "check_my_update",
    title: "Check a status update before sending",
    description: "Verify every number in a status update against raw records and check the arithmetic.",
    args: { update: "The status update or report text", data: "Where the raw records are: a data source name or a file path" },
    text: (args) =>
      "Check this update before I send it.\n\n" +
      "1. List every number in the update and what it claims to measure.\n" +
      "2. Call check_math on the text.\n" +
      `3. For each number that can be recomputed from records, call check_reported_numbers using ${args.data}. Ask me for the reporting period, the id column and which rows to exclude (for example test records) if I have not said.\n` +
      "4. Tell me which numbers are overstated, by how much and why, then give me the corrected sentences.\n\n" +
      `Update:\n${args.update}`
  },
  {
    name: "experiment_readout",
    title: "Experiment readout",
    description: "Analyze an A/B test and write a readout with a clear recommendation.",
    args: { experiment: "Experiment name and the numbers for each group" },
    text: (args) =>
      "Write a readout for this experiment.\n\n" +
      "1. Call analyze_experiment with the group totals. Include guardrail metrics if I gave any.\n" +
      "2. If the sample ratio check fails, stop and say the result cannot be trusted.\n" +
      "3. Write: what we tested, the result with its confidence interval, what the test could and could not detect, and one recommendation (ship, do not ship, or run longer, with the sample size from plan_experiment).\n" +
      "4. Do not describe an inconclusive result as a win or as proof of no effect.\n\n" +
      `Experiment:\n${args.experiment}`
  },
  {
    name: "prioritize_quarter",
    title: "Prioritize the quarter",
    description: "Rank candidate work for a planning period against one goal and a capacity limit.",
    args: { goal: "The goal for the period", candidates: "Candidate items with whatever estimates exist" },
    text: (args) =>
      `Prioritize these candidates for the goal: ${args.goal}\n\n` +
      "1. For each candidate, ask me for any missing reach, impact, confidence and effort. Do not guess them.\n" +
      "2. Call prioritize_backlog with method rice and our capacity.\n" +
      "3. Show the ranking with the working, the cut line, and the items too close to call.\n" +
      "4. For any close call that matters, call score_decision_matrix with criteria we agree on.\n" +
      "5. Summarise what we will do, what we will not do, and the one assumption most worth testing first.\n\n" +
      `Candidates:\n${args.candidates}`
  },
  {
    name: "feedback_readout",
    title: "Feedback readout",
    description: "Synthesize feedback into themes with evidence and a short list of actions.",
    args: { source: "Data source name or file path holding the feedback" },
    text: (args) =>
      `Synthesize the feedback in ${args.source}.\n\n` +
      "1. Call synthesize_feedback (set source_field, segment_field and date_field if the data has them).\n" +
      "2. Report the top five themes with counts, trend and two quotes each, quoting row ids.\n" +
      "3. Look at the recurring phrases that matched no theme and propose new themes if they are worth tracking.\n" +
      "4. Recommend at most three actions, each tied to a theme and a count. State plainly what the data cannot tell us."
  },
  {
    name: "make_decision",
    title: "Make and record a decision",
    description: "Run the council on a decision, test how robust the answer is, and record it.",
    args: { decision: "The decision and the options being considered" },
    text: (args) =>
      `Help me decide: ${args.decision}\n\n` +
      "1. Call run_pm_council with the options to get the brief.\n" +
      "2. Answer each lens's questions for every option from the evidence I have given you. Ask me when evidence is missing.\n" +
      "3. Call run_pm_council again with the ratings and show the tally and the dissent.\n" +
      "4. If the result is contested, call score_decision_matrix with weights we agree on.\n" +
      "5. When I confirm, call create_decision_record with the rationale, the alternatives, the dissent as risks, an owner and a review date."
  },
  {
    name: "pre_mortem",
    title: "Pre-mortem",
    description: "Imagine the launch has failed and work backwards to the causes, then plan around them.",
    args: { launch: "What is launching and when" },
    text: (args) =>
      `Run a pre-mortem for: ${args.launch}\n\n` +
      "Assume it is three months after launch and it has clearly failed.\n" +
      "1. List the ten most plausible reasons, across product, engineering, operations, go-to-market and measurement.\n" +
      "2. For each: likelihood (low, medium, high), impact (low, medium, high), the earliest warning sign, and one prevention.\n" +
      "3. Turn the top five into initiatives with owners and call create_execution_plan to see whether the preventions fit before launch.\n" +
      "4. Offer to save the result with create_decision_record."
  }
];

export function registerPrompts(server: McpServer, config: Config): string[] {
  for (const prompt of PROMPTS) {
    const argsSchema = Object.fromEntries(Object.entries(prompt.args).map(([name, description]) => [name, z.string().describe(description)]));
    server.registerPrompt(prompt.name, { title: prompt.title, description: prompt.description, argsSchema }, (args) => ({
      messages: [{ role: "user", content: { type: "text", text: prompt.text(args as Record<string, string>, config) } }]
    }));
  }
  return PROMPTS.map((prompt) => prompt.name);
}
