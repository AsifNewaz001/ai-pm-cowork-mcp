// Add-ons are optional tool packs. They stay out of the tool list until switched on in the
// config (`addons.<name>.enabled: true`) or with PMCOWORK_ADDONS=name1,name2.

import type { Config } from "../config.js";
import type { AnyTool } from "../tool.js";
import { knowledgeAddon } from "./knowledge/index.js";

export interface Addon {
  name: string;
  description: string;
  /** Build the add-on's tools. `options` is the add-on's block from the config; `baseDir` is where relative paths resolve. */
  tools(options: Record<string, unknown>, baseDir: string): AnyTool[];
}

const registry = new Map<string, Addon>([[knowledgeAddon.name, knowledgeAddon]]);

/** Register your own add-on before calling buildServer. */
export function registerAddon(addon: Addon): void {
  registry.set(addon.name, addon);
}

export function availableAddons(): Addon[] {
  return [...registry.values()];
}

export function enabledAddonTools(config: Config, baseDir: string): Array<{ addon: Addon; tools: AnyTool[] }> {
  const out: Array<{ addon: Addon; tools: AnyTool[] }> = [];
  for (const [name, options] of Object.entries(config.addons)) {
    if (options.enabled !== true) continue;
    const addon = registry.get(name);
    if (!addon) {
      throw new Error(`Add-on '${name}' is enabled in the config but not installed. Available add-ons: ${[...registry.keys()].join(", ")}.`);
    }
    out.push({ addon, tools: addon.tools(options, baseDir) });
  }
  return out;
}
