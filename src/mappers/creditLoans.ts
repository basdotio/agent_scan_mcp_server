/**
 * Map `GET /credit/loans?agent_id=&status=active` (creditLineLoans.go
 * `LoansPage`):
 *   { total, items: [{ loan_id, principal, principal_usd, fee, fee_usd, issued_at,
 *     due_at, defaultable_at, qualifies_after, status, closed_at, timeliness,
 *     qualified, payer_relation, to_relation, borrow_tx, close_tx }] }
 * Used for the due / overdue reminders and to give the owner the `loan_id`
 * that request_repay needs. Only active items are kept, so the closed-loan
 * fields (closed_at, timeliness, qualified, payer/to relation, close_tx) are
 * not read.
 */
import { formatU, sumUnits, toUnitString } from "../credit/amount.js";
import { optUintId } from "../credit/assessment.js";
import { optTimestamp } from "../credit/format.js";
import { qualifyTime } from "../credit/qualify.js";
import type { OpenLoan } from "../credit/reminders.js";
import { type Raw, isRaw, num } from "./coerce.js";

/** The backend caps page_size at 100; more active borrowings than that is not realistic. */
export const LOANS_PAGE_SIZE = 100;
const MAX_COUNT = 1_000;

export interface ActiveLoans {
  total: number;
  loans: OpenLoan[];
}

/** Undefined when the answer is not a loans page at all (caller then says it could not confirm). */
export function toActiveLoans(data: unknown): ActiveLoans | undefined {
  if (!isRaw(data) || !Array.isArray(data.items)) return undefined;
  const loans = data.items
    .filter(isRaw)
    .filter((item) => item.status === "active")
    .slice(0, LOANS_PAGE_SIZE)
    .flatMap(toOpenLoan);
  const total = typeof data.total === "number" ? Math.max(0, Math.trunc(num(data.total))) : loans.length;
  return { total: Math.min(MAX_COUNT, Math.max(total, loans.length)), loans };
}

function toOpenLoan(item: Raw): OpenLoan[] {
  const loanId = optUintId(item.loan_id);
  const dueAt = optTimestamp(item.due_at);
  if (loanId === undefined || dueAt === undefined) return [];
  const principal = toUnitString(item.principal);
  const fee = toUnitString(item.fee);
  const due = sumUnits(item.principal, item.fee);
  const defaultableAt = optTimestamp(item.defaultable_at);
  const qualifiesAfter = qualifyTime(item.qualifies_after, dueAt);
  return [
    {
      loanId,
      ...(principal ? { principal, amountU: formatU(principal) } : {}),
      ...(fee ? { fee } : {}),
      ...(due ? { due, dueU: formatU(due) } : {}),
      dueAt,
      ...(defaultableAt !== undefined ? { defaultableAt } : {}),
      ...(qualifiesAfter !== undefined ? { qualifiesAfter } : {}),
    },
  ];
}

/** Output view of one active borrowing (credit_record `active_loans_detail`). */
export function openLoanView(loan: OpenLoan): Record<string, unknown> {
  return {
    loan_id: loan.loanId,
    ...(loan.amountU ? { principal_u: loan.amountU } : {}),
    ...(loan.dueU ? { due_u: loan.dueU } : {}),
    due_at: loan.dueAt,
    ...(loan.defaultableAt !== undefined ? { defaultable_at: loan.defaultableAt } : {}),
    ...(loan.qualifiesAfter !== undefined ? { qualifies_after: loan.qualifiesAfter } : {}),
  };
}
