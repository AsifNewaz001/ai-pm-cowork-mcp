// Drafting and checking product documents. The server sorts, checks and scores; the model writes the prose.

import { z } from "zod";

import type { Config } from "../config.js";
import { bullets, fmt, table, truncate } from "../lib/format.js";
import { numericTokens, splitSentences } from "../lib/text.js";
import { defineTool } from "../tool.js";

const DOC_TYPES = ["prd", "one_pager", "memo"] as const;

// How each standard section can be recognised in a heading, or in a note.
const SECTION_CUES: Record<string, { aliases: string[]; cues: string[]; question: string }> = {
  problem: {
    aliases: ["problem", "background", "why now", "opportunity"],
    cues: ["problem", "pain", "struggle", "complain", "frustrat", "friction", "currently", "today", "cannot", "can't", "hard to", "takes too long"],
    question: "What is the problem, who has it, and how do we know it is real?"
  },
  users: {
    aliases: ["users", "target users", "audience", "personas", "customers", "who"],
    cues: ["user", "customer", "persona", "segment", "audience", "buyer", "seller", "admin", "team"],
    question: "Who exactly is this for, and who is it not for?"
  },
  goals: {
    aliases: ["goals", "objectives", "outcomes"],
    cues: ["goal", "objective", "aim", "outcome", "so that", "in order to"],
    question: "What should be true for users or the business once this ships?"
  },
  "non-goals": {
    aliases: ["non-goals", "non goals", "out of scope", "not doing"],
    cues: ["out of scope", "non-goal", "not in scope", "won't", "will not", "not doing", "later phase", "phase 2", "exclude"],
    question: "What are we deliberately not doing in this release?"
  },
  requirements: {
    aliases: ["requirements", "scope", "solution", "functional", "user stories", "what we will build"],
    cues: ["must", "should", "need to", "needs to", "require", "feature", "support", "allow", "build", "add ", "show", "enable", "let users"],
    question: "What must the first version do, stated so an engineer could estimate it?"
  },
  "success metrics": {
    aliases: ["success metrics", "metrics", "kpis", "measures of success", "how we measure"],
    cues: ["metric", "kpi", "measure", "baseline", "target", "increase", "reduce", "decrease", "rate", "conversion", "retention", "%"],
    question: "Which metric moves, from what baseline to what target, by when?"
  },
  risks: {
    aliases: ["risks", "risks and mitigations", "dependencies", "assumptions"],
    cues: ["risk", "concern", "depend", "blocker", "legal", "compliance", "security", "might", "could fail", "assum"],
    question: "What could make this fail, and who owns each risk?"
  },
  timeline: {
    aliases: ["timeline", "milestones", "schedule", "rollout", "launch plan"],
    cues: ["deadline", "launch", "release", "sprint", "quarter", "q1", "q2", "q3", "q4", "week", "month", "milestone", "by end of", "rollout"],
    question: "What are the milestones and the launch date?"
  },
  recommendation: {
    aliases: ["recommendation", "decision", "ask", "proposal"],
    cues: ["recommend", "propose", "decision", "ask", "approve", "we should"],
    question: "What decision are you asking for?"
  },
  context: {
    aliases: ["context", "background", "summary"],
    cues: ["context", "background", "history", "previously"],
    question: "What does the reader need to know first?"
  }
};

function cuesFor(section: string): { aliases: string[]; cues: string[]; question: string } {
  return SECTION_CUES[section] ?? { aliases: [section], cues: [section], question: `What should the '${section}' section say?` };
}

function sectionsFor(config: Config, type: string): string[] {
  const sections = config.documents.required_sections[type];
  if (!sections) {
    throw new Error(`No sections configured for document type '${type}'. Configured types: ${Object.keys(config.documents.required_sections).join(", ")}.`);
  }
  return sections;
}

function splitNotes(notes: string): string[] {
  return notes
    .split(/\n+/)
    .flatMap((line) => {
      const cleaned = line.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "").trim();
      return cleaned.length > 220 ? splitSentences(cleaned) : [cleaned];
    })
    .filter((note) => note.length > 2);
}

export const draftPrd = defineTool({
  name: "draft_prd",
  title: "Draft a PRD from rough notes",
  description:
    "Turn rough notes (meeting notes, a chat thread, bullet points) into a structured starting point for a PRD or one-pager. Each note is placed under the section " +
    "it belongs to, sections with nothing in them are listed as gaps with the question to ask, and numbers in the notes are listed so they can be verified. " +
    "The tool does not invent content: write the document from its output, keep unknowns marked as open questions, then run review_document. Read-only.",
  readOnly: true,
  input: {
    title: z.string().describe("Working title of the project"),
    notes: z.string().min(1).describe("Rough notes, one idea per line where possible"),
    document_type: z.enum(DOC_TYPES).default("prd")
  },
  run(args, ctx) {
    const sections = sectionsFor(ctx.config, args.document_type);
    const placed: Record<string, string[]> = Object.fromEntries(sections.map((section) => [section, [] as string[]]));
    const questions: string[] = [];
    const unsorted: string[] = [];

    for (const note of splitNotes(args.notes)) {
      const lower = note.toLowerCase();
      if (/\?\s*$/.test(note) || /^(tbd|unclear|unknown|open question)/.test(lower)) {
        questions.push(note);
        continue;
      }
      let best: string | null = null;
      let bestHits = 0;
      for (const section of sections) {
        // Non-goals are matched first on purpose: "not in scope" also contains the requirement cue "scope".
        const hits = cuesFor(section).cues.filter((cue) => lower.includes(cue)).length * (section === "non-goals" ? 3 : 1);
        if (hits > bestHits) {
          best = section;
          bestHits = hits;
        }
      }
      if (best) placed[best].push(note);
      else unsorted.push(note);
    }

    const gaps = sections.filter((section) => placed[section].length === 0);
    const numbers = splitNotes(args.notes).filter((note) => numericTokens(note).length > 0 && !/source|according to|per the|from the/i.test(note));

    const markdown = [
      `**Skeleton for "${args.title}" (${args.document_type}): ${sections.length - gaps.length} of ${sections.length} sections have material, ${gaps.length} are empty.**`,
      "",
      ...sections.flatMap((section) => [`## ${section[0].toUpperCase()}${section.slice(1)}`, bullets(placed[section], "_Nothing in the notes. See gaps below._"), ""]),
      "## Open questions",
      bullets(questions, "None raised in the notes."),
      "",
      "## Notes that fit no section",
      bullets(unsorted),
      "",
      "## Gaps to close before this is a document",
      bullets(gaps.map((section) => `${section}: ${cuesFor(section).question}`), "No empty sections."),
      "",
      "## Numbers to verify",
      bullets(numbers.map((note) => truncate(note, 160)), "No unsourced numbers in the notes."),
      "",
      "How to finish: write each section from its notes only. Do not add metrics, dates or commitments that are not in the notes; put them under open questions instead. " +
        "Then call review_document, and validate_before_publish with the evidence for each number."
    ].join("\n");

    return { markdown, data: { title: args.title, document_type: args.document_type, sections: placed, open_questions: questions, unsorted, gaps, numbers_to_verify: numbers } };
  }
});

interface Finding {
  severity: "high" | "medium" | "low";
  title: string;
  detail: string;
  points: number;
}

export interface ReviewResult {
  score: number;
  findings: Finding[];
  strengths: string[];
}

interface Section {
  heading: string;
  body: string;
}

/** Split a document at its headings (markdown headings, or a line that is only bold text). */
function splitSections(document: string): Section[] {
  const sections: Section[] = [];
  let current: Section = { heading: "", body: "" };
  for (const line of document.split("\n")) {
    const heading = line.match(/^\s*#{1,6}\s+(.*)$/) ?? line.match(/^\s*\*\*([^*]+)\*\*\s*:?\s*$/);
    if (heading) {
      sections.push(current);
      current = { heading: heading[1].trim().toLowerCase(), body: "" };
    } else {
      current.body += `${line}\n`;
    }
  }
  sections.push(current);
  return sections;
}

function findSection(sections: Section[], name: string): Section | undefined {
  const aliases = cuesFor(name).aliases;
  return sections.find((section) => {
    if (section.heading === "") return false;
    // A "Non-goals" heading must not be taken for the goals section.
    if (name === "goals" && /non[- ]?goals?|out of scope|not doing/.test(section.heading)) return false;
    return aliases.some((alias) => section.heading.includes(alias));
  });
}

const UNDECIDED = /\b(tbd|tbc|todo|to be (?:decided|confirmed|determined|defined|assigned|agreed)|unknown|unassigned|undecided|unclear|not (?:yet )?(?:decided|assigned|set|known)|n\/a|none|nobody|open|missing|needed)\b|\?/i;

const DATE_HINT = new RegExp(
  [
    String.raw`\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b`,
    String.raw`\b(?:in|by|until|during|early|mid|late|of)\s+may\b|\bmay\s+\d`,
    String.raw`\bq[1-4]\b|\b(?:first|second|third|fourth)\s+quarter\b`,
    String.raw`\b(?:week|sprint|month|day)\s*\d+\b|\b\d+\s*(?:weeks?|days?|months?|sprints?)\b`,
    String.raw`\b20\d{2}\b|\b\d{1,2}\/\d{1,2}\b`
  ].join("|"),
  "i"
);

/**
 * True only when the document assigns ownership to someone: "Owner: Sam", "owned by the payments team",
 * "Sam is responsible for", or a table with a filled Owner column. A question about who owns something,
 * an owner left as TBD, or a line under an open-questions heading does not count.
 */
export function namesOwners(document: string): boolean {
  const lines: string[] = [];
  for (const section of splitSections(document)) {
    if (/open questions?|unknowns|to decide|to be decided/.test(section.heading)) continue;
    lines.push(...section.body.split("\n"));
  }
  const decided = (value: string | undefined) => value !== undefined && value.trim().length >= 2 && !UNDECIDED.test(value.trim().slice(0, 40));

  for (const line of lines) {
    if (line.includes("?") || line.includes("|")) continue;
    if (decided(line.match(/\b(?:owners?|dri|accountable|responsible)\b\s*[:=]\s*(.+)/i)?.[1])) return true;
    if (decided(line.match(/\bowned by\s+(.+)/i)?.[1])) return true;
    if (decided(line.match(/\b(?:owner|DRI)\s+([A-Z][a-z]+)/)?.[1])) return true;
    if (/\b[A-Z][\w-]+\s+(?:owns|is responsible for|is accountable for|is the owner|is the DRI)\b/.test(line)) return true;
  }

  for (let i = 0; i < lines.length; i += 1) {
    if (!lines[i].includes("|")) continue;
    const column = lines[i].split("|").map((cell) => cell.trim().toLowerCase()).findIndex((cell) => cell === "owner" || cell === "owners" || cell === "dri");
    if (column === -1) continue;
    for (let j = i + 1; j < lines.length && lines[j].includes("|"); j += 1) {
      const value = (lines[j].split("|")[column] ?? "").trim();
      if (value === "" || /^:?-{2,}:?$/.test(value)) continue;
      if (decided(value)) return true;
    }
  }
  return false;
}

export function reviewDocument(document: string, type: string, config: Config, mustInclude: string[] = [], forbidden: string[] = []): ReviewResult {
  const lower = document.toLowerCase();
  const sections = splitSections(document);
  const findings: Finding[] = [];
  const strengths: string[] = [];
  const required = sectionsFor(config, type);

  for (const section of required) {
    if (findSection(sections, section)) continue;
    if (cuesFor(section).aliases.some((alias) => lower.includes(alias))) {
      findings.push({ severity: "low", title: `'${section}' is mentioned but has no heading`, detail: "Give it its own heading so reviewers can find it.", points: 3 });
    } else {
      findings.push({ severity: "high", title: `Missing section: ${section}`, detail: cuesFor(section).question, points: 10 });
    }
  }

  for (const phrase of mustInclude) {
    if (!lower.includes(phrase.toLowerCase())) {
      findings.push({ severity: "medium", title: `Required phrase missing: ${phrase}`, detail: "Add it, or explain why it does not apply.", points: 5 });
    }
  }
  const hits = [...config.documents.forbidden_phrases, ...forbidden].filter((phrase) => lower.includes(phrase.toLowerCase()));
  if (hits.length > 0) {
    findings.push({ severity: "high", title: "Forbidden phrases found", detail: `Remove: ${hits.join(", ")}.`, points: Math.min(20, hits.length * 5) });
  }

  const sentences = splitSentences(document);

  // A heading is not enough: the sections that carry commitments are checked for what they must contain.
  const metrics = findSection(sections, "success metrics");
  if (metrics) {
    const numbers = numericTokens(metrics.body);
    if (numbers.length === 0) {
      findings.push({ severity: "medium", title: "Success metrics has no number", detail: "State the metric with a baseline and a target, for example 'from 400 to 280 contacts per month'.", points: 10 });
    } else if (numbers.length < 2 && !/\bbaseline\b|\bcurrently\b|\btoday\b|\bfrom\b.+\bto\b/i.test(metrics.body)) {
      findings.push({ severity: "low", title: "Success metrics gives a target without a baseline", detail: "Add where the metric stands today, so the size of the change can be judged.", points: 5 });
    } else {
      strengths.push("Success metrics carry numbers.");
    }
  } else {
    const measurable = sentences.filter((sentence) => /\d/.test(sentence) && /%|\bfrom\b.+\bto\b|\bby\b|\bwithin\b|\btarget\b|\bbaseline\b/i.test(sentence));
    if (measurable.length > 0) strengths.push(`${measurable.length} statement${measurable.length === 1 ? "" : "s"} with a measurable target.`);
    else findings.push({ severity: "medium", title: "No measurable targets", detail: "State a baseline, a target and a date for each key metric.", points: 8 });
  }

  const timeline = findSection(sections, "timeline");
  if (timeline) {
    if (DATE_HINT.test(timeline.body)) strengths.push("Timeline has dates.");
    else findings.push({ severity: "medium", title: "Timeline has no dates", detail: "Give each milestone a date, a month or a week number.", points: 8 });
  }

  const vague = new Map<string, number>();
  for (const sentence of sentences) {
    if (/\d/.test(sentence)) continue;
    for (const term of config.documents.vague_terms) {
      if (new RegExp(`\\b${term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`, "i").test(sentence)) vague.set(term, (vague.get(term) ?? 0) + 1);
    }
  }
  const vagueTotal = [...vague.values()].reduce((sum, count) => sum + count, 0);
  if (vagueTotal >= 3) {
    const list = [...vague.entries()].sort((x, y) => y[1] - x[1]).slice(0, 5).map(([term, count]) => `${term} (${count})`).join(", ");
    findings.push({ severity: "low", title: "Vague wording with no number attached", detail: `Replace with a measurable statement: ${list}.`, points: Math.min(8, vagueTotal) });
  }

  const placeholders = (document.match(/\bTBD\b|\bTBC\b|\bTODO\b|\?\?\?|\[placeholder\]/gi) ?? []).length;
  if (placeholders > 0) {
    findings.push({ severity: placeholders > 3 ? "high" : "medium", title: `${placeholders} placeholder${placeholders === 1 ? "" : "s"} (TBD, TODO)`, detail: "Resolve each one, or move it to open questions with an owner.", points: Math.min(15, placeholders * 3) });
  }

  if (/non-goal|out of scope/i.test(document)) strengths.push("States what is out of scope.");
  if (namesOwners(document)) strengths.push("Names owners.");
  else {
    const raised = /\bowners?\b|\bDRI\b|\bresponsible\b/i.test(document);
    findings.push({
      severity: "low",
      title: raised ? "Ownership is raised but not assigned" : "No owners named",
      detail: raised ? "Owners appear only as a question or a placeholder. Name who owns the launch and each risk, for example 'Owner: Sam'." : "Name who owns the launch and each risk, for example 'Owner: Sam'.",
      points: 5
    });
  }

  const order = { high: 0, medium: 1, low: 2 } as const;
  findings.sort((x, y) => order[x.severity] - order[y.severity] || y.points - x.points);
  const score = Math.max(0, 100 - findings.reduce((sum, finding) => sum + finding.points, 0));
  return { score, findings, strengths };
}

function renderReview(review: ReviewResult): string {
  const summary =
    review.findings.length === 0
      ? "No structural gaps found. This checks structure and precision, not whether the idea is right."
      : review.score >= 85
        ? "Strong draft. Small edits will make it ready for review."
        : review.score >= 65
          ? "Workable draft with material gaps. Fix the findings below before review."
          : "Not ready to circulate. Close the structural gaps first.";
  return [
    `**Score ${review.score}/100.** ${summary}`,
    "",
    review.findings.length === 0
      ? "No findings."
      : table(
          ["Severity", "Finding", "What to do", "Points lost"],
          review.findings.map((finding) => [finding.severity.toUpperCase(), finding.title, finding.detail, finding.points])
        ),
    "",
    "Strengths:",
    bullets(review.strengths, "None detected yet.")
  ].join("\n");
}

export const reviewDocumentTool = defineTool({
  name: "review_document",
  title: "Review a product document",
  description:
    "Check a PRD, one-pager or memo for execution readiness and return a score out of 100 with every deduction listed. Checks: required sections for the document type " +
    "(from the config), success metrics that carry a number and a baseline, a timeline with dates, owners that are assigned rather than asked about, " +
    "vague wording with no number, unresolved placeholders, and required or forbidden phrases. " +
    "It checks structure and precision, not whether the idea is good. Read-only.",
  readOnly: true,
  input: {
    document: z.string().min(1).describe("The document text, markdown preferred"),
    document_type: z.enum(DOC_TYPES).default("prd"),
    must_include: z.array(z.string()).optional().describe("Phrases that have to appear"),
    forbidden_phrases: z.array(z.string()).optional().describe("Phrases that must not appear, in addition to those in the config")
  },
  run(args, ctx) {
    const review = reviewDocument(args.document, args.document_type, ctx.config, args.must_include, args.forbidden_phrases);
    return { markdown: renderReview(review), data: review };
  }
});

const evidenceSchema = z.object({
  source_id: z.string().describe("Short id used in citations, for example 'q3-survey'"),
  content: z.string().describe("The text or data of the source"),
  source_url: z.string().optional()
});
type Evidence = z.infer<typeof evidenceSchema>;

export interface ClaimCheck {
  passed: boolean;
  claims_checked: number;
  unsupported: Array<{ sentence: string; numbers: string[] }>;
  uncited: string[];
  unknown_sources: string[];
}

export function checkClaims(document: string, evidence: Evidence[], requireCitations: boolean): ClaimCheck {
  const evidenceNumbers = new Set(evidence.flatMap((item) => numericTokens(item.content)));
  const ids = new Set(evidence.map((item) => item.source_id.toLowerCase()));
  const citation = /\[\[source:\s*([^\]]+)\]\]|\(source:\s*([^)]+)\)/gi;

  const sentences = splitSentences(document).filter((sentence) => !/^\s*#/.test(sentence));
  const unsupported: ClaimCheck["unsupported"] = [];
  const uncited: string[] = [];
  const unknown = new Set<string>();
  let checked = 0;

  for (const sentence of sentences) {
    const cited = [...sentence.matchAll(citation)].map((match) => (match[1] ?? match[2]).trim().toLowerCase());
    cited.filter((id) => !ids.has(id)).forEach((id) => unknown.add(id));
    const numbers = numericTokens(sentence.replace(citation, ""));
    if (numbers.length === 0) continue;
    checked += 1;
    const missing = numbers.filter((number) => !evidenceNumbers.has(number));
    if (missing.length > 0) unsupported.push({ sentence: truncate(sentence, 200), numbers: missing });
    if (requireCitations && cited.length === 0) uncited.push(truncate(sentence, 200));
  }

  return {
    passed: unsupported.length === 0 && uncited.length === 0 && unknown.size === 0,
    claims_checked: checked,
    unsupported,
    uncited,
    unknown_sources: [...unknown]
  };
}

function renderClaims(result: ClaimCheck): string {
  return [
    `**Claims check: ${result.passed ? "PASS" : "FAIL"}.** ${result.claims_checked} sentences with numbers checked; ${result.unsupported.length} contain a number not found in the evidence, ${result.uncited.length} have no citation.`,
    "",
    "Numbers not found in the evidence:",
    bullets(result.unsupported.map((item) => `${item.numbers.join(", ")} in: "${item.sentence}"`)),
    "",
    "Sentences with numbers and no citation:",
    bullets(result.uncited.map((sentence) => `"${sentence}"`)),
    "",
    "Citations that point to an unknown source id:",
    bullets(result.unknown_sources)
  ].join("\n");
}

export const checkClaimsTool = defineTool({
  name: "check_claims_against_evidence",
  title: "Check claims against evidence",
  description:
    "Check that every number in a document appears in the evidence supplied, and that each sentence with a number carries a citation marker such as " +
    "[[source:q3-survey]] or (source: q3-survey). Returns the sentences that contain an unsupported number, the uncited ones, and citations pointing to an unknown source. " +
    "It matches numbers exactly (1,200 equals 1200); it does not judge whether the evidence is good. Read-only.",
  readOnly: true,
  input: {
    document: z.string().min(1),
    evidence: z.array(evidenceSchema).describe("The sources the document relies on"),
    require_citations: z.boolean().default(true)
  },
  run(args) {
    const result = checkClaims(args.document, args.evidence, args.require_citations);
    return { markdown: renderClaims(result), data: result };
  }
});

export interface MathFailure {
  expression: string;
  stated: number;
  correct: number;
}

export interface MathCheck {
  passed: boolean;
  checked: number;
  failures: MathFailure[];
}

const NUMBER = String.raw`-?[$€£]?\d[\d,]*(?:\.\d+)?`;
const parse = (text: string) => Number(text.replace(/[$€£,]/g, ""));
const round = (value: number) => Math.round(value * 10000) / 10000;

function apply(left: number, operator: string, right: number): number {
  if (operator === "+") return left + right;
  if (operator === "-" || operator === "−") return left - right;
  if (operator === "/" || operator === "÷") return right === 0 ? Number.NaN : left / right;
  return left * right;
}

export function checkMath(document: string, tolerance = 0.01, percentTolerancePp = 0.5): MathCheck {
  const failures: MathFailure[] = [];
  const seen = new Set<string>();
  let checked = 0;
  const record = (expression: string, stated: number, correct: number, allowed: number) => {
    if (seen.has(expression)) return;
    seen.add(expression);
    checked += 1;
    if (!(Math.abs(stated - correct) <= allowed)) failures.push({ expression: expression.trim(), stated: round(stated), correct: round(correct) });
  };
  const operators = String.raw`[+\-−*/÷x×]`;

  // "12 + 30 = 42" and "42 = 12 + 30"
  for (const match of document.matchAll(new RegExp(`(${NUMBER})\\s*(${operators})\\s*(${NUMBER})\\s*=\\s*(${NUMBER})(?!\\s*${operators}\\s*\\d)`, "g"))) {
    record(match[0], parse(match[4]), apply(parse(match[1]), match[2], parse(match[3])), tolerance);
  }
  for (const match of document.matchAll(new RegExp(`(?<![\\d.,]\\s*${operators}\\s*)(${NUMBER})\\s*=\\s*(${NUMBER})\\s*(${operators})\\s*(${NUMBER})`, "g"))) {
    record(match[0], parse(match[1]), apply(parse(match[2]), match[3], parse(match[4])), tolerance);
  }
  // "15% of 200 = 30" and "15% of 200 is 30"
  for (const match of document.matchAll(new RegExp(`(${NUMBER})%\\s+of\\s+(${NUMBER})\\s*(?:=|is|equals)\\s*(${NUMBER})`, "gi"))) {
    record(match[0], parse(match[3]), (parse(match[1]) / 100) * parse(match[2]), tolerance);
  }
  // "from 200 to 250 (a 25% increase)": the stated percentage must match the change.
  for (const match of document.matchAll(new RegExp(`from\\s+(${NUMBER})(%?)\\s+to\\s+(${NUMBER})(%?)[^.\\n]{0,50}?(\\d+(?:\\.\\d+)?)%\\s*(increase|decrease|growth|drop|reduction|rise|fall|lift|decline|improvement)`, "gi"))) {
    if (match[2] === "%" || match[4] === "%") continue; // a change between two percentages is ambiguous (points or percent)
    const from = parse(match[1]);
    if (from === 0) continue;
    record(match[0], parse(match[5]), (Math.abs(parse(match[3]) - from) / Math.abs(from)) * 100, percentTolerancePp);
  }

  return { passed: failures.length === 0, checked, failures };
}

function renderMath(result: MathCheck): string {
  return [
    `**Math check: ${result.passed ? "PASS" : "FAIL"}.** ${result.checked} calculation${result.checked === 1 ? "" : "s"} found, ${result.failures.length} wrong.`,
    "",
    bullets(
      result.failures.map((failure) => `"${failure.expression}": stated ${fmt(failure.stated, 4)}, correct value ${fmt(failure.correct, 4)}`),
      result.checked === 0 ? "No calculations written out in a checkable form (such as '15% of 200 = 30' or 'from 200 to 250, a 25% increase')." : "All calculations are correct."
    )
  ].join("\n");
}

export const checkMathTool = defineTool({
  name: "check_math",
  title: "Check the arithmetic in a document",
  description:
    "Find calculations written out in a document and verify them: sums, differences, products and quotients ('120 + 30 = 150'), percentages of a number ('15% of 200 = 30') " +
    "and percentage changes ('from 200 to 250, a 25% increase'). Returns each wrong calculation with the correct value. It only checks arithmetic that is written out; " +
    "use check_reported_numbers to verify a figure against raw data. Read-only.",
  readOnly: true,
  input: {
    document: z.string().min(1),
    tolerance: z.number().min(0).default(0.01).describe("Allowed absolute difference for arithmetic"),
    percent_tolerance_pp: z.number().min(0).default(0.5).describe("Allowed difference, in percentage points, for stated percentage changes (covers rounding)")
  },
  run(args) {
    const result = checkMath(args.document, args.tolerance, args.percent_tolerance_pp);
    return { markdown: renderMath(result), data: result };
  }
});

export const validateBeforePublish = defineTool({
  name: "validate_before_publish",
  title: "Validate a document before publishing",
  description:
    "The single gate to run before a product document goes to stakeholders. Runs review_document, check_claims_against_evidence and check_math together and returns " +
    "PASS or FAIL with the list of blockers. Use this instead of calling the three checks one by one. Read-only.",
  readOnly: true,
  input: {
    document: z.string().min(1),
    document_type: z.enum(DOC_TYPES).default("prd"),
    evidence: z.array(evidenceSchema).default([]),
    quality_threshold: z.number().min(0).max(100).default(80).describe("Minimum review score"),
    require_citations: z.boolean().default(true)
  },
  run(args, ctx) {
    const review = reviewDocument(args.document, args.document_type, ctx.config);
    const claims = checkClaims(args.document, args.evidence, args.require_citations);
    const math = checkMath(args.document);

    const blockers: string[] = [];
    if (review.score < args.quality_threshold) blockers.push(`Review score ${review.score} is below the threshold of ${args.quality_threshold}.`);
    const high = review.findings.filter((finding) => finding.severity === "high");
    if (high.length > 0) blockers.push(`${high.length} high-severity review finding${high.length === 1 ? "" : "s"}: ${high.map((finding) => finding.title).join("; ")}.`);
    if (claims.unsupported.length > 0) blockers.push(`${claims.unsupported.length} sentence${claims.unsupported.length === 1 ? "" : "s"} with a number that is not in the evidence.`);
    if (claims.uncited.length > 0) blockers.push(`${claims.uncited.length} sentence${claims.uncited.length === 1 ? "" : "s"} with a number and no citation.`);
    if (claims.unknown_sources.length > 0) blockers.push(`Citations to unknown sources: ${claims.unknown_sources.join(", ")}.`);
    if (!math.passed) blockers.push(`${math.failures.length} wrong calculation${math.failures.length === 1 ? "" : "s"}.`);

    const pass = blockers.length === 0;
    const markdown = [
      `**Publish readiness: ${pass ? "PASS" : "FAIL"}.**`,
      "",
      table(
        ["Check", "Result"],
        [
          ["Review score", `${review.score}/100 (threshold ${args.quality_threshold})`],
          ["Claims against evidence", claims.passed ? "pass" : "fail"],
          ["Arithmetic", math.passed ? `pass (${math.checked} checked)` : "fail"]
        ]
      ),
      "",
      "Blockers:",
      bullets(blockers, "None. Ready to publish.")
    ].join("\n");

    return { markdown, data: { pass, blockers, review, claims, math } };
  }
});
