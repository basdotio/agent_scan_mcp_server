/**
 * Map `GET /credit/check` (creditLineCheck.go `CheckRecord`, creditLineCheckDetail.go
 * `CheckDetail`) → credit_record output.
 *
 *   ?agent_id=        → one record
 *   ?address= / name= → { query, wallet|null, agents: [record, …] } (at most 20)
 *   record: { agent_id, agent_uid, name|null, exists, has_record, owner_defaulted, verdict,
 *             line|null, repayment, raise_progress?, bond|null, defaulted, default?,
 *             score_onchain (older backends), enrolled_at, evidence }   (detail only when has_record;
 *             owner_defaulted and verdict also without a record, for a registered agent)
 *
 * Only listed fields are copied, so nothing the spec keeps off public surfaces leaks
 * (§10.2): `score_onchain` is dropped (it is only one raise condition, never a
 * headline number). No record → identity fields plus `owner_defaulted` and `verdict`
 * (2026-12-14; an older backend sends only the identity fields). `basis` is one of the
 * four documented values or dropped; `name` and `query` are cleaned
 * (text.ts); an `amount_usd` that disagrees with its `amount` is refused.
 */
import { formatU, optDecimal, toUnitString } from "../credit/amount.js";
import { optBasis, optUintId } from "../credit/assessment.js";
import { requireSame, requireUsdOf } from "../credit/crossCheck.js";
import { formatUtc, optTimestamp } from "../credit/format.js";
import type { OpenLoan } from "../credit/reminders.js";
import { cleanName } from "../credit/text.js";
import { basisLabel } from "../credit/wording.js";
import { type Raw, isRaw, num, optStr } from "./coerce.js";
import { openLoanView } from "./creditLoans.js";

const HEX = /^0x[0-9a-fA-F]{1,64}$/;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const MAX_RECORDS = 20;

const optHex = (v: unknown): string | undefined => {
  const s = optStr(v);
  return s !== undefined && HEX.test(s) ? s : undefined;
};
const optBool = (v: unknown): boolean | undefined => (typeof v === "boolean" ? v : undefined);
const optAddress = (v: unknown): string | undefined => (typeof v === "string" && ADDRESS.test(v) ? v : undefined);
const isCount = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const optCount = (v: unknown): number | undefined =>
  v === undefined || v === null ? undefined : Math.max(0, Math.trunc(num(v)));

/**
 * agents.uid (the id the other agent-scan tools take): positive safe integer,
 * `null` when the backend has no indexed agent row, undefined when absent.
 */
function optUid(v: unknown): number | null | undefined {
  if (v === null) return null;
  const n = typeof v === "string" && /^\d{1,15}$/.test(v) ? Number(v) : v;
  return typeof n === "number" && Number.isSafeInteger(n) && n > 0 ? n : undefined;
}

/** Drop undefined values so the JSON only shows what the backend actually said. */
function compact<T extends Record<string, unknown>>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
}

/** `amount_usd` that describes `amount` exactly (refused otherwise); dropped without an amount. */
function checkedUsd(field: string, amount: string | undefined, rawUsd: unknown): string | undefined {
  const usd = optDecimal(rawUsd);
  if (usd === undefined || amount === undefined) return undefined;
  requireUsdOf(field, usd, amount);
  return usd;
}

/** `null` = no line open (meaningful), undefined = field missing. */
function toLine(raw: unknown) {
  if (raw === null) return null;
  if (!isRaw(raw)) return undefined;
  const basis = optBasis(raw.basis);
  const backer = optStr(raw.backer);
  const amount = toUnitString(raw.amount);
  return compact({
    amount,
    amount_u: formatU(amount),
    amount_usd: checkedUsd("line.amount_usd", amount, raw.amount_usd),
    available_usd: optDecimal(raw.available_usd),
    backer: backer !== undefined && /^(treasury|\d{1,78})$/.test(backer) ? backer : undefined,
    bonded: optBool(raw.bonded),
    basis,
    basis_label: basisLabel(basis),
    opened_at: optTimestamp(raw.opened_at),
    frozen: optBool(raw.frozen),
    /** The line holder (the treasury's lineOwner): the only address that can draw on it. */
    owner: optAddress(raw.owner),
  });
}

/**
 * check?address= / ?name= `wallet`: the address's own repayment facts, counting only
 * draws taken while it owned the agent (owner_at_borrow). `null` when nobody holds the
 * name; undefined (dropped) when missing or malformed — every field is required.
 */
export function toWallet(raw: unknown) {
  if (raw === null) return null;
  if (!isRaw(raw)) return undefined;
  const address = optAddress(raw.address);
  const { on_time, late, not_repaid_on_time, repaid_on_time } = raw;
  if (address === undefined || !isCount(on_time) || !isCount(late) || !isCount(not_repaid_on_time)) return undefined;
  if (typeof repaid_on_time !== "boolean") return undefined;
  return { address, on_time, late, not_repaid_on_time, repaid_on_time };
}

function toRepayment(raw: unknown) {
  if (!isRaw(raw)) return undefined;
  return compact({
    loans_repaid: optCount(raw.loans_repaid),
    qualified: optCount(raw.qualified),
    on_time: optCount(raw.on_time),
    late: optCount(raw.late),
    repaid_by_other: optCount(raw.repaid_by_other),
    paid_to_other: optCount(raw.paid_to_other),
    volume_repaid_usd: optDecimal(raw.volume_repaid_usd),
    fees_paid_usd: optDecimal(raw.fees_paid_usd),
    active_loans: optCount(raw.active_loans),
    principal_out_usd: optDecimal(raw.principal_out_usd),
    // Principal plus fee of the outstanding draws, and the earliest time one of them can
    // be marked not repaid on time (2026-12-08; absent from older backends).
    amount_due_usd: optDecimal(raw.amount_due_usd),
    next_due_at: optTimestamp(raw.next_due_at),
    next_defaultable_at: optTimestamp(raw.next_defaultable_at),
    past_due: optBool(raw.past_due),
  });
}

/**
 * The treasury's per-period raise budget: `blocked` true = too little left this period for
 * this raise (the scheduled run waits for it too), false = enough, null = unknown (the
 * backend could not read the chain, an older backend without the field, or a malformed
 * value). `resetsAt` (unix seconds) only comes with true: when the budget is full again.
 */
function raiseBudget(progress: Raw): { blocked: boolean | null; resetsAt: number | null } {
  const blocked = optBool(progress.blocked_by_budget) ?? null;
  const resetsAt = blocked === true ? (optTimestamp(progress.budget_resets_at) ?? null) : null;
  return { blocked, resetsAt };
}

/** `verdict`: the backend's one-word summary of facts already in the record (2026-12-14). */
const VERDICTS = new Set([
  "not_repaid_on_time",
  "owner_not_repaid_on_time",
  "past_due",
  "no_record",
  "no_repayments_yet",
  "repaid_with_late",
  "repaid_on_time",
]);
const optVerdict = (v: unknown): string | undefined => (typeof v === "string" && VERDICTS.has(v) ? v : undefined);

function toRaiseProgress(raw: unknown) {
  if (!isRaw(raw)) return undefined;
  const budget = raiseBudget(raw);
  return {
    ...compact({
      next_line_usd: optDecimal(raw.next_line_usd),
      qualified_needed: optCount(raw.qualified_needed),
      days_needed: optCount(raw.days_needed),
      // Seconds still on record, rounded up by the backend: a wait under a day (a 1-hour
      // testnet seasoning) would otherwise only read as days_needed: 1. Absent when not sent.
      seconds_needed: optCount(raw.seconds_needed),
      blocked_by_late: optBool(raw.blocked_by_late),
    }),
    // Always present: null says "unknown", so a reader never takes a missing field for "not blocked".
    blocked_by_budget: budget.blocked,
    budget_resets_at: budget.resetsAt,
    // Whether the on-chain record meets the treasury's raise threshold; the number itself is
    // not served. null = unknown (chain unreadable, or an older backend without the field).
    record_threshold_met: optBool(raw.record_threshold_met) ?? null,
  };
}

/** The single "not repaid on time" fact: `default{at, amount, amount_usd, tx}`, shown permanently. */
function toDefaultFact(raw: unknown) {
  if (!isRaw(raw)) return undefined;
  const amount = toUnitString(raw.amount);
  return compact({
    at: optTimestamp(raw.at),
    amount,
    amount_u: formatU(amount),
    amount_usd: checkedUsd("default.amount_usd", amount, raw.amount_usd),
    tx: optHex(raw.tx),
  });
}

const BOND_STATUS_LABEL: Record<string, string> = { active: "held", released: "returned", slashed: "forfeited" };

/**
 * check's `bond`: the agent's latest deposit. `null` = it never posted one; undefined
 * (dropped) when missing, malformed or of a status this server does not know.
 */
function toBond(raw: unknown) {
  if (raw === null) return null;
  if (!isRaw(raw)) return undefined;
  const status = optStr(raw.status);
  // Own keys only: `in` would also accept "constructor", "__proto__" and the like.
  if (status === undefined || !Object.hasOwn(BOND_STATUS_LABEL, status)) return undefined;
  const amount = toUnitString(raw.amount);
  return compact({
    status,
    status_label: BOND_STATUS_LABEL[status],
    /** It goes back here, not necessarily to the current owner. */
    depositor: optAddress(raw.depositor),
    amount,
    amount_u: formatU(amount),
    amount_usd: checkedUsd("bond.amount_usd", amount, raw.amount_usd),
    bonded_at: optTimestamp(raw.bonded_at),
    deposit_tx: optHex(raw.deposit_tx),
    /** Held only: the earliest time it can come back. */
    releasable_after: optTimestamp(raw.releasable_after),
    closed_at: optTimestamp(raw.closed_at),
    close_tx: optHex(raw.close_tx),
  });
}

function toEvidence(raw: unknown) {
  if (!isRaw(raw)) return undefined;
  return compact({
    pool: optHex(raw.pool),
    treasury: optHex(raw.treasury),
    first_tx: optHex(raw.first_tx),
    last_tx: optHex(raw.last_tx),
  });
}

const OWNER_NOT_REPAID_NOTE =
  "This agent's owner address has a draw that was not repaid on time; none of its agents can borrow.";

/** Owner-facing status lines (spec §10.3 wording). */
function statusNotes(raw: Raw): string[] {
  const line = isRaw(raw.line) ? raw.line : {};
  const progress = isRaw(raw.raise_progress) ? raw.raise_progress : {};
  return [
    raw.defaulted === true ? "This agent has a draw that was not repaid on time; the mark is permanent and it can no longer borrow." : "",
    raw.owner_defaulted === true ? OWNER_NOT_REPAID_NOTE : "",
    raw.line === null ? "This agent has no credit line in effect right now." : "",
    line.frozen === true ? "This credit line is frozen: no new draws; what is already drawn is repaid as usual." : "",
    progress.blocked_by_late === true ? "A draw was repaid after its due time, so the line can no longer be raised." : "",
    raiseBudgetNote(progress),
    raiseThresholdNote(raw, progress),
    raiseAwaitingNote(raw, progress),
    bondNote(raw),
  ].filter((s) => s !== "");
}

/**
 * The network's raise budget is used up for this period, so no raise until it resets,
 * whatever the other raise_progress fields say. Skipped when a late repayment already
 * ends raises for good (that note says it all).
 */
function raiseBudgetNote(progress: Raw): string {
  if (progress.blocked_by_late === true) return "";
  const { blocked, resetsAt } = raiseBudget(progress);
  if (blocked !== true) return "";
  const until = resetsAt === null ? "" : ` until ${formatUtc(resetsAt)}`;
  return (
    `No raise this period: the network's shared raise budget is used up${until}. ` +
    "This is a network-wide limit, not something about this agent; repayments still count toward the raise."
  );
}

/**
 * Every raise condition the backend reports is met and the period's budget covers it:
 * the raise goes out at the keeper's next run (about every 30 minutes), not at once, so
 * an owner checking right after the last repayment is told it is waiting, not stuck.
 * Nothing when the budget is unknown or the line can't be raised now.
 */
function raiseAwaitingNote(raw: Raw, progress: Raw): string {
  if (!isRaw(raw.raise_progress) || !isRaw(raw.line)) return "";
  if (raw.line.frozen === true || raw.defaulted === true || raw.owner_defaulted === true) return "";
  if (progress.blocked_by_late === true || raiseBudget(progress).blocked !== false) return "";
  // A backend that reports record_threshold_met must say true; an older one without the field is trusted as before.
  if ("record_threshold_met" in progress && progress.record_threshold_met !== true) return "";
  const seconds = optCount(progress.seconds_needed);
  const timeMet = seconds !== undefined ? seconds === 0 : optCount(progress.days_needed) === 0;
  if (optCount(progress.qualified_needed) !== 0 || !timeMet) return "";
  return "Every raise condition is met: the backend's scheduled run, about every 30 minutes, sends the raise.";
}

/**
 * The on-chain record is still below the treasury's raise threshold (record_threshold_met false): the
 * other raise_progress fields can all look met while the scheduled run does not raise yet.
 */
function raiseThresholdNote(raw: Raw, progress: Raw): string {
  if (!isRaw(raw.raise_progress) || progress.blocked_by_late === true || progress.record_threshold_met !== false) return "";
  return (
    "The agent's on-chain repayment record is still below the raise threshold; the raise waits until it gets " +
    "there, and on-time repayments move it up."
  );
}

/** The deposit, when an owner would ask about it: still held after the line closed, or kept. */
function bondNote(raw: Raw): string {
  const bond = isRaw(raw.bond) ? raw.bond : undefined;
  if (bond === undefined) return "";
  if (bond.status === "slashed") return "The deposit was kept by the pool after a draw was not repaid on time.";
  if (bond.status !== "active" || raw.line !== null) return "";
  const amount = formatU(toUnitString(bond.amount));
  const at = optTimestamp(bond.releasable_after);
  const when = at === undefined ? "" : ` after ${formatUtc(at)}`;
  const what = amount === undefined ? "deposit" : `${amount} USDC deposit`;
  return `The ${what} is still held: it comes back on its own${when}, at the next scheduled run once no draw is open.`;
}

function identity(raw: Raw) {
  return compact({
    agent_id: optUintId(raw.agent_id) ?? "",
    agent_uid: optUid(raw.agent_uid),
    name: cleanName(raw.name) ?? null,
    /** The agent ID exists on the pool's ERC-8004 registry (has_record:false alone does not say so). */
    exists: optBool(raw.exists),
  });
}

const notRegistered = (agentId: string): string =>
  `Agent ID ${agentId} is not registered on the BSC ERC-8004 registry the pool uses; check the ID.`;

/** Notes for an entry without a record: not registered, or an owner mark from another agent. */
function noRecordNotes(raw: Raw, agentId: string): string[] {
  return [
    raw.exists === false ? notRegistered(agentId) : "",
    raw.owner_defaulted === true ? OWNER_NOT_REPAID_NOTE : "",
  ].filter((s) => s !== "");
}

/** `activeLoans`: the agent's active borrowings from `GET /credit/loans`, when fetched. */
export function toCreditRecord(raw: Raw, activeLoans?: readonly OpenLoan[]): Record<string, unknown> {
  if (raw.has_record !== true) {
    const id = identity(raw);
    const notes = noRecordNotes(raw, id.agent_id ?? "");
    return compact({
      ...id,
      has_record: false,
      owner_defaulted: optBool(raw.owner_defaulted),
      verdict: optVerdict(raw.verdict),
      status_notes: notes.length ? notes : undefined,
    });
  }

  const notes = statusNotes(raw);
  return compact({
    ...identity(raw),
    has_record: true,
    verdict: optVerdict(raw.verdict),
    line: toLine(raw.line),
    repayment: toRepayment(raw.repayment),
    active_loans_detail: activeLoans ? activeLoans.map(openLoanView) : undefined,
    raise_progress: toRaiseProgress(raw.raise_progress),
    bond: toBond(raw.bond),
    defaulted: optBool(raw.defaulted),
    default: toDefaultFact(raw.default),
    owner_defaulted: optBool(raw.owner_defaulted),
    enrolled_at: optTimestamp(raw.enrolled_at),
    evidence: toEvidence(raw.evidence),
    status_notes: notes.length ? notes : undefined,
  });
}

export interface CheckRecords {
  records: Raw[];
  /** `query` echoed for address / name lookups (normalized name or address). */
  query?: string;
  /** address / name lookups only: the address's own facts (toWallet), null when nobody holds the name. */
  wallet?: ReturnType<typeof toWallet>;
  /** Set when the answer did not have the documented shape. */
  malformed?: true;
  /** The backend's indexed data (line, bond, repayment, defaults, wallet) is as of this block and its time; only exists, releasable_after, the budget fields, record_threshold_met and pool budgets are live chain reads. */
  asOfBlock?: number;
  asOfTime?: number;
}

const asOf = (data: Raw): Pick<CheckRecords, "asOfBlock" | "asOfTime"> =>
  compact({ asOfBlock: optCount(data.as_of_block), asOfTime: optTimestamp(data.as_of_time) });

/**
 * `check` answers one record for agent_id (which must be the agent asked
 * for), `{ query, agents }` for address / name.
 */
export function recordsFrom(data: unknown, requestedAgentId: string | undefined): CheckRecords {
  if (requestedAgentId !== undefined) {
    if (!isRaw(data)) return { records: [], malformed: true };
    requireSame("check agent_id", optUintId(data.agent_id), requestedAgentId);
    return { records: [data], ...asOf(data) };
  }
  if (!isRaw(data) || !Array.isArray(data.agents)) return { records: [], malformed: true };
  const query = cleanName(data.query);
  const wallet = toWallet(data.wallet);
  return {
    records: data.agents.filter(isRaw).slice(0, MAX_RECORDS),
    ...asOf(data),
    ...(query !== undefined ? { query } : {}),
    ...(wallet !== undefined ? { wallet } : {}),
  };
}
