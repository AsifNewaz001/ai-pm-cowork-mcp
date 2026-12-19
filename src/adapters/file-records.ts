// Records provider backed by CSV or JSON files in one folder: `<dir>/<entity>.csv` or `.json`.
// The `mock` adapter is this provider pointed at the synthetic data shipped in examples/data.

import fs from "node:fs";
import path from "node:path";

import { EXAMPLES_DIR } from "../config.js";
import { readDataFile, toDate, type Row } from "../data.js";
import type { RecordQuery, RecordsProvider, RecordsProviderFactory, StatusQuery, StatusUpdate } from "./types.js";

export interface StatusMapping {
  entity: string;
  id_field: string;
  status_field: string;
  time_field: string;
  actor_field?: string;
  location_field?: string;
  note_field?: string;
}

export interface FileRecordsOptions {
  dir: string;
  /** Which column holds the date used by since/until, per entity. */
  date_fields?: Record<string, string>;
  status?: StatusMapping;
}

const DEFAULT_STATUS: StatusMapping = {
  entity: "status_events",
  id_field: "order_id",
  status_field: "status",
  time_field: "occurred_at",
  actor_field: "actor",
  location_field: "location",
  note_field: "note"
};

function inWindow(value: unknown, since?: string, until?: string): boolean {
  if (!since && !until) return true;
  const date = toDate(value);
  if (!date) return false;
  if (since && date.getTime() < new Date(since).getTime()) return false;
  if (until) {
    // A date without a time means "through the end of that day".
    const end = /T/.test(until) ? new Date(until).getTime() : new Date(`${until}T23:59:59.999Z`).getTime();
    if (date.getTime() > end) return false;
  }
  return true;
}

export class FileRecordsProvider implements RecordsProvider {
  readonly name: string;
  private readonly options: FileRecordsOptions;

  constructor(options: FileRecordsOptions, name = "file") {
    this.options = options;
    this.name = name;
  }

  async listEntities(): Promise<string[]> {
    if (!fs.existsSync(this.options.dir)) return [];
    return fs
      .readdirSync(this.options.dir)
      .filter((file) => /\.(csv|json)$/i.test(file))
      .map((file) => file.replace(/\.(csv|json)$/i, ""))
      .sort();
  }

  async listRecords(query: RecordQuery): Promise<Row[]> {
    const file = ["csv", "json"].map((ext) => path.join(this.options.dir, `${query.entity}.${ext}`)).find((candidate) => fs.existsSync(candidate));
    if (!file) {
      const known = (await this.listEntities()).join(", ") || "none";
      throw new Error(`Entity '${query.entity}' not found in ${this.options.dir}. Available: ${known}.`);
    }
    let rows = readDataFile(file);
    const dateField = this.options.date_fields?.[query.entity];
    if (dateField && (query.since || query.until)) {
      rows = rows.filter((row) => inWindow(row[dateField], query.since, query.until));
    }
    return query.limit ? rows.slice(0, query.limit) : rows;
  }

  async getStatusUpdates(query: StatusQuery): Promise<StatusUpdate[]> {
    const map = this.options.status ?? DEFAULT_STATUS;
    const rows = await this.listRecords({ entity: map.entity });
    const text = (row: Row, field?: string) => (field && row[field] !== undefined && String(row[field]).trim() !== "" ? String(row[field]) : undefined);
    const updates = rows
      .map((row): StatusUpdate => ({
        record_id: String(row[map.id_field] ?? ""),
        status: String(row[map.status_field] ?? ""),
        occurred_at: String(row[map.time_field] ?? ""),
        actor: text(row, map.actor_field),
        location: text(row, map.location_field),
        note: text(row, map.note_field)
      }))
      .filter((update) => update.record_id !== "" && toDate(update.occurred_at) !== null)
      .filter((update) => !query.record_id || update.record_id === query.record_id)
      .filter((update) => !query.status || update.status.toLowerCase() === query.status.toLowerCase())
      .filter((update) => inWindow(update.occurred_at, query.since, query.until))
      .sort((a, b) => new Date(a.occurred_at).getTime() - new Date(b.occurred_at).getTime());
    return query.limit ? updates.slice(-query.limit) : updates;
  }
}

export const fileRecordsFactory: RecordsProviderFactory = (options, environment) => {
  if (typeof options.dir !== "string") {
    throw new Error("The 'file' records adapter needs options.dir (a folder with one .csv or .json per entity).");
  }
  return new FileRecordsProvider({ ...(options as unknown as FileRecordsOptions), dir: path.resolve(environment.baseDir, options.dir) });
};

export const mockRecordsFactory: RecordsProviderFactory = () =>
  new FileRecordsProvider(
    {
      dir: path.join(EXAMPLES_DIR, "data"),
      date_fields: { orders: "created_at", feedback: "created_at", events: "occurred_at", status_events: "occurred_at" }
    },
    "mock"
  );
