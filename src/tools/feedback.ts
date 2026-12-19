// Feedback synthesis with auditable, keyword-based themes. Every count traces back to row ids.

import { z } from "zod";

import { dataInputShape, loadRows, toDate, type Row } from "../data.js";
import { bullets, fmt, pct, table, truncate } from "../lib/format.js";
import { containsPhrase, frequentPhrases, scrubPii } from "../lib/text.js";
import { defineTool } from "../tool.js";

interface ThemeResult {
  theme: string;
  mentions: number;
  share: number;
  severity: number;
  sources: Record<string, number>;
  segments: Record<string, number>;
  convergent: boolean;
  trend: "rising" | "falling" | "steady" | "unknown";
  score: number;
  quotes: Array<{ id: string; text: string }>;
  row_ids: string[];
}

function tally(rows: Row[], field: string | undefined): Record<string, number> {
  const counts: Record<string, number> = {};
  if (!field) return counts;
  for (const row of rows) {
    const key = String(row[field] ?? "").trim() || "(blank)";
    counts[key] = (counts[key] ?? 0) + 1;
  }
  return counts;
}

export const synthesizeFeedback = defineTool({
  name: "synthesize_feedback",
  title: "Synthesize user feedback",
  description:
    "Group raw feedback (support tickets, feature requests, interview notes, reviews) into themes and rank them, with counts, share, breakdown by source and segment, " +
    "trend, and quotes traced to row ids. Themes are matched by keyword lists from the config or passed in, so the result can be audited and repeated. " +
    "Feedback that fits no theme is mined for recurring phrases, which suggests themes to add. Emails, phone numbers and card numbers are removed from quotes. " +
    "Score = mentions x severity x 1.5 when a theme appears in two or more sources. Read-only.",
  readOnly: true,
  context: (config) => `Themes in this configuration: ${Object.keys(config.feedback.themes).join(", ") || "none, so pass themes"}.`,
  input: {
    ...dataInputShape,
    text_field: z.string().default("text").describe("Column holding the feedback text"),
    id_field: z.string().default("id").describe("Column holding a row id; row position is used when it is missing"),
    source_field: z.string().optional().describe("Column saying where the feedback came from (ticket, request, interview)"),
    segment_field: z.string().optional().describe("Column holding the customer segment"),
    date_field: z.string().optional().describe("Column holding the date, used for the trend"),
    themes: z
      .record(z.string(), z.object({ keywords: z.array(z.string()).min(1), severity: z.number().min(1).max(5).optional() }))
      .optional()
      .describe("Theme definitions. Replaces the themes in the config when given."),
    quotes_per_theme: z.number().int().min(0).max(5).default(2),
    max_themes: z.number().int().min(1).max(30).default(10)
  },
  async run(args, ctx) {
    const { rows, origin } = await loadRows(args, ctx);
    const themes = args.themes ?? ctx.config.feedback.themes;
    if (Object.keys(themes).length === 0) {
      throw new Error("No themes defined. Pass 'themes', or add feedback.themes to the config.");
    }

    const entries = rows
      .map((row, index) => ({ row, id: String(row[args.id_field] ?? "").trim() || `row-${index + 1}`, text: String(row[args.text_field] ?? "").trim() }))
      .filter((entry) => entry.text.length > 0);
    if (entries.length === 0) {
      throw new Error(`No text found in column '${args.text_field}'. Columns present: ${Object.keys(rows[0] ?? {}).join(", ") || "none"}.`);
    }

    // The trend compares the later half of the date range with the earlier half.
    const dates = args.date_field ? entries.map((entry) => toDate(entry.row[args.date_field as string])?.getTime()).filter((time): time is number => time !== undefined) : [];
    const midpoint = dates.length >= 4 ? (Math.min(...dates) + Math.max(...dates)) / 2 : null;

    const redacted = new Set<string>();
    const matchedIds = new Set<string>();
    const results: ThemeResult[] = [];

    for (const [theme, definition] of Object.entries(themes)) {
      const hits = entries.filter((entry) => definition.keywords.some((keyword) => containsPhrase(entry.text, keyword)));
      if (hits.length === 0) continue;
      hits.forEach((hit) => matchedIds.add(hit.id));
      const sources = tally(hits.map((hit) => hit.row), args.source_field);
      const convergent = Object.keys(sources).length >= 2;
      const severity = definition.severity ?? 3;

      let trend: ThemeResult["trend"] = "unknown";
      if (midpoint !== null && args.date_field) {
        const later = hits.filter((hit) => (toDate(hit.row[args.date_field as string])?.getTime() ?? 0) > midpoint).length;
        const earlier = hits.length - later;
        trend = later > earlier * 1.25 ? "rising" : earlier > later * 1.25 ? "falling" : "steady";
      }

      // Prefer feedback that belongs to this theme only and hits several of its keywords, then the shortest.
      const otherThemes = Object.entries(themes).filter(([name]) => name !== theme);
      const rank = (text: string) => {
        const shared = otherThemes.some(([, other]) => other.keywords.some((keyword) => containsPhrase(text, keyword))) ? 1 : 0;
        const strength = definition.keywords.filter((keyword) => containsPhrase(text, keyword)).length;
        return { shared, strength };
      };
      const quotes = hits
        .filter((hit) => hit.text.length >= 20)
        .map((hit) => ({ hit, ...rank(hit.text) }))
        .sort((a, b) => a.shared - b.shared || b.strength - a.strength || a.hit.text.length - b.hit.text.length)
        .filter((entry, position, list) => list.findIndex((other) => other.hit.text === entry.hit.text) === position)
        .slice(0, args.quotes_per_theme)
        .map(({ hit }) => {
          const scrubbed = scrubPii(hit.text);
          scrubbed.categories.forEach((category) => redacted.add(category));
          return { id: hit.id, text: truncate(scrubbed.text, 220) };
        });

      results.push({
        theme,
        mentions: hits.length,
        share: hits.length / entries.length,
        severity,
        sources,
        segments: tally(hits.map((hit) => hit.row), args.segment_field),
        convergent,
        trend,
        score: hits.length * severity * (convergent ? 1.5 : 1),
        quotes,
        row_ids: hits.map((hit) => hit.id)
      });
    }

    results.sort((a, b) => b.score - a.score);
    const top = results.slice(0, args.max_themes);
    const unmatched = entries.filter((entry) => !matchedIds.has(entry.id));
    const emerging = frequentPhrases(unmatched.map((entry) => entry.text), 2, 6);

    const sections = [
      `**${entries.length} pieces of feedback from ${origin}: ${results.length} themes found, ${pct(unmatched.length / entries.length, 0)} matched no theme.**`,
      "",
      table(
        ["Theme", "Mentions", "Share", "Severity", "Sources", "Trend", "Score"],
        top.map((result) => [
          result.theme,
          result.mentions,
          pct(result.share, 0),
          result.severity,
          Object.keys(result.sources).length > 0 ? `${Object.keys(result.sources).length}${result.convergent ? " (convergent)" : ""}` : "n/a",
          result.trend,
          fmt(result.score, 1)
        ])
      )
    ];
    if (args.quotes_per_theme > 0) {
      sections.push("", "Representative quotes:");
      for (const result of top.slice(0, 5)) {
        sections.push(`- ${result.theme}`, ...result.quotes.map((quote) => `  - "${quote.text}" (${quote.id})`));
      }
    }
    sections.push(
      "",
      "Recurring phrases in feedback that matched no theme (candidates for new themes):",
      bullets(emerging.map((item) => `"${item.phrase}" in ${item.count} items`), "None found."),
      "",
      "Method: a row counts for a theme when it contains one of the theme's keywords as a whole word or phrase. A row can count for more than one theme. " +
        "Score = mentions x severity x 1.5 if the theme appears in two or more sources." +
        (redacted.size > 0 ? ` Removed from quotes: ${[...redacted].join(", ")}.` : "")
    );

    return {
      markdown: sections.join("\n"),
      data: {
        total_items: entries.length,
        unmatched_items: unmatched.length,
        themes: results,
        emerging_phrases: emerging,
        pii_categories_redacted: [...redacted]
      }
    };
  }
});
