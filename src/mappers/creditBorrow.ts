/**
 * Map `GET /credit/tx/borrow` (creditLineBorrow.go `BorrowQuote`):
 *   { agent_id, principal, principal_usd, fee, fee_usd, due, due_usd, term_days,
 *     term_seconds, due_at, defaultable_at, counts_toward_qualified,
 *     qualifies_after, recommended_min_term_days, meets_recommendation, advice,
 *     sender, transaction }
 *
 * Cross-checks (fail closed): the echoed agent_id, principal and term_days
 * equal the request; `due = principal + fee`; the transaction is on the
 * configured chain and sent to the configured pool; and the pool.borrow
 * calldata carries the same agentId, amount, term (days × 86400), the
 * requested `to` (the quote does not echo it) and `maxFee == fee`; the gas
 * limit is at least MIN_BORROW_GAS.
 *
 * maxFee has an independent bound (M6): at most AGENT_SCAN_CREDIT_MAX_FEE_BPS
 * of the amount, the same cap request_repay later applies to this loan's fee,
 * so a quote whose fee, due and calldata agree on an absurd fee is still
 * refused. (The amount itself is capped by AGENT_SCAN_CREDIT_MAX_PRINCIPAL in
 * the tool, before the backend is called.)
 * `advice` (backend English text) is replaced by our own wording built from
 * the structured fields.
 */
import { formatU, sumUnits, toUnitString } from "../credit/amount.js";
import { optUintId } from "../credit/assessment.js";
import { decodeBorrow } from "../credit/calldata.js";
import { type CreditCaps, feeCapText, overFeeCap } from "../credit/caps.js";
import { requireDecoded, requirePresent, requireSame, requireSameAddress } from "../credit/crossCheck.js";
import { CreditUpstreamError } from "../credit/errors.js";
import { formatUtc, optTimestamp } from "../credit/format.js";
import { qualifyTime } from "../credit/qualify.js";
import type { CreditDeployment } from "../credit/deployment.js";
import { MIN_BORROW_GAS, requireGasAtLeast, toPendingTx, type PendingTx } from "../credit/pendingTx.js";
import { AGENTIC_WALLET_LIMITS, bawTxHint, HOSTED_NOTICE } from "../credit/wording.js";
import { type Raw, optNum } from "./coerce.js";

const DAY_SECONDS = 86_400;

export interface BorrowRequest {
  agentId: string;
  amount: string; // smallest units
  termDays: number;
  to: string;
}

interface BorrowQuoteOut {
  principal: string;
  principal_u?: string;
  fee: string;
  fee_u?: string;
  due: string;
  due_u?: string;
  term_days: number;
  due_at?: number;
  defaultable_at?: number;
  counts_toward_qualified?: boolean;
  qualifies_after?: number;
  recommended_min_term_days?: number;
  meets_recommendation?: boolean;
  to: string;
}

function requireMaxFeeWithinCap(amount: string, maxFee: string, caps: CreditCaps): void {
  if (!overFeeCap(BigInt(amount), BigInt(maxFee), caps)) return;
  throw new CreditUpstreamError(
    `The fee cap in the borrow transaction (maxFee) is ${formatU(maxFee)} USDC, more than ${feeCapText(caps)} of ` +
      `the ${formatU(amount)} USDC drawn (this service's own fee cap, independent of the backend), so for safety no ` +
      "borrow transaction was returned. Contact us to look into it.",
    `borrow: maxFee ${maxFee} over ${caps.maxFeeBps} bps of amount ${amount}`,
  );
}

function checkBorrowTx(tx: PendingTx, req: BorrowRequest, fee: string, caps: CreditCaps): void {
  const call = requireDecoded("borrow", decodeBorrow(tx.data));
  requireSame("borrow agentId", call.agentId, req.agentId);
  requireSame("borrow amount", call.amount, req.amount);
  requireSame("borrow term", call.term, String(req.termDays * DAY_SECONDS));
  requireSameAddress("borrow to", call.to, req.to);
  requireSame("borrow maxFee", call.maxFee, fee);
  requireMaxFeeWithinCap(call.amount, call.maxFee, caps);
}

const optBool = (v: unknown): boolean | undefined => (typeof v === "boolean" ? v : undefined);

const optDays = (v: unknown): number | undefined => {
  const n = optNum(v);
  return n !== undefined && Number.isInteger(n) && n > 0 && n <= 3650 ? n : undefined;
};

export function toBorrowQuote(data: Raw, req: BorrowRequest, dep: CreditDeployment, caps: CreditCaps) {
  requireSame("agent_id", optUintId(data.agent_id), req.agentId);
  requireSame("principal", toUnitString(data.principal), req.amount);
  requireSame("term_days", optDays(data.term_days)?.toString(), String(req.termDays));
  const fee = requirePresent("fee", toUnitString(data.fee));
  const due = requirePresent("due", sumUnits(req.amount, fee));
  requireSame("due", toUnitString(data.due), due);
  const termSeconds = optNum(data.term_seconds);
  if (termSeconds !== undefined) requireSame("term_seconds", String(termSeconds), String(req.termDays * DAY_SECONDS));

  const transaction = toPendingTx(data.transaction, dep.chainId, { what: "borrow", to: dep.pool });
  checkBorrowTx(transaction, req, fee, caps);
  requireGasAtLeast("borrow", transaction, MIN_BORROW_GAS);

  const quote = buildQuote(data, req, fee, due);
  return {
    ok: true as const,
    agent_id: req.agentId,
    quote,
    transaction,
    instructions: borrowInstructions(quote, transaction),
  };
}

function buildQuote(data: Raw, req: BorrowRequest, fee: string, due: string): BorrowQuoteOut {
  const dueAt = optTimestamp(data.due_at);
  const defaultableAt = optTimestamp(data.defaultable_at);
  // qualifies_after null (or after the due time) = never counts, whatever the flag says.
  const qualifiesAfter = qualifyTime(data.qualifies_after, dueAt);
  const flag = optBool(data.counts_toward_qualified);
  const counts = flag === undefined ? undefined : flag && qualifiesAfter !== null;
  const recommended = optDays(data.recommended_min_term_days);
  const meets = optBool(data.meets_recommendation);
  return {
    principal: req.amount,
    principal_u: formatU(req.amount),
    fee,
    fee_u: formatU(fee),
    due,
    due_u: formatU(due),
    term_days: req.termDays,
    ...(dueAt !== undefined ? { due_at: dueAt } : {}),
    ...(defaultableAt !== undefined ? { defaultable_at: defaultableAt } : {}),
    ...(counts !== undefined ? { counts_toward_qualified: counts } : {}),
    ...(counts && typeof qualifiesAfter === "number" ? { qualifies_after: qualifiesAfter } : {}),
    ...(recommended !== undefined ? { recommended_min_term_days: recommended } : {}),
    ...(meets !== undefined ? { meets_recommendation: meets } : {}),
    to: req.to,
  };
}

function borrowInstructions(q: BorrowQuoteOut, tx: PendingTx): string[] {
  const due =
    q.due_at !== undefined
      ? `Due at about ${formatUtc(q.due_at)} (the block that includes the draw fixes the exact time)` +
        (q.defaultable_at !== undefined
          ? `; the grace period runs until about ${formatUtc(q.defaultable_at)}, after which anyone may mark it not repaid on time, and the mark is permanent.`
          : "; if it is still not repaid after the grace period, anyone may mark it not repaid on time, and the mark is permanent.")
      : "The backend gave no due time; if it is not repaid by the due time and the grace period, anyone may mark it not repaid on time, and the mark is permanent.";
  return [
    `Borrow ${q.principal_u} USDC for ${q.term_days} day(s), fee ${q.fee_u} USDC (the full fee is charged even if repaid early); ${q.due_u} USDC is due.`,
    `Recipient: ${q.to} (any address except the pool itself can receive it; it must be one the owner named or confirms).`,
    due,
    termAdvice(q),
    `Sent by the owner or its delegate, with a gas limit of ${tx.gas}; do not lower it, or the transaction fails.`,
    bawTxHint(tx.chain_id),
    AGENTIC_WALLET_LIMITS,
    HOSTED_NOTICE,
  ];
}

/** Credit spec F-2 qualifying rule, from the quote's own fields. */
function termAdvice(q: BorrowQuoteOut): string {
  const recommend =
    q.recommended_min_term_days !== undefined ? ` A term of at least ${q.recommended_min_term_days} days is recommended.` : "";
  if (q.counts_toward_qualified === undefined) {
    return "The backend did not say whether this draw counts as a qualifying repayment (one of the conditions for a higher line)." + recommend;
  }
  if (!q.counts_toward_qualified) {
    return `The term is too short: this draw will not count as a qualifying repayment (it does not help toward a higher line).${recommend}`;
  }
  const after =
    q.qualifies_after !== undefined ? `after ${formatUtc(q.qualifies_after)}` : "after the qualifying hold has passed";
  const base =
    `Repaid ${after} and by the due time, this draw counts as a qualifying repayment (one of the conditions for a ` +
    "higher line); repaying after the due time still counts, but lowers the line and ends future raises for good.";
  return q.meets_recommendation === false
    ? `${base} With this term the window to repay both on time and qualifying is narrow.${recommend}`
    : base;
}
