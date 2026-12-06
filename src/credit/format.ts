/** Formatting shared by owner-facing credit text. */
import { optNum } from "../mappers/coerce.js";

/** Unix seconds → "2026-12-20 08:00 UTC". */
export function formatUtc(sec: number): string {
  const iso = new Date(sec * 1000).toISOString(); // 2026-12-20T08:00:00.000Z
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
}

/** Year 3000; anything later is not a real timestamp (and would break Date). */
const MAX_TIMESTAMP = 32_503_680_000;

/** A positive unix-seconds timestamp, or undefined. */
export function optTimestamp(v: unknown): number | undefined {
  const n = optNum(v);
  return n !== undefined && Number.isInteger(n) && n > 0 && n <= MAX_TIMESTAMP ? n : undefined;
}

export const nowSeconds = (): number => Math.floor(Date.now() / 1000);
