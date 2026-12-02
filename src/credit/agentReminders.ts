/** Reminders for one agent, from its active borrowings (credit spec §9.4). */
import type { BackendClient } from "../backend/client.js";
import { nowSeconds } from "./format.js";
import { LOAN_STATUS_UNKNOWN, fetchActiveLoans, statusFromLoans } from "./loans.js";
import { buildReminders, EMPTY_LOAN_STATUS, type LoanStatus, type OpenLoan } from "./reminders.js";

/**
 * Add a borrowing we know in detail (e.g. the one being repaid) when the list
 * does not have it yet (the list is indexed from chain events and can lag).
 */
export function withKnownLoan(status: LoanStatus, loan: OpenLoan | undefined): LoanStatus {
  if (!loan || status.loans.some((l) => l.loanId === loan.loanId)) return status;
  return { ...status, loans: [...status.loans, loan], count: Math.max(status.count, status.loans.length + 1) };
}

export async function agentReminders(
  client: BackendClient,
  agentId: string | undefined,
  knownLoan?: OpenLoan,
): Promise<string[]> {
  const loans = agentId ? await fetchActiveLoans(client, agentId) : undefined;
  const status = loans ? statusFromLoans(loans) : EMPTY_LOAN_STATUS;
  const lines = buildReminders(withKnownLoan(status, knownLoan), nowSeconds());
  return loans === undefined ? [...lines, LOAN_STATUS_UNKNOWN] : lines;
}
