/** Shared, defensive coercion helpers for mapping untyped backend JSON. */

export type Raw = Record<string, unknown>;

export function str(v: unknown): string {
  return typeof v === "string" ? v : v == null ? "" : String(v);
}

export function num(v: unknown): number {
  if (typeof v === "number") return v;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    if (!Number.isNaN(n)) return n;
  }
  return 0;
}

export function optNum(v: unknown): number | undefined {
  return v === undefined || v === null ? undefined : num(v);
}

export function optStr(v: unknown): string | undefined {
  return v === undefined || v === null || v === "" ? undefined : str(v);
}

/** number | null passthrough (preserves the meaningful "null = no data" signal). */
export function numOrNull(v: unknown): number | null {
  return v === null || v === undefined ? null : num(v);
}

/** A plain JSON object (not null, not an array). */
export function isRaw(v: unknown): v is Raw {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** The object itself, or an empty one when the backend sent something else. */
export function asRaw(v: unknown): Raw {
  return isRaw(v) ? v : {};
}
