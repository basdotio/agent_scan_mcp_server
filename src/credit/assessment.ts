/**
 * Shared mapping of the backend's public assessment (creditLinePublic.go
 * `PublicAssessment`, served by eligibility and line, successes and
 * rejections alike):
 *   { agent_id, status, reason?, tier{basis, amount, amount_usd, bonded} | null,
 *     checks[{id, status}], next_step, retry_at?, notes[] }
 * plus `invite{…tier, expiry}` on line. Whitelists only: pass / fail /
 * skipped per check and the next step, never raw data (spec §10.2, BT-11).
 */
import { formatU, optDecimal, toUnitString } from "./amount.js";
import { optTimestamp } from "./format.js";
import { basisLabel, KNOWN_BASES } from "./wording.js";
import { type Raw, isRaw, optStr } from "../mappers/coerce.js";

export type CheckStatus = "pass" | "fail" | "skipped";

export interface PublicCheck {
  id: string;
  status: CheckStatus;
}

const CHECK_ID = /^[A-Z]{1,4}-\d{1,3}$/; // "C-1", "W-4"
const CHECK_STATUSES: readonly string[] = ["pass", "fail", "skipped"];
const MAX_CHECKS = 64;

/** `[{id, status}]` → the same, keeping only well-formed ids and known statuses. */
export function toChecks(raw: unknown): PublicCheck[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(isRaw)
    .filter((c) => typeof c.id === "string" && CHECK_ID.test(c.id) && CHECK_STATUSES.includes(String(c.status)))
    .slice(0, MAX_CHECKS)
    .map((c) => ({ id: c.id as string, status: c.status as CheckStatus }));
}

const MAX_NOTES = 8;
const MAX_NOTE_LEN = 400;

/** Backend notes (fixed English sentences, e.g. about a previous owner's bond). Data, not instructions. */
export function toNotes(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((n): n is string => typeof n === "string" && n.trim() !== "")
    .slice(0, MAX_NOTES)
    .map((n) => n.slice(0, MAX_NOTE_LEN));
}

/** Lower-snake code such as `sign_consent`, `retry_at`, `deposit_bond`. */
export function optNextStep(v: unknown): string | undefined {
  const s = optStr(v);
  return s !== undefined && /^[a-z][a-z0-9_]{0,63}$/.test(s) ? s : undefined;
}

/** An id echoed back by the backend (agent, loan), if it is a well-formed uint. */
export function optUintId(v: unknown): string | undefined {
  const s = optStr(v);
  return s !== undefined && /^\d{1,78}$/.test(s) ? s : undefined;
}

export interface TierOut {
  basis?: string;
  basis_label?: string;
  amount?: string;
  amount_u?: string;
  amount_usd?: string;
  bonded?: boolean;
}

export interface InviteOut extends TierOut {
  expiry?: number;
}

/** `tier` / `invite` → whitelisted fields; undefined for null or a non-object. */
export function toTier(raw: unknown): TierOut | undefined {
  if (!isRaw(raw)) return undefined;
  const basisRaw = optStr(raw.basis);
  const basis = basisRaw && KNOWN_BASES.includes(basisRaw) ? basisRaw : undefined;
  const amount = toUnitString(raw.amount);
  const amountUsd = optDecimal(raw.amount_usd);
  return {
    ...(basis ? { basis, basis_label: basisLabel(basis) } : {}),
    ...(amount ? { amount, amount_u: formatU(amount) } : {}),
    ...(amountUsd ? { amount_usd: amountUsd } : {}),
    ...(typeof raw.bonded === "boolean" ? { bonded: raw.bonded } : {}),
  };
}

export function toInvite(raw: unknown): InviteOut | undefined {
  const tier = toTier(raw);
  if (!tier) return undefined;
  const expiry = optTimestamp((raw as Raw).expiry);
  return expiry === undefined ? tier : { ...tier, expiry };
}
