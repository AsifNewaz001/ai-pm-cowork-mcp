import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { createAdapterRegistry } from "../src/adapters/index.js";
import { loadConfig } from "../src/config.js";
import { buildServer, runTool } from "../src/server.js";

export interface SetupOptions {
  env?: Record<string, string>;
  config?: Record<string, unknown>;
  fetch?: typeof fetch;
  files?: Record<string, string>;
}

const noNetwork: typeof fetch = async () => {
  throw new Error("Network access is disabled in tests");
};

/** A server built in an empty temporary folder, with a fixed clock and no network. */
export function setup(options: SetupOptions = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pmcowork-test-"));
  for (const [name, content] of Object.entries(options.files ?? {})) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), content);
  }
  if (options.config) fs.writeFileSync(path.join(dir, "pmcowork.config.json"), JSON.stringify(options.config));
  const env = options.env ?? {};
  const loaded = loadConfig({ env, cwd: dir });
  const adapters = createAdapterRegistry(loaded.config, { env, fetch: options.fetch ?? noNetwork, baseDir: loaded.baseDir });
  const built = buildServer({ loaded, adapters, now: () => new Date("2026-04-01T12:00:00Z") });
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const call = async (name: string, args: unknown = {}): Promise<{ markdown: string; data: any }> => {
    const tool = built.tools.find((candidate) => candidate.name === name);
    if (!tool) throw new Error(`No tool named ${name}`);
    return runTool(tool, args, built.context);
  };
  return { ...built, dir, call };
}

export function near(actual: number, expected: number, tolerance: number): boolean {
  return Math.abs(actual - expected) <= tolerance;
}
