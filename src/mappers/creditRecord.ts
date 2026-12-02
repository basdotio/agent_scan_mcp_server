/**
 * Map `GET /agent/api/credit/check` (credit spec §9.3) → credit_record output.
 *
 * Explicit whitelist, so nothing the spec keeps off public surfaces leaks
 * (§10.2): no on-chain score number (`score_onchain` is dropped), no host
 * grouping, thresholds or quotas. No record → identity fields only.
 */
import { optDecimal, formatU, toUnitString } from "../credit/amount.js";
import { optTimestamp } from "../credit/format.js";
import { isRaw, toOpenLoans } from "../credit/loanStatus.js";
import { basisLabel } from "../credit/wording.js";
import { type Raw, num, optStr, str } from "./coerce.js";

const HEX = /^0x[0-9a-fA-F]{1,64}$/;
const MAX_NAME = 200;
const optHex = (v: unknown): string | undefined => {
  const s = optStr(v);
  return s !== undefined && HEX.test(s) ? s : undefined;
};
const optBool = (v: unknown): boolean | undefined => (typeof v === "boolean" ? v : undefined);
const optCount = (v: unknown): number | undefined =>
  v === undefined || v === null ? undefined : Math.max(0, Math.trunc(num(v)));

/** Drop undefined values so the JSON only shows what the backend actually said. */
function compact<T extends Record<string, unknown>>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
}

function toLine(raw: unknown) {
  if (!isRaw(raw)) return undefined;
  const basis = optStr(raw.basis);
  return compact({
    amount: toUnitString(raw.amount),
    amount_u: formatU(raw.amount),
    available_usd: optDecimal(raw.available_usd),
    backer: optStr(raw.backer),
    bonded: optBool(raw.bonded),
    basis,
    basis_label: basisLabel(basis),
    opened_at: optTimestamp(raw.opened_at),
    frozen: optBool(raw.frozen),
  });
}

function toRepayment(raw: unknown) {
  if (!isRaw(raw)) return undefined;
  const openLoans = toOpenLoans(raw.open_loans);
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
    next_due_at: optTimestamp(raw.next_due_at),
    past_due: optBool(raw.past_due),
    open_loans: openLoans.length
      ? openLoans.map((l) => compact({ loan_id: l.loanId, amount_u: l.amountU, due_at: l.dueAt, defaultable_at: l.defaultableAt }))
      : undefined,
  });
}

function toRaiseProgress(raw: unknown) {
  if (!isRaw(raw)) return undefined;
  return compact({
    next_line_usd: optDecimal(raw.next_line_usd),
    qualified_needed: optCount(raw.qualified_needed),
    days_needed: optCount(raw.days_needed),
    blocked_by_late: optBool(raw.blocked_by_late),
  });
}

/** Assumed shape (spec only says "date, amount, tx link"): [{ loan_id, amount_usd, at, tx }]. */
function toDefaults(raw: unknown) {
  if (!Array.isArray(raw)) return undefined;
  const list = raw.filter(isRaw).slice(0, 50).map((d) =>
    compact({ loan_id: optStr(d.loan_id), amount_usd: optDecimal(d.amount_usd), at: optTimestamp(d.at), tx: optHex(d.tx) }),
  );
  return list.length ? list : undefined;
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

/** Owner-facing status lines (spec §10.3 wording). */
function statusNotes(raw: Raw): string[] {
  const line = isRaw(raw.line) ? raw.line : {};
  const progress = isRaw(raw.raise_progress) ? raw.raise_progress : {};
  return [
    raw.defaulted === true ? "该 agent 有未按期归还的记录，永久有效，不能再借款。" : "",
    raw.owner_defaulted === true ? "该 agent 的 owner 地址有未按期归还的记录，名下 agent 都不能再借款。" : "",
    line.frozen === true ? "该额度已被冻结，不能新借款；已借的部分照常还款。" : "",
    progress.blocked_by_late === true ? "曾有到期后才归还的记录，不能再提额。" : "",
  ].filter((s) => s !== "");
}

export function toCreditRecord(raw: Raw): Record<string, unknown> {
  const identity = { agent_id: str(raw.agent_id).slice(0, 78), name: str(raw.name).slice(0, MAX_NAME) };
  if (raw.has_record !== true) return { ...identity, has_record: false };

  const notes = statusNotes(raw);
  return compact({
    ...identity,
    has_record: true,
    line: toLine(raw.line),
    repayment: toRepayment(raw.repayment),
    raise_progress: toRaiseProgress(raw.raise_progress),
    defaulted: optBool(raw.defaulted),
    owner_defaulted: optBool(raw.owner_defaulted),
    defaults: toDefaults(raw.defaults),
    enrolled_at: optTimestamp(raw.enrolled_at),
    evidence: toEvidence(raw.evidence),
    status_notes: notes.length ? notes : undefined,
  });
}
