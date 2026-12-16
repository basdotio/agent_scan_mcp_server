/**
 * Due / overdue reminders appended to every result about an agent with active
 * borrowings (credit spec §9.4). Wording follows spec §10.3: "not repaid on
 * time", never the words it rules out.
 *
 * Two levels of detail:
 * - per borrowing (`loans`), from `GET /credit/loans?status=active`: loan id,
 *   amounts, due time and end of grace;
 * - aggregate (`count`, `principalOutU`, `nextDueAt`, `pastDue`) from
 *   `check`'s `repayment` block, used only when the list is unavailable.
 */
import { formatUtc } from "./format.js";
import { NEVER_QUALIFIES, type QualifyTime } from "./qualify.js";

export interface OpenLoan {
  loanId?: string;
  /** Principal in USDC. */
  amountU?: string;
  /** Principal plus the full fee, in USDC. */
  dueU?: string;
  /** Principal, fee and their sum in smallest units (cross-check and cap the repay quote). */
  principal?: string;
  fee?: string;
  due?: string;
  dueAt: number;
  /** dueAt + grace; after this anyone may mark it (spec F-4). */
  defaultableAt?: number;
  /** See qualify.ts: after this (and by dueAt) repaying counts; null = never counts. */
  qualifiesAfter?: QualifyTime;
}

export interface LoanStatus {
  count: number;
  loans: readonly OpenLoan[];
  principalOutU?: string;
  nextDueAt?: number;
  pastDue: boolean;
}

export const EMPTY_LOAN_STATUS: LoanStatus = { count: 0, loans: [], pastDue: false };

const MARK_AFTER_GRACE = "after that anyone may mark it not repaid on time, and the mark is permanent";

export const REPAY_HINT =
  "To repay: call request_repay with the loan_id (repaid in one go; any address may repay on the owner's behalf).";

export function buildReminders(status: LoanStatus, now: number): string[] {
  if (status.loans.length > 0) {
    const lines = status.loans.map((loan) => loanLine(loan, now));
    const undetailed = status.count - status.loans.length;
    const more =
      undetailed > 0 ? [`${undetailed} more outstanding borrowing(s); credit_record shows their due times`] : [];
    const hint = status.loans.some((l) => l.loanId !== undefined) ? [REPAY_HINT] : [];
    return [...lines, ...more, ...hint];
  }
  return status.count > 0 ? [aggregateLine(status, now)] : [];
}

function loanLine(loan: OpenLoan, now: number): string {
  const amounts = [loan.amountU ? `borrowed ${loan.amountU} USDC` : "", loan.dueU ? `due ${loan.dueU} USDC` : ""]
    .filter((s) => s !== "")
    .join(", ");
  const head = loan.loanId ? `loan_id ${loan.loanId}` : "1 outstanding borrowing";
  return `${head}${amounts ? ` (${amounts})` : ""} ${loanState(loan, now)}`;
}

function loanState(loan: OpenLoan, now: number): string {
  if (now <= loan.dueAt) return `is due at ${formatUtc(loan.dueAt)}${qualifyHint(loan, now)}`;
  if (loan.defaultableAt === undefined) {
    return (
      `is past due (it was due at ${formatUtc(loan.dueAt)}); once the grace period ends anyone may mark it not ` +
      "repaid on time, and the mark is permanent"
    );
  }
  if (now <= loan.defaultableAt) {
    return `is past due; the grace period runs until ${formatUtc(loan.defaultableAt)}, ${MARK_AFTER_GRACE}`;
  }
  return (
    `is past due and its grace period ended at ${formatUtc(loan.defaultableAt)}: anyone may now mark it not ` +
    "repaid on time, and the mark is permanent. Repay it now"
  );
}

/** When repaying counts toward the qualified record (only if the backend said). */
function qualifyHint(loan: OpenLoan, now: number): string {
  if (loan.qualifiesAfter === undefined) return "";
  if (loan.qualifiesAfter === null || loan.qualifiesAfter > loan.dueAt) return `; ${NEVER_QUALIFIES}`;
  return now < loan.qualifiesAfter
    ? `; repaying after ${formatUtc(loan.qualifiesAfter)} and by the due time counts as a qualifying repayment`
    : "; repaying any time from now until it is due counts as a qualifying repayment";
}

function aggregateLine(status: LoanStatus, now: number): string {
  const { count, principalOutU, nextDueAt } = status;
  const overdue = status.pastDue || (nextDueAt !== undefined && nextDueAt < now);
  if (overdue) {
    const was = nextDueAt !== undefined ? ` (it was due at ${formatUtc(nextDueAt)})` : "";
    return (
      `An outstanding borrowing is past due${was}; once the grace period ends anyone may mark it not repaid on ` +
      "time, and the mark is permanent. Repay it now"
    );
  }
  const amount = principalOutU ? ` (${count > 1 ? "total " : ""}${principalOutU} USDC)` : "";
  if (nextDueAt === undefined) {
    return `${count} outstanding borrowing(s)${amount}; credit_record shows the due time`;
  }
  const which = count > 1 ? "the next one is due at" : "due at";
  return `${count} outstanding borrowing(s)${amount}, ${which} ${formatUtc(nextDueAt)}`;
}

/** The trailing text block: "Reminders:\n- ...". */
export function reminderBlock(lines: readonly string[]): string {
  return `Reminders:\n- ${lines.join("\n- ")}`;
}
