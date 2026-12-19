// Output formatting helpers. Tools return short markdown by default.

export function fmt(value: number, digits = 2): string {
  if (!Number.isFinite(value)) return String(value);
  const text = value.toLocaleString("en-US", { maximumFractionDigits: digits });
  return text === "-0" ? "0" : text;
}

export function pct(fraction: number, digits = 1): string {
  if (!Number.isFinite(fraction)) return "n/a";
  return `${(fraction * 100).toFixed(digits)}%`;
}

export function signedPct(fraction: number, digits = 1): string {
  if (!Number.isFinite(fraction)) return "n/a";
  return `${fraction >= 0 ? "+" : ""}${(fraction * 100).toFixed(digits)}%`;
}

export function pValue(value: number): string {
  if (value < 0.0001) return "<0.0001";
  return value.toFixed(4);
}

export function table(headers: string[], rows: Array<Array<string | number>>): string {
  if (rows.length === 0) return "_No rows._";
  const escape = (cell: string | number) => String(cell).replace(/\|/g, "\\|").replace(/\n/g, " ");
  return [
    `| ${headers.map(escape).join(" | ")} |`,
    `| ${headers.map(() => "---").join(" | ")} |`,
    ...rows.map((row) => `| ${row.map(escape).join(" | ")} |`)
  ].join("\n");
}

export function bullets(items: string[], empty = "None."): string {
  return items.length > 0 ? items.map((item) => `- ${item}`).join("\n") : empty;
}

export function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}
