// Decision records, the multi-lens council, and the execution plan.

import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

import { bullets, fmt, pct, table } from "../lib/format.js";
import { slugify } from "../lib/text.js";
import { defineTool } from "../tool.js";

export const createDecisionRecord = defineTool({
  name: "create_decision_record",
  title: "Create a decision record",
  description:
    "Write a dated decision record (decision, rationale, alternatives, risks, owners, review date) as a markdown file in the workspace's decision-log folder, " +
    "so the reasoning can be found later. Set write_file to false to get the markdown without writing anything. " +
    "Files are only ever written inside the configured workspace directory.",
  readOnly: false,
  input: {
    topic: z.string().describe("Short name of the decision"),
    decision: z.string().describe("What was decided"),
    rationale: z.string().describe("Why, including the evidence relied on"),
    alternatives_considered: z.array(z.string()).optional(),
    risks: z.array(z.string()).optional(),
    owners: z.array(z.string()).optional(),
    status: z.enum(["proposed", "approved", "rejected", "superseded"]).default("proposed"),
    review_date: z.string().optional().describe("When to check whether the decision worked, YYYY-MM-DD"),
    write_file: z.boolean().default(true)
  },
  async run(args, ctx) {
    const date = ctx.now().toISOString().slice(0, 10);
    const markdown = [
      `# Decision: ${args.topic}`,
      "",
      `- Date: ${date}`,
      `- Status: ${args.status}`,
      `- Owners: ${(args.owners ?? []).join(", ") || "Unassigned"}`,
      `- Review date: ${args.review_date ?? "Not set"}`,
      "",
      "## Decision",
      args.decision,
      "",
      "## Rationale",
      args.rationale,
      "",
      "## Alternatives considered",
      bullets(args.alternatives_considered ?? [], "Not recorded."),
      "",
      "## Risks",
      bullets(args.risks ?? [], "Not recorded."),
      ""
    ].join("\n");

    const warnings: string[] = [];
    if (!args.owners || args.owners.length === 0) warnings.push("No owner named.");
    if (!args.review_date) warnings.push("No review date, so nobody will check whether this worked.");
    if (!args.alternatives_considered || args.alternatives_considered.length === 0) warnings.push("No alternatives recorded.");

    if (!args.write_file) {
      return { markdown: [markdown, warnings.length > 0 ? `Not saved (write_file is false). ${warnings.join(" ")}` : "Not saved (write_file is false)."].join("\n"), data: { saved: false, record: markdown, warnings } };
    }

    const dir = path.join(ctx.config.workspace_dir, "decision-log");
    await fs.mkdir(dir, { recursive: true });
    const file = path.join(dir, `${date}-${slugify(args.topic) || "decision"}.md`);
    await fs.writeFile(file, markdown, "utf-8");
    return {
      markdown: [`**Saved to ${file}.**${warnings.length > 0 ? ` ${warnings.join(" ")}` : ""}`, "", markdown].join("\n"),
      data: { saved: true, file, record: markdown, warnings }
    };
  }
});

const ratingSchema = z.object({
  lens: z.string().describe("Lens id, as listed in the brief"),
  option: z.string(),
  score: z.number().min(1).max(5).describe("1 = poor for this lens, 5 = excellent"),
  reason: z.string().optional()
});

export const runPmCouncil = defineTool({
  name: "run_pm_council",
  title: "Run a PM council",
  description:
    "Structure a decision as a council of cross-functional lenses, each with its own priorities and questions. " +
    "Call it in two steps. First with the options only: it returns a brief with what each lens cares about and the questions it would ask. " +
    "Answer those for each option, rate every option from 1 to 5 per lens, then call again with `ratings`: it tallies the votes, measures consensus, " +
    "names the dissenting lenses and gives a recommendation. The tool does the bookkeeping; the judgment in the ratings is yours. Read-only.",
  readOnly: true,
  context: (config) => `Lenses in this configuration: ${Object.keys(config.council.lenses).join(", ")}.`,
  input: {
    decision_topic: z.string(),
    options: z.array(z.string()).min(2),
    context: z.string().optional(),
    lenses: z.array(z.string()).optional().describe("Lens ids to include. Defaults to every lens in the config."),
    ratings: z.array(ratingSchema).optional().describe("Leave out on the first call. Provide on the second call.")
  },
  run(args, ctx) {
    const available = ctx.config.council.lenses;
    const ids = args.lenses ?? Object.keys(available);
    const unknown = ids.filter((id) => !available[id]);
    if (unknown.length > 0) throw new Error(`Unknown lens: ${unknown.join(", ")}. Available: ${Object.keys(available).join(", ")}.`);

    if (!args.ratings || args.ratings.length === 0) {
      const markdown = [
        `**Council brief for "${args.decision_topic}": ${ids.length} lenses, ${args.options.length} options.**`,
        args.context ? `\nContext: ${args.context}` : "",
        "",
        `Options: ${args.options.map((option, index) => `(${index + 1}) ${option}`).join("; ")}`,
        "",
        ...ids.flatMap((id) => [
          `### ${available[id].title} (\`${id}\`)`,
          `Cares about: ${available[id].cares_about.join(", ")}.`,
          bullets(available[id].questions),
          ""
        ]),
        "Next step: answer each lens's questions for every option using the evidence you have, give each option a score from 1 to 5 per lens with a one-line reason, " +
          "then call run_pm_council again with `ratings`. Where you have no evidence, say so in the reason and score 3."
      ].join("\n");
      return { markdown, data: { stage: "brief", lenses: ids.map((id) => ({ id, ...available[id] })), options: args.options } };
    }

    const optionByKey = new Map(args.options.map((option) => [option.toLowerCase(), option]));
    for (const rating of args.ratings) {
      if (!optionByKey.has(rating.option.toLowerCase())) throw new Error(`Rating refers to an option that is not in 'options': ${rating.option}.`);
      if (!ids.includes(rating.lens)) throw new Error(`Rating refers to lens '${rating.lens}', which is not part of this council (${ids.join(", ")}).`);
    }

    const missing: string[] = [];
    const perLens = ids.map((id) => {
      const scores = args.options.map((option) => {
        const rating = args.ratings?.find((item) => item.lens === id && item.option.toLowerCase() === option.toLowerCase());
        if (!rating) missing.push(`${id} has no rating for "${option}"`);
        return { option, score: rating?.score ?? null, reason: rating?.reason };
      });
      const rated = scores.filter((entry) => entry.score !== null) as Array<{ option: string; score: number; reason?: string }>;
      const best = rated.length === 0 ? null : Math.max(...rated.map((entry) => entry.score));
      const leaders = rated.filter((entry) => entry.score === best);
      return { lens: id, title: available[id].title, scores, preferred: leaders.length === 1 ? leaders[0].option : null, reason: leaders.length === 1 ? leaders[0].reason : undefined };
    });

    const tallies = args.options
      .map((option) => {
        const scores = perLens.map((lens) => lens.scores.find((entry) => entry.option === option)?.score).filter((score): score is number => score !== null && score !== undefined);
        return {
          option,
          votes: perLens.filter((lens) => lens.preferred === option).length,
          average: scores.length === 0 ? 0 : scores.reduce((sum, score) => sum + score, 0) / scores.length,
          lowest: scores.length === 0 ? 0 : Math.min(...scores)
        };
      })
      .sort((a, b) => b.votes - a.votes || b.average - a.average);

    const winner = tallies[0];
    const runnerUp = tallies[1];
    const consensus = winner.votes / ids.length;
    const contested = consensus < 0.5 || winner.average - runnerUp.average < 0.3;
    const dissent = perLens.filter((lens) => lens.preferred !== null && lens.preferred !== winner.option);
    const vetoes = perLens.flatMap((lens) => lens.scores.filter((entry) => entry.option === winner.option && entry.score !== null && entry.score <= 2).map((entry) => `${lens.title} rates it ${entry.score}${entry.reason ? `: ${entry.reason}` : ""}`));

    const markdown = [
      `**${contested ? "Contested" : "Recommendation"}: ${winner.option}** (preferred by ${winner.votes} of ${ids.length} lenses, average ${fmt(winner.average, 2)}; runner-up ${runnerUp.option} at ${fmt(runnerUp.average, 2)}).` +
        (contested ? " The lenses do not agree strongly enough to call this settled. Resolve the dissent below before deciding." : ""),
      "",
      table(
        ["Option", "Lenses preferring it", "Average score", "Lowest score"],
        tallies.map((tally) => [tally.option, tally.votes, fmt(tally.average, 2), tally.lowest])
      ),
      "",
      "Lens by lens:",
      table(
        ["Lens", ...args.options, "Prefers"],
        perLens.map((lens) => [lens.title, ...lens.scores.map((entry) => (entry.score === null ? "" : entry.score)), lens.preferred ?? "split"])
      ),
      "",
      "Dissent:",
      bullets(dissent.map((lens) => `${lens.title} prefers ${lens.preferred}${lens.reason ? `: ${lens.reason}` : ""}`), "No lens prefers another option."),
      "",
      `Serious objections to ${winner.option} (score of 2 or lower):`,
      bullets(vetoes),
      ...(missing.length > 0 ? ["", "Missing ratings:", bullets(missing)] : []),
      "",
      `Consensus ${pct(consensus, 0)}. Record the outcome with create_decision_record, including the dissent.`
    ].join("\n");

    return { markdown, data: { stage: "tally", recommendation: winner.option, contested, consensus, tallies, lenses: perLens, dissent: dissent.map((lens) => lens.lens), missing_ratings: missing } };
  }
});

const initiativeSchema = z.union([
  z.string(),
  z.object({
    name: z.string(),
    effort_weeks: z.number().positive().default(1),
    owner: z.string().optional(),
    depends_on: z.array(z.string()).optional().describe("Names of initiatives that must finish first")
  })
]);

interface Scheduled {
  name: string;
  owner: string;
  effort_weeks: number;
  depends_on: string[];
  start_week: number;
  end_week: number;
}

function addDays(date: Date, days: number): string {
  const next = new Date(date.getTime() + days * 86_400_000);
  return next.toISOString().slice(0, 10);
}

export const createExecutionPlan = defineTool({
  name: "create_execution_plan",
  title: "Create an execution plan",
  description:
    "Schedule initiatives into a week-by-week plan from their effort, owner and dependencies. Each owner works on one initiative at a time and an initiative starts " +
    "only after everything it depends on has finished. Returns start and end weeks (and dates when start_date is given), the chain that determines the finish date, " +
    "review checkpoints, and warnings: work that does not fit the horizon, initiatives with no owner, circular or unknown dependencies. Read-only.",
  readOnly: true,
  input: {
    objective: z.string(),
    initiatives: z.array(initiativeSchema).min(1),
    horizon_weeks: z.number().int().min(1).max(52).default(6),
    start_date: z.string().optional().describe("First day of week 1, YYYY-MM-DD"),
    metrics: z.array(z.string()).optional().describe("Metrics to review at each checkpoint"),
    checkpoint_every_weeks: z.number().int().min(1).max(12).default(2)
  },
  run(args) {
    const items = args.initiatives.map((item) => (typeof item === "string" ? { name: item, effort_weeks: 1, owner: undefined, depends_on: [] as string[] } : { ...item, depends_on: item.depends_on ?? [] }));
    const names = new Set(items.map((item) => item.name));
    if (names.size !== items.length) throw new Error("Initiative names must be unique.");
    for (const item of items) {
      const unknown = item.depends_on.filter((dependency) => !names.has(dependency));
      if (unknown.length > 0) throw new Error(`'${item.name}' depends on unknown initiative(s): ${unknown.join(", ")}.`);
    }

    // Order so that dependencies come first, keeping the given order otherwise.
    const ordered: typeof items = [];
    const pending = [...items];
    while (pending.length > 0) {
      const index = pending.findIndex((item) => item.depends_on.every((dependency) => ordered.some((done) => done.name === dependency)));
      if (index === -1) throw new Error(`Circular dependency among: ${pending.map((item) => item.name).join(", ")}.`);
      ordered.push(...pending.splice(index, 1));
    }

    const ownerFree = new Map<string, number>();
    const scheduled = new Map<string, Scheduled>();
    for (const item of ordered) {
      const owner = item.owner ?? "unassigned";
      const afterDeps = Math.max(0, ...item.depends_on.map((dependency) => (scheduled.get(dependency) as Scheduled).end_week));
      const start = Math.max(ownerFree.get(owner) ?? 0, afterDeps);
      const end = start + item.effort_weeks;
      ownerFree.set(owner, end);
      scheduled.set(item.name, { name: item.name, owner, effort_weeks: item.effort_weeks, depends_on: item.depends_on, start_week: start + 1, end_week: end });
    }

    const plan = [...scheduled.values()].sort((a, b) => a.start_week - b.start_week || a.end_week - b.end_week);
    const finish = Math.max(...plan.map((item) => item.end_week));

    // Walk back from the last initiative through whichever predecessor ended latest.
    const chain: string[] = [];
    let cursor: Scheduled | undefined = plan.find((item) => item.end_week === finish);
    while (cursor) {
      chain.unshift(cursor.name);
      const current: Scheduled = cursor;
      const previous = plan
        .filter((item) => item.name !== current.name && Math.abs(item.end_week - (current.start_week - 1)) < 1e-9 && (current.depends_on.includes(item.name) || item.owner === current.owner))
        .sort((a, b) => b.end_week - a.end_week)[0];
      cursor = previous;
    }

    const warnings: string[] = [];
    if (finish > args.horizon_weeks) {
      const late = plan.filter((item) => item.end_week > args.horizon_weeks).map((item) => item.name);
      warnings.push(`The plan needs ${fmt(finish, 1)} weeks but the horizon is ${args.horizon_weeks}. Not finished in time: ${late.join(", ")}. Cut scope, add owners, or extend the horizon.`);
    }
    const unowned = plan.filter((item) => item.owner === "unassigned");
    if (unowned.length > 0) warnings.push(`${unowned.length} initiative${unowned.length === 1 ? " has" : "s have"} no owner and ${unowned.length === 1 ? "is" : "are"} scheduled one after another: ${unowned.map((item) => item.name).join(", ")}.`);
    if (!args.metrics || args.metrics.length === 0) warnings.push("No metrics given, so the checkpoints have nothing to review.");

    const start = args.start_date ? new Date(args.start_date) : null;
    if (start && Number.isNaN(start.getTime())) throw new Error("start_date must be a date in the form YYYY-MM-DD.");
    const dated = (week: number, endOfWeek: boolean) => (start ? ` (${addDays(start, (endOfWeek ? week : week - 1) * 7 - (endOfWeek ? 1 : 0))})` : "");

    const checkpoints: Array<{ week: number; review: string[] }> = [];
    const lastWeek = Math.max(args.horizon_weeks, Math.ceil(finish));
    for (let week = args.checkpoint_every_weeks; week <= lastWeek; week += args.checkpoint_every_weeks) {
      const due = plan.filter((item) => item.end_week <= week && item.end_week > week - args.checkpoint_every_weeks).map((item) => `${item.name} done?`);
      checkpoints.push({ week, review: [...due, ...(args.metrics ?? []).map((metric) => `Review ${metric}`)] });
    }

    const markdown = [
      `**${args.objective}: ${plan.length} initiatives, finishing in week ${fmt(Math.ceil(finish), 0)} of a ${args.horizon_weeks}-week horizon${finish > args.horizon_weeks ? " (does not fit)" : ""}.**`,
      "",
      table(
        ["Initiative", "Owner", "Effort (weeks)", "Starts", "Ends", "After"],
        plan.map((item) => [
          item.name,
          item.owner,
          fmt(item.effort_weeks, 1),
          `week ${fmt(Math.ceil(item.start_week), 0)}${dated(Math.ceil(item.start_week), false)}`,
          `week ${fmt(Math.ceil(item.end_week), 0)}${dated(Math.ceil(item.end_week), true)}`,
          item.depends_on.join(", ")
        ])
      ),
      "",
      `Finish date is set by this chain: ${chain.join(" -> ")}. A slip anywhere in it moves the end date.`,
      "",
      "Checkpoints:",
      bullets(checkpoints.map((checkpoint) => `Week ${checkpoint.week}${dated(checkpoint.week, true)}: ${checkpoint.review.join("; ") || "status review"}`)),
      "",
      "Warnings:",
      bullets(warnings)
    ].join("\n");

    return { markdown, data: { objective: args.objective, finish_week: finish, fits_horizon: finish <= args.horizon_weeks, plan, critical_chain: chain, checkpoints, warnings } };
  }
});
