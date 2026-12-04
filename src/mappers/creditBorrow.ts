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
import { bawTxHint, HOSTED_NOTICE } from "../credit/wording.js";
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
    `借款交易里的费用上限（maxFee）是 ${formatU(maxFee)} U，超过借款额 ${formatU(amount)} U 的 ` +
      `${feeCapText(caps)}（本服务独立于后端设置的费用上限），为安全起见没有返回借款交易。请联系我们核实。`,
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
      ? `到期时间约 ${formatUtc(q.due_at)}（以上链区块时间为准）` +
        (q.defaultable_at !== undefined
          ? `；宽限期到约 ${formatUtc(q.defaultable_at)}，之后任何人可将其标记为未按期归还，标记永久有效。`
          : "；过了宽限期仍未归还，任何人可将其标记为未按期归还，标记永久有效。")
      : "后端没有给出到期时间；过了到期时间和宽限期仍未归还，任何人可将其标记为未按期归还，标记永久有效。";
  return [
    `借 ${q.principal_u} U，期限 ${q.term_days} 天，费用 ${q.fee_u} U（提前还也收全额费用），到期应还 ${q.due_u} U。`,
    `收款地址：${q.to}（可以是任意地址，请 owner 核对）。`,
    due,
    termAdvice(q),
    `由 owner 或其代理地址发出，建议 gas ${tx.gas}，不要调低，否则交易会失败。`,
    bawTxHint(tx.chain_id),
    HOSTED_NOTICE,
  ];
}

/** Credit spec F-2 "合格规则", from the quote's own fields. */
function termAdvice(q: BorrowQuoteOut): string {
  const recommend =
    q.recommended_min_term_days !== undefined ? `建议期限至少 ${q.recommended_min_term_days} 天。` : "";
  if (q.counts_toward_qualified === undefined) {
    return "后端没有说明这笔是否计入合格还款（提额条件之一）。" + recommend;
  }
  if (!q.counts_toward_qualified) {
    return `期限太短，这笔不会计入合格还款（对提额没有帮助）。${recommend}`;
  }
  const after = q.qualifies_after !== undefined ? `在 ${formatUtc(q.qualifies_after)} 之后、` : "借满合格持有期后、";
  const base = `${after}到期前归还，这笔会计入合格还款（提额条件之一）；到期后才还也计入，但会降额，并永久不能再提额。`;
  return q.meets_recommendation === false ? `${base}这个期限能按时又合格归还的时间窗口很窄。${recommend}` : base;
}
