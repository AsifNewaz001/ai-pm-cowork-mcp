// Knowledge add-on: keyword search (BM25) over the bundled framework library and your own notes.
// No vector database, no embeddings service, no network. Off by default; see README "Add-ons".

import fs from "node:fs";
import path from "node:path";
import { z } from "zod";

import { FRAMEWORKS_DIR } from "../../config.js";
import { bullets, table, truncate } from "../../lib/format.js";
import { contentWords, slugify } from "../../lib/text.js";
import { defineTool, type AnyTool } from "../../tool.js";
import type { Addon } from "../index.js";

export interface KnowledgeDoc {
  id: string;
  title: string;
  origin: "bundled" | "yours";
  file: string;
  meta: Record<string, string>;
  body: string;
}

interface Chunk {
  doc: KnowledgeDoc;
  heading: string;
  text: string;
  terms: Map<string, number>;
  length: number;
}

export function parseDoc(file: string, origin: KnowledgeDoc["origin"]): KnowledgeDoc {
  const raw = fs.readFileSync(file, "utf-8");
  const meta: Record<string, string> = {};
  let body = raw;
  const frontMatter = raw.match(/^---\n([\s\S]*?)\n---\n?/);
  if (frontMatter) {
    body = raw.slice(frontMatter[0].length);
    for (const line of frontMatter[1].split("\n")) {
      const separator = line.indexOf(":");
      if (separator > 0) meta[line.slice(0, separator).trim().toLowerCase()] = line.slice(separator + 1).trim().replace(/^"(.*)"$/, "$1");
    }
  }
  const heading = body.match(/^#\s+(.+)$/m);
  const title = meta.title ?? heading?.[1]?.trim() ?? path.basename(file).replace(/\.[^.]+$/, "");
  return { id: slugify(path.basename(file).replace(/\.[^.]+$/, "")), title, origin, file, meta, body: body.trim() };
}

function listFiles(target: string): string[] {
  if (!fs.existsSync(target)) return [];
  const stat = fs.statSync(target);
  if (stat.isFile()) return /\.(md|markdown|txt)$/i.test(target) ? [target] : [];
  return fs
    .readdirSync(target, { withFileTypes: true })
    .filter((entry) => !entry.name.startsWith("."))
    .flatMap((entry) => listFiles(path.join(target, entry.name)))
    .sort();
}

function chunk(doc: KnowledgeDoc): Chunk[] {
  const parts = doc.body.split(/\n(?=##\s+)/);
  return parts
    .map((part) => {
      const heading = part.match(/^##\s+(.+)$/m)?.[1]?.trim() ?? "Overview";
      const text = part.replace(/^#{1,2}\s+.+$/m, "").trim();
      // Title, aliases and heading count three times, so a query for a framework's name finds it first.
      const boosted = `${doc.title} ${doc.meta.aliases ?? ""} ${heading} `.repeat(3);
      const words = contentWords(`${boosted} ${text}`);
      const terms = new Map<string, number>();
      for (const word of words) terms.set(word, (terms.get(word) ?? 0) + 1);
      return { doc, heading, text, terms, length: words.length };
    })
    .filter((item) => item.text.length > 0);
}

export class KnowledgeIndex {
  readonly docs: KnowledgeDoc[];
  private readonly chunks: Chunk[];
  private readonly documentFrequency = new Map<string, number>();
  private readonly averageLength: number;

  constructor(userPaths: string[]) {
    const bundled = listFiles(FRAMEWORKS_DIR).map((file) => parseDoc(file, "bundled"));
    const yours = userPaths.flatMap((target) => listFiles(target)).map((file) => parseDoc(file, "yours"));
    this.docs = [...bundled, ...yours];
    this.chunks = this.docs.flatMap(chunk);
    for (const item of this.chunks) {
      for (const term of item.terms.keys()) this.documentFrequency.set(term, (this.documentFrequency.get(term) ?? 0) + 1);
    }
    this.averageLength = this.chunks.reduce((sum, item) => sum + item.length, 0) / Math.max(1, this.chunks.length);
  }

  get chunkCount(): number {
    return this.chunks.length;
  }

  search(query: string, limit: number): Array<{ chunk: Chunk; score: number }> {
    const terms = [...new Set(contentWords(query))];
    const k1 = 1.5;
    const b = 0.75;
    const total = this.chunks.length;
    return this.chunks
      .map((item) => {
        let score = 0;
        for (const term of terms) {
          const frequency = item.terms.get(term);
          if (!frequency) continue;
          const df = this.documentFrequency.get(term) ?? 0;
          const idf = Math.log(1 + (total - df + 0.5) / (df + 0.5));
          score += (idf * frequency * (k1 + 1)) / (frequency + k1 * (1 - b + (b * item.length) / this.averageLength));
        }
        return { chunk: item, score };
      })
      .filter((result) => result.score > 0)
      .sort((a, b2) => b2.score - a.score)
      .slice(0, limit);
  }

  find(name: string): KnowledgeDoc | undefined {
    const wanted = name.trim().toLowerCase();
    const slug = slugify(name);
    const aliases = (doc: KnowledgeDoc) => (doc.meta.aliases ?? "").split(",").map((alias) => alias.trim().toLowerCase());
    return (
      this.docs.find((doc) => doc.id === slug || doc.title.toLowerCase() === wanted || aliases(doc).includes(wanted)) ??
      this.docs.find((doc) => doc.title.toLowerCase().includes(wanted) || doc.id.includes(slug))
    );
  }
}

function credit(doc: KnowledgeDoc): string {
  const parts = [doc.meta.credit ? `Credit: ${doc.meta.credit}` : "", doc.meta.reference ? `Reference: ${doc.meta.reference}` : ""].filter(Boolean);
  return parts.join(". ");
}

export const knowledgeAddon: Addon = {
  name: "knowledge",
  description: "Search a library of product frameworks and your own notes, with no external services.",
  tools(options, baseDir): AnyTool[] {
    const paths = (Array.isArray(options.paths) ? options.paths : []).map((item) => path.resolve(baseDir, String(item)));
    let cached: KnowledgeIndex | null = null;
    const index = () => (cached ??= new KnowledgeIndex(paths));

    const searchKnowledge = defineTool({
      name: "search_knowledge",
      title: "Search the knowledge library",
      description:
        "Search the framework library that ships with this server, plus any notes folders added in the config, by keyword. Returns the best-matching passages with " +
        "their document, section and credit. Use it when a question is about how a product method works or what your own notes say; use get_framework when you know the name. Read-only.",
      readOnly: true,
      input: {
        query: z.string().min(2).describe("Topic or question, for example 'how to pick a north star metric'"),
        limit: z.number().int().min(1).max(15).default(4),
        detail: z.enum(["concise", "detailed"]).default("concise").describe("concise shortens each passage; detailed returns it in full")
      },
      run(args) {
        const hits = index().search(args.query, args.limit);
        if (hits.length === 0) {
          return { markdown: `Nothing in the library matches "${args.query}". Try other words, or call knowledge_stats to see what is indexed.`, data: { results: [] } };
        }
        const results = hits.map((hit) => ({
          document: hit.chunk.doc.title,
          document_id: hit.chunk.doc.id,
          section: hit.chunk.heading,
          origin: hit.chunk.doc.origin,
          score: Math.round(hit.score * 100) / 100,
          credit: credit(hit.chunk.doc),
          text: args.detail === "detailed" ? hit.chunk.text : truncate(hit.chunk.text.replace(/\s+/g, " "), 320)
        }));
        const markdown = results
          .map((result) => `### ${result.document}: ${result.section}\n${result.text}\n_${[result.origin === "bundled" ? "Bundled library" : "Your notes", result.credit].filter(Boolean).join(". ")}_`)
          .join("\n\n");
        return { markdown, data: { results } };
      }
    });

    const getFramework = defineTool({
      name: "get_framework",
      title: "Get a framework",
      description:
        "Return one document from the knowledge library in full, by name (for example 'rice', 'kano', 'north star metric', 'pre-mortem'). " +
        "Each framework says what it is, when to use it, how to apply it, what to watch out for, and who to credit. Read-only.",
      readOnly: true,
      input: { name: z.string().min(2).describe("Framework name or alias") },
      run(args) {
        const doc = index().find(args.name);
        if (!doc) {
          const titles = index().docs.map((item) => item.title).join(", ");
          throw new Error(`No framework called '${args.name}'. Available: ${titles}.`);
        }
        return { markdown: [doc.body, "", credit(doc)].join("\n").trim(), data: { id: doc.id, title: doc.title, origin: doc.origin, meta: doc.meta, body: doc.body } };
      }
    });

    const knowledgeStats = defineTool({
      name: "knowledge_stats",
      title: "Knowledge library statistics",
      description: "List what the knowledge library contains: number of documents and passages, and every document with its category and origin (bundled or yours). Use it to check coverage before relying on search. Read-only.",
      readOnly: true,
      input: {},
      run() {
        const library = index();
        const markdown = [
          `**${library.docs.length} documents, ${library.chunkCount} searchable passages** (${library.docs.filter((doc) => doc.origin === "bundled").length} bundled, ${library.docs.filter((doc) => doc.origin === "yours").length} yours).`,
          "",
          table(["Document", "Category", "Origin"], library.docs.map((doc) => [doc.title, doc.meta.category ?? "", doc.origin])),
          "",
          "Your own folders:",
          bullets(paths, "None configured. Add addons.knowledge.paths in the config to index your notes.")
        ].join("\n");
        return { markdown, data: { documents: library.docs.map((doc) => ({ id: doc.id, title: doc.title, category: doc.meta.category ?? null, origin: doc.origin })), passages: library.chunkCount } };
      }
    });

    return [searchKnowledge, getFramework, knowledgeStats];
  }
};
