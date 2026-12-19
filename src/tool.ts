// The shape every tool follows. A tool computes structured `data` and a short `markdown`
// rendering of it; the server decides which one to send based on the caller's `format`.

import type { z } from "zod";

import type { AdapterRegistry } from "./adapters/index.js";
import type { Config } from "./config.js";

export interface ToolContext {
  config: Config;
  adapters: AdapterRegistry;
  /** Injected clock, so tests are repeatable. */
  now: () => Date;
}

export interface ToolResult {
  markdown: string;
  data: unknown;
}

export interface ToolDef<Shape extends z.ZodRawShape = z.ZodRawShape> {
  name: string;
  title: string;
  description: string;
  input: Shape;
  /** False when the tool writes a file or calls an external system. */
  readOnly: boolean;
  /** True when the tool can reach systems outside this process. */
  openWorld?: boolean;
  /** Text added to the description from the loaded config, so callers can see the names they may use (metrics, themes, trackers). */
  context?: (config: Config) => string;
  run: (args: z.infer<z.ZodObject<Shape>>, ctx: ToolContext) => Promise<ToolResult> | ToolResult;
}

export function defineTool<Shape extends z.ZodRawShape>(def: ToolDef<Shape>): ToolDef<Shape> {
  return def;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyTool = ToolDef<any>;
