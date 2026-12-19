// Adapter contracts. Every external system sits behind one of these three interfaces,
// so it can be swapped without touching a tool. See docs/ADAPTERS.md for a walkthrough.

import type { Config } from "../config.js";
import type { Row } from "../data.js";

export interface RecordQuery {
  /** Table-like collection to read, for example "orders". */
  entity: string;
  /** Inclusive ISO date or datetime bounds, applied to the entity's date field when the adapter knows it. */
  since?: string;
  until?: string;
  limit?: number;
}

export interface StatusQuery {
  record_id?: string;
  status?: string;
  since?: string;
  until?: string;
  limit?: number;
}

/** One status change of one record, in a shape that is the same for every system. */
export interface StatusUpdate {
  record_id: string;
  status: string;
  /** ISO 8601 datetime. */
  occurred_at: string;
  actor?: string;
  location?: string;
  note?: string;
}

/** Read access to raw records and their status history: an order system, a logistics platform, a CRM, a warehouse table. */
export interface RecordsProvider {
  readonly name: string;
  listEntities(): Promise<string[]>;
  listRecords(query: RecordQuery): Promise<Row[]>;
  getStatusUpdates(query: StatusQuery): Promise<StatusUpdate[]>;
}

export interface Ticket {
  id: string;
  title: string;
  description: string;
  owner: string;
  due_date?: string;
  estimate?: number;
  acceptance_criteria: string[];
  labels?: string[];
}

export interface TrackerResult {
  ticket_id: string;
  ok: boolean;
  external_id?: string;
  url?: string;
  detail: string;
}

/** Write access to an issue tracker. */
export interface TrackerAdapter {
  readonly name: string;
  createTickets(tickets: Ticket[]): Promise<TrackerResult[]>;
}

export interface Notification {
  title: string;
  text: string;
}

/** One-way notification channel (chat webhook, sheet webhook, anything that accepts a JSON POST). */
export interface Notifier {
  readonly name: string;
  notify(message: Notification): Promise<{ ok: boolean; detail: string }>;
}

/** What an adapter factory receives. `fetch` is injected so adapters can be tested offline. */
export interface AdapterEnvironment {
  config: Config;
  env: Record<string, string | undefined>;
  fetch: typeof fetch;
  /** Folder that relative paths in adapter options are resolved against (the config file's folder). */
  baseDir: string;
}

export type RecordsProviderFactory = (options: Record<string, unknown>, environment: AdapterEnvironment) => RecordsProvider;
export type TrackerAdapterFactory = (options: Record<string, unknown>, environment: AdapterEnvironment) => TrackerAdapter;
