/**
 * Map `GET /credit/tx/repay` (creditLineLoans.go `RepayQuote`):
 *   { loan_id, agent_id, due, due_usd, due_at, defaultable_at, qualifies_after,
 *     past_due, in_grace, markable, sender, transactions: [approve, repay] }
 * `qualifies_after` (repaying after it, and by the due time, counts toward the
 * qualified record) comes from the backend; it is never derived here, since
 * the holding period differs per network.
 *
 * Cross-checks (fail closed): the echoed loan_id equals the request; exactly
 * two transactions on the configured chain; the first is sent to the
 * configured USDC and is approve(pool, due) with the configured pool as spender;
 * the second is sent to the configured pool and is pool.repay(loanId, agentId,
 * due) for this loan and the echoed agent.
 *
 * The amount due has independent bounds (M6): it must equal principal + fee
 * of this loan in the agent's active list (`GET /credit/loans`, indexed from
 * chain events), so approve amount == due == maxDue == listed principal + fee;
 * and that principal and fee must be within this service's own caps
 * (AGENT_SCAN_CREDIT_MAX_PRINCIPAL, AGENT_SCAN_CREDIT_MAX_FEE_BPS), so a quote
 * and a list that agree on an absurd amount are still refused. Without the
 * list entry no transaction is returned.
 *
 * Gas: when the line is frozen or the agent is marked (`releases`), the repay
 * notifies the treasury hook and its gas limit must be at least
 * MIN_RELEASE_REPAY_GAS; when that state is unknown the owner is told so.
 */
import { formatU, toUnitString } from "../credit/amount.js";
import type { ActiveLoans } from "./creditLoans.js";
import { optUintId } from "../credit/assessment.js";
import { decodeApprove, decodeRepay } from "../credit/calldata.js";
import { type CreditCaps, feeCapText, overFeeCap, overPrincipalCap, principalCapText } from "../credit/caps.js";
import { requireDecoded, requirePresent, requireSame } from "../credit/crossCheck.js";
import { type CreditDeployment, requireContract } from "../credit/deployment.js";
import { CreditUpstreamError } from "../credit/errors.js";
import { formatUtc, optTimestamp } from "../credit/format.js";
import { NEVER_QUALIFIES, type QualifyTime, qualifyTime } from "../credit/qualify.js";
import { MIN_RELEASE_REPAY_GAS, requireGasAtLeast, toPendingTxList, type PendingTx } from "../credit/pendingTx.js";
import { bawTxHint, HOSTED_NOTICE } from "../credit/wording.js";
import type { Raw } from "./coerce.js";

function checkRepayTxs(
  [approveTx, repayTx]: PendingTx[],
  loanId: string,
  agentId: string,
  due: string,
  dep: CreditDeployment,
): void {
  const approve = requireDecoded("repay approve", decodeApprove(approveTx.data));
  const repay = requireDecoded("repay", decodeRepay(repayTx.data));
  requireContract("repay approve spender", approve.spender, dep.pool);
  requireSame("approve amount", approve.amount, due);
  requireSame("repay loanId", repay.loanId, loanId);
  requireSame("repay agentId", repay.agentId, agentId);
  requireSame("repay maxDue", repay.maxDue, due);
}

const optBool = (v: unknown): boolean | undefined => (typeof v === "boolean" ? v : undefined);

/** The agent the quote is for: whose loans list the amount due is checked against. */
export function repayAgentId(data: Raw): string {
  return requirePresent("agent_id", optUintId(data.agent_id));
}

const unverified = (why: string): string =>
  `${why}, so the amount due (principal plus fee) cannot be checked independently; for safety no repay transaction was returned. Try again later; if it keeps happening, contact us.`;

function requireWithinCaps(loanId: string, principal: string, fee: string, caps: CreditCaps): void {
  const p = BigInt(principal);
  if (!overPrincipalCap(p, caps) && !overFeeCap(p, BigInt(fee), caps)) return;
  throw new CreditUpstreamError(
    `The principal or fee of this borrowing is above what this service allows (at most ${principalCapText(caps)} ` +
      `principal per draw, and a fee of at most ${feeCapText(caps)} of the principal), so for safety no repay ` +
      "transaction was returned. Contact us to look into it.",
    `repay ${loanId}: principal ${principal} fee ${fee} over caps ${caps.maxPrincipal} / ${caps.maxFeeBps} bps`,
  );
}

/** principal + fee of this loan in the agent's active list, within the caps; refuses otherwise. */
function listedDue(loans: ActiveLoans | undefined, loanId: string, agentId: string, caps: CreditCaps): string {
  if (loans === undefined) {
    throw new CreditUpstreamError(unverified("The agent's list of outstanding borrowings is unavailable right now"), `repay ${loanId}: loans list unavailable`);
  }
  const loan = loans.loans.find((l) => l.loanId === loanId);
  if (loan === undefined) {
    throw new CreditUpstreamError(
      unverified(`loan_id ${loanId} is not in agent ${agentId}'s list of outstanding borrowings (a draw just made may not be indexed yet)`),
      `repay ${loanId}: not in agent ${agentId}'s active list`,
    );
  }
  const principal = requirePresent("listed principal", loan.principal);
  const fee = requirePresent("listed fee", loan.fee);
  requireWithinCaps(loanId, principal, fee, caps);
  return requirePresent("listed principal + fee", loan.due);
}

/** What toRepayQuote checks the quote against besides the request. */
export interface RepayContext {
  now: number;
  dep: CreditDeployment;
  /** The agent's active list; undefined when it could not be fetched. */
  loans: ActiveLoans | undefined;
  /** Repaying ends a frozen line / settles a marked agent; undefined = unknown. */
  releases: boolean | undefined;
  caps: CreditCaps;
}

export function toRepayQuote(data: Raw, loanId: string, ctx: RepayContext) {
  const { now, dep, loans, releases, caps } = ctx;
  requireSame("loan_id", optUintId(data.loan_id), loanId);
  const agentId = repayAgentId(data);
  const due = requirePresent("due", toUnitString(data.due));
  requireSame("due vs listed principal + fee", due, listedDue(loans, loanId, agentId, caps));
  const transactions = toPendingTxList(data.transactions, dep.chainId, [
    { what: "repay approve", to: dep.asset },
    { what: "repay", to: dep.pool },
  ]);
  checkRepayTxs(transactions, loanId, agentId, due, dep);
  if (releases === true) requireGasAtLeast("repay (frozen line / marked agent)", transactions[1], MIN_RELEASE_REPAY_GAS);

  const dueAt = optTimestamp(data.due_at);
  const defaultableAt = optTimestamp(data.defaultable_at);
  const qualifiesAfter = qualifyTime(data.qualifies_after, dueAt);
  const state = {
    past_due: optBool(data.past_due),
    in_grace: optBool(data.in_grace),
    markable: optBool(data.markable),
  };
  const dueU = formatU(due) ?? due;

  return {
    ok: true as const,
    loan_id: loanId,
    agent_id: agentId,
    due,
    due_u: dueU,
    ...(dueAt !== undefined ? { due_at: dueAt } : {}),
    ...(defaultableAt !== undefined ? { defaultable_at: defaultableAt } : {}),
    ...(qualifiesAfter !== undefined ? { qualifies_after: qualifiesAfter } : {}),
    ...Object.fromEntries(Object.entries(state).filter(([, v]) => v !== undefined)),
    transactions,
    instructions: [
      `${dueU} USDC is due (principal plus the full fee), repaid in one go; partial repayment is not supported.`,
      ...timingLine({ ...state, dueAt, defaultableAt, qualifiesAfter }, now),
      "Send the two transactions in transactions in order: first approve (lets the pool take the amount due), then repay. Any address may repay.",
      `Suggested gas: approve ${transactions[0].gas}, repay ${transactions[1].gas}.`,
      ...(releases === undefined && transactions[1].gas < MIN_RELEASE_REPAY_GAS ? [RELEASE_GAS_UNKNOWN] : []),
      bawTxHint(transactions[0].chain_id),
      HOSTED_NOTICE,
    ],
  };
}

const RELEASE_GAS_UNKNOWN =
  "Could not confirm right now whether this credit line is frozen or the agent was marked not repaid on time; if " +
  `so, the repay transaction needs a gas limit of at least ${MIN_RELEASE_REPAY_GAS.toLocaleString("en-US")} or it ` +
  "fails. Check with credit_record first, or call request_repay again.";

interface RepayTiming {
  past_due?: boolean;
  in_grace?: boolean;
  markable?: boolean;
  dueAt?: number;
  defaultableAt?: number;
  qualifiesAfter: QualifyTime;
}

/** Whether repaying now is late, and whether it counts toward the qualified record. */
function timingLine(t: RepayTiming, now: number): string[] {
  if (t.markable) {
    return ["The grace period of this borrowing is over: anyone may now mark it not repaid on time, and the mark is permanent. Repay it now."];
  }
  if (t.in_grace || t.past_due) {
    const until = t.defaultableAt !== undefined ? ` The grace period runs until ${formatUtc(t.defaultableAt)};` : "";
    return [
      `This borrowing is past due.${until} once the grace period ends, anyone may mark it not repaid on time, and ` +
        "the mark is permanent. Repay it soon; repaying after the due time lowers the line and ends future raises for good.",
    ];
  }
  if (t.qualifiesAfter === undefined) return [];
  if (t.qualifiesAfter === null) return [`Note: ${NEVER_QUALIFIES}; repay before it is due.`];
  return now < t.qualifiesAfter
    ? [
        "Repaying now is on time but does not count as a qualifying repayment (one of the conditions for a " +
          `higher line); repaying after ${formatUtc(t.qualifiesAfter)} and by the due time does. If a higher line ` +
          "is not needed, repaying now is fine.",
      ]
    : ["Repaying now is on time and counts as a qualifying repayment (one of the conditions for a higher line)."];
}
