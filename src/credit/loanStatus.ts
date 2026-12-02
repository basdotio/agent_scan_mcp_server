/**
 * Active-borrowing status of an agent, read from `check` (credit spec §9.3).
 *
 * Spec fields used: repayment.active_loans / principal_out_usd / next_due_at / past_due.
 * Optional extension (assumed, not in spec yet): repayment.open_loans =
 *   [{ loan_id, amount (smallest units), due_at, defaultable_at }]
 * which lets reminders name each borrowing and its grace end date.
 */
import type { BackendClient } from "../backend/client.js";
import { Endpoints } from "../backend/endpoints.js";
import { type Raw, num, optStr } from "../mappers/coerce.js";
import { formatU, optDecimal } from "./amount.js";
import { optTimestamp } from "./format.js";
import { EMPTY_LOAN_STATUS, type LoanStatus, type OpenLoan } from "./reminders.js";

const MAX_OPEN_LOANS = 50;
const MAX_COUNT = 1_000;

export function loanStatusFromRecord(record: Raw): LoanStatus {
  const rep = isRaw(record.repayment) ? record.repayment : undefined;
  if (!rep) return EMPTY_LOAN_STATUS;

  const loans = toOpenLoans(rep.open_loans);
  return {
    count: Math.min(MAX_COUNT, Math.max(Math.trunc(num(rep.active_loans)), loans.length)),
    loans,
    principalOutU: optDecimal(rep.principal_out_usd), // $U amounts: _usd == U (assumption)
    nextDueAt: optTimestamp(rep.next_due_at),
    pastDue: rep.past_due === true,
  };
}

export function toOpenLoans(raw: unknown): OpenLoan[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, MAX_OPEN_LOANS).flatMap((item): OpenLoan[] => {
    if (!isRaw(item)) return [];
    const dueAt = optTimestamp(item.due_at);
    if (dueAt === undefined) return [];
    const loanId = optStr(item.loan_id);
    return [
      {
        loanId: loanId && /^\d{1,78}$/.test(loanId) ? loanId : undefined,
        amountU: formatU(item.amount),
        dueAt,
        defaultableAt: optTimestamp(item.defaultable_at),
      },
    ];
  });
}

/**
 * Look the agent up via `check`. Returns undefined when the lookup itself
 * failed (callers then say they could not confirm), EMPTY when the backend
 * answered but knows no active borrowing.
 */
export async function fetchLoanStatus(
  client: BackendClient,
  agentId: string,
): Promise<LoanStatus | undefined> {
  try {
    const res = await client.getOutcome(Endpoints.creditCheck, { agent_id: agentId });
    if (!res.ok) return EMPTY_LOAN_STATUS;
    const record = pickRecord(res.data, agentId);
    return record ? loanStatusFromRecord(record) : EMPTY_LOAN_STATUS;
  } catch (err) {
    console.error(`[credit] loan status lookup failed for agent ${agentId}:`, err);
    return undefined;
  }
}

/** `check` may answer with one record or an array (address / name lookups). */
export function recordsFrom(data: unknown): Raw[] {
  if (Array.isArray(data)) return data.filter(isRaw);
  if (isRaw(data) && Array.isArray(data.agents)) return data.agents.filter(isRaw);
  return isRaw(data) ? [data] : [];
}

/** Only the record for this exact agent; never guess from someone else's. */
function pickRecord(data: unknown, agentId: string): Raw | undefined {
  return recordsFrom(data).find((r) => optStr(r.agent_id) === agentId);
}

export function isRaw(v: unknown): v is Raw {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Shown when we could not confirm whether the agent has active borrowings. */
export const LOAN_STATUS_UNKNOWN = "暂时无法确认该 agent 是否有在借；如有，请用 credit_record 查看到期时间。";
