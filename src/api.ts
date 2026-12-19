// Public API for people who embed the server or extend it with their own adapters, tools and add-ons.

export { buildServer, describeTool, runTool, CORE_TOOLS, VERSION, type BuildOptions, type Built } from "./server.js";
export { loadConfig, DEFAULT_CONFIG, type Config, type LoadedConfig, type MetricDefinition, type Condition } from "./config.js";
export { createAdapterRegistry, registerRecordsAdapter, registerTrackerAdapter, FileRecordsProvider, MockTracker } from "./adapters/index.js";
export type {
  AdapterEnvironment,
  AdapterRegistry,
  Notifier,
  RecordQuery,
  RecordsProvider,
  RecordsProviderFactory,
  StatusQuery,
  StatusUpdate,
  Ticket,
  TrackerAdapter,
  TrackerAdapterFactory,
  TrackerResult
} from "./adapters/index.js";
export { registerAddon, availableAddons, type Addon } from "./addons/index.js";
export { defineTool, type AnyTool, type ToolContext, type ToolDef, type ToolResult } from "./tool.js";
export type { Row } from "./data.js";
