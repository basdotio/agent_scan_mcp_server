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
 * configured $U and is approve(pool, due) with the configured pool as spender;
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
  `${why}，无法独立核对应还金额（本金加费用），为安全起见没有返回还款交易。请稍后重试；如果持续出现请联系我们。`;

/** The service's own ceiling on what a repay may approve (CreditSettings). */
export interface RepayCaps {
  /** Largest principal, smallest units. */
  maxPrincipal: string;
  /** Largest fee in basis points of the principal. */
  maxFeeBps: number;
}

const BPS = 10_000n;

function requireWithinCaps(loanId: string, principal: string, fee: string, caps: RepayCaps): void {
  const p = BigInt(principal);
  const overPrincipal = p > BigInt(caps.maxPrincipal);
  const overFee = BigInt(fee) * BPS > p * BigInt(caps.maxFeeBps);
  if (!overPrincipal && !overFee) return;
  throw new CreditUpstreamError(
    `这笔借款的本金或费用超出本服务允许的上限（单笔本金至多 ${formatU(caps.maxPrincipal)} U，` +
      `费用至多本金的 ${caps.maxFeeBps / 100}%），为安全起见没有返回还款交易。请联系我们核实。`,
    `repay ${loanId}: principal ${principal} fee ${fee} over caps ${caps.maxPrincipal} / ${caps.maxFeeBps} bps`,
  );
}

/** principal + fee of this loan in the agent's active list, within the caps; refuses otherwise. */
function listedDue(loans: ActiveLoans | undefined, loanId: string, agentId: string, caps: RepayCaps): string {
  if (loans === undefined) {
    throw new CreditUpstreamError(unverified("暂时取不到该 agent 的在借列表"), `repay ${loanId}: loans list unavailable`);
  }
  const loan = loans.loans.find((l) => l.loanId === loanId);
  if (loan === undefined) {
    throw new CreditUpstreamError(
      unverified(`在 agent ${agentId} 的在借列表里找不到 loan_id ${loanId}（刚借出的可能还没同步）`),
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
  caps: RepayCaps;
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
      `应还 ${dueU} U（本金加全部费用），一次还清，不支持部分还款。`,
      ...timingLine({ ...state, dueAt, defaultableAt, qualifiesAfter }, now),
      "依次发出 transactions 里的两笔交易：先授权（approve，让资金池取走应还金额），再还款（repay）。任何地址都可以代还。",
      `建议 gas：授权 ${transactions[0].gas}，还款 ${transactions[1].gas}。`,
      ...(releases === undefined && transactions[1].gas < MIN_RELEASE_REPAY_GAS ? [RELEASE_GAS_UNKNOWN] : []),
      bawTxHint(transactions[0].chain_id),
      HOSTED_NOTICE,
    ],
  };
}

const RELEASE_GAS_UNKNOWN =
  "暂时无法确认这条额度是否已冻结、该 agent 是否已被标记未按期归还；如果是，还款交易的 gas 上限至少要 " +
  `${MIN_RELEASE_REPAY_GAS.toLocaleString("en-US")}，否则会失败。可以先用 credit_record 查看，或重新调用 request_repay。`;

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
    return ["这笔已过宽限期，现在任何人都可将其标记为未按期归还，标记永久有效。请立即还款。"];
  }
  if (t.in_grace || t.past_due) {
    const until = t.defaultableAt !== undefined ? `宽限期到 ${formatUtc(t.defaultableAt)}，` : "";
    return [
      `这笔已逾期，${until}宽限期结束后任何人可将其标记为未按期归还，标记永久有效。请尽快还款；` +
        "到期后才归还会降额，并永久不能再提额。",
    ];
  }
  if (t.qualifiesAfter === undefined) return [];
  if (t.qualifiesAfter === null) return [`${NEVER_QUALIFIES}；请在到期前归还。`];
  return now < t.qualifiesAfter
    ? [
        `现在归还算按时，但不计入合格还款（提额条件之一）；${formatUtc(t.qualifiesAfter)} 之后、到期前归还才计入。` +
          "不需要提额的话现在还也可以。",
      ]
    : ["现在归还算按时，并计入合格还款（提额条件之一）。"];
}
