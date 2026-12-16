/**
 * Active borrowings of an agent (credit spec §9.4 reminders).
 *
 * Source of truth for the per-borrowing detail is
 * `GET /credit/loans?agent_id=&status=active`. `check`'s `repayment` block
 * (active_loans, principal_out_usd, next_due_at, past_due) has no loan ids and
 * no grace end; it is only the fallback when the list cannot be fetched.
 */
import type { BackendClient } from "../backend/client.js";
import { Endpoints } from "../backend/endpoints.js";
import { type Raw, isRaw, num } from "../mappers/coerce.js";
import { LOANS_PAGE_SIZE, type ActiveLoans, toActiveLoans } from "../mappers/creditLoans.js";
import { optDecimal } from "./amount.js";
import { optTimestamp } from "./format.js";
import { EMPTY_LOAN_STATUS, type LoanStatus } from "./reminders.js";

const MAX_COUNT = 1_000;

/** Shown when we could not confirm whether the agent has active borrowings. */
export const LOAN_STATUS_UNKNOWN =
  "Could not confirm right now whether this agent has outstanding borrowings; if it does, credit_record shows their due times and loan_id.";

/** Shown when only the aggregate from `check` is known (no loan ids, no grace end). */
export const LOAN_DETAIL_UNKNOWN =
  "Could not get the loan_id and grace-period end of each outstanding borrowing right now; check credit_record again later.";

/**
 * The agent's active borrowings. Undefined when the lookup failed or the
 * answer was not a loans page (callers then say they could not confirm).
 */
export async function fetchActiveLoans(client: BackendClient, agentId: string): Promise<ActiveLoans | undefined> {
  try {
    const res = await client.getOutcome(Endpoints.creditLoans, {
      agent_id: agentId,
      status: "active",
      page: 1,
      page_size: LOANS_PAGE_SIZE,
    });
    if (!res.ok) {
      console.error(`[credit] active loans lookup for agent ${agentId} rejected: ${res.reason}`);
      return undefined;
    }
    const loans = toActiveLoans(res.data);
    if (!loans) console.error(`[credit] active loans lookup for agent ${agentId}: not a loans page`);
    return loans;
  } catch (err) {
    console.error(`[credit] active loans lookup failed for agent ${agentId}:`, err);
    return undefined;
  }
}

export function statusFromLoans(loans: ActiveLoans): LoanStatus {
  return { count: loans.total, loans: loans.loans, pastDue: false };
}

/** Aggregate from a `check` record's `repayment` block. */
export function aggregateFromRecord(record: Raw): LoanStatus {
  const rep = isRaw(record.repayment) ? record.repayment : undefined;
  if (record.has_record !== true || !rep) return EMPTY_LOAN_STATUS;
  return {
    count: Math.min(MAX_COUNT, Math.max(0, Math.trunc(num(rep.active_loans)))),
    loans: [],
    principalOutU: optDecimal(rep.principal_out_usd), // USDC: 1 USDC counted as 1 USD, so _usd is the USDC amount
    nextDueAt: optTimestamp(rep.next_due_at),
    pastDue: rep.past_due === true,
  };
}

export interface RecordLoans {
  status: LoanStatus;
  /** The per-borrowing list, when it was fetched. */
  loans?: ActiveLoans;
}

/**
 * For one `check` record: fetch the active list only when `check` says there
 * is something active; fall back to the aggregate if the list is unavailable.
 */
export async function recordLoans(client: BackendClient, record: Raw, agentId: string | undefined): Promise<RecordLoans> {
  const aggregate = aggregateFromRecord(record);
  if (aggregate.count === 0 || agentId === undefined) return { status: aggregate };
  const loans = await fetchActiveLoans(client, agentId);
  if (!loans) return { status: aggregate };
  const status = statusFromLoans(loans);
  return { status: { ...status, count: Math.max(status.count, aggregate.count) }, loans };
}
