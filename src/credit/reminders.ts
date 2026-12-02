/**
 * Due / overdue reminders appended to every result about an agent with active
 * borrowings (credit spec §9.4). Wording follows spec §10.3: "未按期归还",
 * never the words it rules out.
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
  /** Principal in U. */
  amountU?: string;
  /** Principal plus the full fee, in U. */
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

const MARK_AFTER_GRACE = "之后任何人可将其标记为未按期归还，标记永久有效";

export const REPAY_HINT = "还款：调用 request_repay 并传入对应的 loan_id（一次还清，任何地址都可以代还）。";

export function buildReminders(status: LoanStatus, now: number): string[] {
  if (status.loans.length > 0) {
    const lines = status.loans.map((loan) => loanLine(loan, now));
    const undetailed = status.count - status.loans.length;
    const more = undetailed > 0 ? [`另有 ${undetailed} 笔在借，可用 credit_record 查看到期时间`] : [];
    const hint = status.loans.some((l) => l.loanId !== undefined) ? [REPAY_HINT] : [];
    return [...lines, ...more, ...hint];
  }
  return status.count > 0 ? [aggregateLine(status, now)] : [];
}

function loanLine(loan: OpenLoan, now: number): string {
  const amounts = [loan.amountU ? `借 ${loan.amountU} U` : "", loan.dueU ? `应还 ${loan.dueU} U` : ""]
    .filter((s) => s !== "")
    .join("，");
  const head = loan.loanId ? `loan_id ${loan.loanId}` : "有 1 笔在借";
  return `${head}${amounts ? `（${amounts}）` : ""}${loanState(loan, now)}`;
}

function loanState(loan: OpenLoan, now: number): string {
  if (now <= loan.dueAt) return `将于 ${formatUtc(loan.dueAt)} 到期${qualifyHint(loan, now)}`;
  if (loan.defaultableAt === undefined) {
    return `已逾期（原定 ${formatUtc(loan.dueAt)} 到期），宽限期结束后任何人可将其标记为未按期归还，标记永久有效`;
  }
  if (now <= loan.defaultableAt) {
    return `已逾期，宽限期到 ${formatUtc(loan.defaultableAt)}，${MARK_AFTER_GRACE}`;
  }
  return `已逾期且宽限期已于 ${formatUtc(loan.defaultableAt)} 结束，现在任何人都可将其标记为未按期归还，标记永久有效，请尽快还款`;
}

/** When repaying counts toward the qualified record (only if the backend said). */
function qualifyHint(loan: OpenLoan, now: number): string {
  if (loan.qualifiesAfter === undefined) return "";
  if (loan.qualifiesAfter === null || loan.qualifiesAfter > loan.dueAt) return `；${NEVER_QUALIFIES}`;
  return now < loan.qualifiesAfter
    ? `；${formatUtc(loan.qualifiesAfter)} 之后、到期前归还才计入合格还款`
    : "；现在到到期前归还都计入合格还款";
}

function aggregateLine(status: LoanStatus, now: number): string {
  const { count, principalOutU, nextDueAt } = status;
  const overdue = status.pastDue || (nextDueAt !== undefined && nextDueAt < now);
  if (overdue) {
    const was = nextDueAt !== undefined ? `（原定 ${formatUtc(nextDueAt)} 到期）` : "";
    return `有在借已逾期${was}，宽限期结束后任何人可将其标记为未按期归还，标记永久有效，请尽快还款`;
  }
  const amount = principalOutU ? `（${count > 1 ? "合计 " : ""}${principalOutU} U）` : "";
  if (nextDueAt === undefined) {
    return `有 ${count} 笔在借${amount}，到期时间可用 credit_record 查看`;
  }
  const which = count > 1 ? "最近一笔将于" : "将于";
  return `有 ${count} 笔在借${amount}，${which} ${formatUtc(nextDueAt)} 到期`;
}

/** The trailing text block: "提醒：\n- ...". */
export function reminderBlock(lines: readonly string[]): string {
  return `提醒：\n- ${lines.join("\n- ")}`;
}
