// Adapter registry: maps the adapter names used in the config to factories, and builds
// instances lazily so a missing credential only fails the tool that needs it.

import type { Config } from "../config.js";
import { fileRecordsFactory, mockRecordsFactory } from "./file-records.js";
import { trackerFactories } from "./trackers.js";
import type { AdapterEnvironment, Notifier, RecordsProvider, RecordsProviderFactory, TrackerAdapter, TrackerAdapterFactory } from "./types.js";

export * from "./types.js";
export { FileRecordsProvider } from "./file-records.js";
export { MockTracker } from "./trackers.js";

const recordsFactories = new Map<string, RecordsProviderFactory>([
  ["mock", mockRecordsFactory],
  ["file", fileRecordsFactory]
]);
const trackers = new Map<string, TrackerAdapterFactory>(Object.entries(trackerFactories));

/** Register your own records adapter under a name the config can refer to. */
export function registerRecordsAdapter(name: string, factory: RecordsProviderFactory): void {
  recordsFactories.set(name, factory);
}

/** Register your own tracker adapter under a name the config can refer to. */
export function registerTrackerAdapter(name: string, factory: TrackerAdapterFactory): void {
  trackers.set(name, factory);
}

/** Posts `{ title, text }` as JSON to PMCOWORK_WEBHOOK_URL. Chat tools that accept `{ text }` work as is. */
function webhookNotifier(environment: AdapterEnvironment): Notifier {
  return {
    name: "webhook",
    async notify(message) {
      const url = environment.env.PMCOWORK_WEBHOOK_URL;
      if (!url) {
        throw new Error("Set PMCOWORK_WEBHOOK_URL to send notifications.");
      }
      const response = await environment.fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: message.title, text: `*${message.title}*\n${message.text}` })
      });
      return { ok: response.ok, detail: response.ok ? "Sent" : `Webhook answered ${response.status}` };
    }
  };
}

export interface AdapterRegistry {
  /** The records provider behind a configured data source, and the entity that source reads. */
  records(sourceName: string): { provider: RecordsProvider; entity: string };
  tracker(name?: string): TrackerAdapter;
  notifier(): Notifier;
}

export function createAdapterRegistry(
  config: Config,
  overrides: { env?: Record<string, string | undefined>; fetch?: typeof fetch; baseDir?: string } = {}
): AdapterRegistry {
  const environment: AdapterEnvironment = {
    config,
    env: overrides.env ?? process.env,
    fetch: overrides.fetch ?? ((input, init) => fetch(input, init)),
    baseDir: overrides.baseDir ?? process.cwd()
  };
  const recordInstances = new Map<string, RecordsProvider>();
  const trackerInstances = new Map<string, TrackerAdapter>();

  return {
    records(sourceName) {
      const ref = config.data_sources[sourceName];
      if (!ref) {
        throw new Error(`Unknown data source '${sourceName}'. Configured sources: ${Object.keys(config.data_sources).join(", ") || "none"}.`);
      }
      let provider = recordInstances.get(sourceName);
      if (!provider) {
        const factory = recordsFactories.get(ref.adapter);
        if (!factory) {
          throw new Error(`Data source '${sourceName}' uses adapter '${ref.adapter}', which is not registered. Registered: ${[...recordsFactories.keys()].join(", ")}.`);
        }
        provider = factory(ref.options ?? {}, environment);
        recordInstances.set(sourceName, provider);
      }
      return { provider, entity: ref.entity ?? sourceName };
    },
    tracker(name) {
      const key = name ?? config.default_tracker;
      const ref = config.trackers[key];
      if (!ref) {
        throw new Error(`Unknown tracker '${key}'. Configured trackers: ${Object.keys(config.trackers).join(", ") || "none"}.`);
      }
      let instance = trackerInstances.get(key);
      if (!instance) {
        const factory = trackers.get(ref.adapter);
        if (!factory) {
          throw new Error(`Tracker '${key}' uses adapter '${ref.adapter}', which is not registered. Registered: ${[...trackers.keys()].join(", ")}.`);
        }
        instance = factory(ref.options ?? {}, environment);
        trackerInstances.set(key, instance);
      }
      return instance;
    },
    notifier() {
      return webhookNotifier(environment);
    }
  };
}
