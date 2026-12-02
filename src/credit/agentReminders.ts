/** Reminders for one agent, looked up via `check` (credit spec §9.4). */
import type { BackendClient } from "../backend/client.js";
import { nowSeconds } from "./format.js";
import { fetchLoanStatus, LOAN_STATUS_UNKNOWN } from "./loanStatus.js";
import { buildReminders, EMPTY_LOAN_STATUS, type LoanStatus, type OpenLoan } from "./reminders.js";

/**
 * Add a borrowing we know in detail (e.g. the one being repaid) when `check`
 * only gave the aggregate. If `check` already lists borrowings, it wins.
 */
export function withKnownLoan(status: LoanStatus, loan: OpenLoan | undefined): LoanStatus {
  if (!loan || status.loans.length > 0) return status;
  return { ...status, loans: [loan], count: Math.max(status.count, 1) };
}

export async function agentReminders(
  client: BackendClient,
  agentId: string | undefined,
  knownLoan?: OpenLoan,
): Promise<string[]> {
  const status = agentId ? await fetchLoanStatus(client, agentId) : EMPTY_LOAN_STATUS;
  const lines = buildReminders(withKnownLoan(status ?? EMPTY_LOAN_STATUS, knownLoan), nowSeconds());
  return status === undefined ? [...lines, LOAN_STATUS_UNKNOWN] : lines;
}
