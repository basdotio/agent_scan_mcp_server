/** Reminders for one agent, from its active borrowings (credit spec §9.4). */
import type { BackendClient } from "../backend/client.js";
import type { ActiveLoans } from "../mappers/creditLoans.js";
import { nowSeconds } from "./format.js";
import { LOAN_STATUS_UNKNOWN, fetchActiveLoans, statusFromLoans } from "./loans.js";
import { buildReminders, EMPTY_LOAN_STATUS } from "./reminders.js";

/** Reminders from an already fetched list; undefined = the lookup failed (says it could not confirm). */
export function remindersFromLoans(loans: ActiveLoans | undefined): string[] {
  const status = loans ? statusFromLoans(loans) : EMPTY_LOAN_STATUS;
  const lines = buildReminders(status, nowSeconds());
  return loans === undefined ? [...lines, LOAN_STATUS_UNKNOWN] : lines;
}

export async function agentReminders(client: BackendClient, agentId: string | undefined): Promise<string[]> {
  return remindersFromLoans(agentId ? await fetchActiveLoans(client, agentId) : undefined);
}
