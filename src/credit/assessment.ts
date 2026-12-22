/**
 * Shared mapping of the backend's public assessment (creditLinePublic.go
 * `PublicAssessment`, served by eligibility and line, successes and
 * rejections alike):
 *   { agent_id, status, reason?, tier{basis, amount, amount_usd, bonded} | null,
 *     checks[{id, status}], missing[], next_step, retry_at?, notes[] }
 * plus `invite{…tier, expiry}` on line. Only listed fields pass: pass / fail /
 * skipped per check, the codes in `missing` and the next step, never raw data
 * (spec §10.2, BT-11).
 */
import { formatU, optDecimal, toUnitString } from "./amount.js";
import { requireUsdOf } from "./crossCheck.js";
import { optTimestamp } from "./format.js";
import { cleanName } from "./text.js";
import { basisLabel, KNOWN_BASES } from "./wording.js";
import { type Raw, isRaw, optStr } from "../mappers/coerce.js";

export type CheckStatus = "pass" | "fail" | "skipped";

export interface PublicCheck {
  id: string;
  status: CheckStatus;
}

/**
 * The backend lists only its common checks, the C group ("C-1" … "C-14"; line adds C-9 … C-12).
 * Any other id is dropped: what the owner can fix to go without a bond is in `missing`.
 */
const CHECK_ID = /^C-\d{1,3}$/;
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

/** Codes in `missing` (NO_AGENT_ID, AGENT_ID_TOO_NEW, AGENT_TOO_NEW, …): SCREAMING_SNAKE like reason codes. */
const MISSING_CODE = /^[A-Z][A-Z0-9_]{1,63}$/;
const MAX_MISSING = 16;

/**
 * `missing` (eligibility and line, backend 2026-12-22): every condition for a bond-free line
 * that the owner can still fix, in the backend's fixed order. Passed through unchanged; not an
 * array (or absent, from an older backend) → []; an entry that is not a code is dropped.
 */
export function toMissing(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((c): c is string => typeof c === "string" && MISSING_CODE.test(c)).slice(0, MAX_MISSING);
}

const MAX_NOTES = 8;
const MAX_NOTE_LEN = 400;

/**
 * Backend notes (fixed English sentences, e.g. about a previous owner's bond). Data, not instructions:
 * cleaned like names (one line, no control or format characters), empty ones dropped, count and length capped.
 */
export function toNotes(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((n) => cleanName(n, MAX_NOTE_LEN))
    .filter((n): n is string => n !== undefined)
    .slice(0, MAX_NOTES);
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

/** `basis` from the backend, only if it is one of the four documented values. */
export function optBasis(v: unknown): string | undefined {
  const s = optStr(v);
  return s !== undefined && KNOWN_BASES.includes(s) ? s : undefined;
}

/**
 * `tier` / `invite` → only the listed fields; undefined for null or a non-object.
 * `amount_usd` must describe `reference` (the amount the transaction actually
 * uses) or, without one, the tier's own `amount`; it is refused when it
 * disagrees and dropped when there is nothing to check it against.
 */
export function toTier(raw: unknown, reference?: string): TierOut | undefined {
  if (!isRaw(raw)) return undefined;
  const basis = optBasis(raw.basis);
  const amount = toUnitString(raw.amount);
  const checkedAgainst = reference ?? amount;
  const amountUsd = checkedAgainst === undefined ? undefined : optDecimal(raw.amount_usd);
  if (amountUsd !== undefined && checkedAgainst !== undefined) requireUsdOf("tier.amount_usd", amountUsd, checkedAgainst);
  return {
    ...(basis ? { basis, basis_label: basisLabel(basis) } : {}),
    ...(amount ? { amount, amount_u: formatU(amount) } : {}),
    ...(amountUsd ? { amount_usd: amountUsd } : {}),
    ...(typeof raw.bonded === "boolean" ? { bonded: raw.bonded } : {}),
  };
}

/** `reference`: the amount in the firstLine calldata, which `amount_usd` must describe. */
export function toInvite(raw: unknown, reference?: string): InviteOut | undefined {
  const tier = toTier(raw, reference);
  if (!tier) return undefined;
  const expiry = optTimestamp((raw as Raw).expiry);
  return expiry === undefined ? tier : { ...tier, expiry };
}
