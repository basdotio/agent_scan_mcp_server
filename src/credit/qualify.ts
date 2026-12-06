/**
 * `qualifies_after` (loans items, tx/borrow, tx/repay): repaying after this
 * time, and by the due time, counts toward the qualified record (a raise
 * condition). Always taken from the backend, never derived from issue time,
 * since the holding period differs per network (testnet: minutes).
 *
 *   number    → counts if repaid after it and by the due time
 *   null      → never counts (term shorter than the holding period); a time
 *               later than the due time is treated the same way
 *   undefined → the backend did not say; make no claim
 */
import { optTimestamp } from "./format.js";

export type QualifyTime = number | null | undefined;

export function qualifyTime(raw: unknown, dueAt: number | undefined): QualifyTime {
  if (raw === null) return null;
  const at = optTimestamp(raw);
  if (at === undefined) return undefined;
  return dueAt !== undefined && at > dueAt ? null : at;
}

export const NEVER_QUALIFIES =
  "this term is shorter than the qualifying hold, so even an on-time repayment does not count as a qualifying repayment (it does not help toward a higher line)";
