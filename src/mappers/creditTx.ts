/**
 * Map the three "pending transaction" endpoints (credit spec §9.3):
 *   POST /credit/line, GET /credit/tx/borrow, GET /credit/tx/repay.
 *
 * Output = the unsigned tx(s) exactly as the backend built them (validated),
 * plus owner-facing explanations. Quote fields that echo the request are
 * cross-checked; on mismatch nothing is returned (fail closed).
 */
import { formatU, toUnitString } from "../credit/amount.js";
import { CreditUpstreamError } from "../credit/errors.js";
import { formatUtc, optTimestamp } from "../credit/format.js";
import { toPendingTx, toPendingTxList, type PendingTx } from "../credit/pendingTx.js";
import { optAgentId } from "../credit/result.js";
import { BAW_TX_HINT, HOSTED_NOTICE, KNOWN_BASES, basisLabel } from "../credit/wording.js";
import { type Raw, optNum, optStr } from "./coerce.js";

const QUOTE_MISMATCH =
  "后端返回的报价与请求不一致，为安全起见没有返回交易。请重新调用；如果持续出现请联系我们。";

function ensureSame(field: string, got: string | undefined, want: string): void {
  if (got !== undefined && got !== want) {
    throw new CreditUpstreamError(QUOTE_MISMATCH, `${field}: got ${got}, want ${want}`);
  }
}

// ---------------------------------------------------------------- line

export function toLineOffer(data: Raw, agentId: string) {
  ensureSame("agent_id", optAgentId(data.agent_id), agentId);
  const tx = toPendingTx(data.tx);
  const basisRaw = optStr(data.basis);
  const basis = basisRaw && KNOWN_BASES.includes(basisRaw) ? basisRaw : undefined;
  const amount = toUnitString(data.amount);
  const expiry = optTimestamp(data.expiry);

  return {
    ok: true as const,
    agent_id: agentId,
    ...(basis ? { basis, basis_label: basisLabel(basis) } : {}),
    ...(amount ? { amount, amount_u: formatU(amount) } : {}),
    ...(typeof data.bonded === "boolean" ? { bonded: data.bonded } : {}),
    ...(expiry !== undefined ? { expiry } : {}),
    tx,
    instructions: [
      `这是开额度的待发交易：由 owner 自己发出并支付 gas（建议 gas ${tx.gas}）。开通后可在额度内借款，借款与还款都动用真实资金。`,
      ...(expiry !== undefined ? [`请在 ${formatUtc(expiry)} 前发出；过期后需要重新申请。`] : []),
      BAW_TX_HINT,
      HOSTED_NOTICE,
    ],
  };
}

// ---------------------------------------------------------------- borrow

export interface BorrowRequest {
  agentId: string;
  amount: string; // smallest units
  termDays: number;
  to: string;
}

export function toBorrowQuote(data: Raw, req: BorrowRequest) {
  ensureSame("agent_id", optAgentId(data.agent_id), req.agentId);
  ensureSame("amount", toUnitString(data.amount), req.amount);
  ensureSame("to", optStr(data.to)?.toLowerCase(), req.to.toLowerCase());
  const termDays = optNum(data.term_days);
  ensureSame("term_days", termDays === undefined ? undefined : String(termDays), String(req.termDays));

  const tx = toPendingTx(data.tx);
  const fee = toUnitString(data.fee);
  const dueAt = optTimestamp(data.due_at);
  const defaultableAt = optTimestamp(data.defaultable_at);
  const quote = {
    amount: req.amount,
    amount_u: formatU(req.amount),
    ...(fee ? { fee, fee_u: formatU(fee) } : {}),
    term_days: req.termDays,
    ...(dueAt !== undefined ? { due_at: dueAt } : {}),
    ...(defaultableAt !== undefined ? { defaultable_at: defaultableAt } : {}),
    ...(typeof data.qualifies === "boolean" ? { qualifies: data.qualifies } : {}),
    to: req.to,
  };

  return {
    ok: true as const,
    agent_id: req.agentId,
    quote,
    tx,
    instructions: borrowInstructions(quote, tx),
  };
}

function borrowInstructions(
  q: { amount_u?: string; fee_u?: string; term_days: number; due_at?: number; defaultable_at?: number; to: string },
  tx: PendingTx,
): string[] {
  const fee = q.fee_u ? `，费用 ${q.fee_u} U（提前还也收全额费用）` : "，提前还也收全额费用";
  const due =
    q.due_at !== undefined
      ? `到期时间 ${formatUtc(q.due_at)}` +
        (q.defaultable_at !== undefined
          ? `；宽限期到 ${formatUtc(q.defaultable_at)}，之后任何人可将其标记为未按期归还，标记永久有效。`
          : "；过了宽限期仍未归还，任何人可将其标记为未按期归还，标记永久有效。")
      : "过了到期时间和宽限期仍未归还，任何人可将其标记为未按期归还，标记永久有效。";
  return [
    `借 ${q.amount_u} U，期限 ${q.term_days} 天${fee}。`,
    `收款地址：${q.to}（可以是任意地址，请 owner 核对）。`,
    due,
    termAdvice(q.term_days),
    `由 owner 或其代理地址发出，建议 gas ${tx.gas}，不要调低，否则交易会失败。`,
    BAW_TX_HINT,
    HOSTED_NOTICE,
  ];
}

/** Spec F-2 "合格规则": suggest ≥ 8 days, repay after 7 days held and before due. */
function termAdvice(termDays: number): string {
  if (termDays >= 8) {
    return "满 7 天后、到期前归还，这笔会计入合格还款（提额条件之一）；到期后才还会降额，并永久不能再提额。";
  }
  if (termDays === 7) {
    return "期限正好 7 天：只有恰好在到期那一刻归还才同时算合格和按时。建议期限至少 8 天，满 7 天后、到期前归还。";
  }
  return "期限短于 7 天，这笔不会计入合格还款（对提额没有帮助）。建议期限至少 8 天，满 7 天后、到期前归还。";
}

// ---------------------------------------------------------------- repay

export function toRepayQuote(data: Raw, loanId: string) {
  ensureSame("loan_id", optAgentId(data.loan_id), loanId);
  const due = toUnitString(data.due);
  if (due === undefined) {
    throw new CreditUpstreamError(QUOTE_MISMATCH, "repay quote without a valid `due`");
  }
  const txs = toPendingTxList(data.txs);
  const agentId = optAgentId(data.agent_id);
  const principal = toUnitString(data.principal);
  const dueAt = optTimestamp(data.due_at);
  const defaultableAt = optTimestamp(data.defaultable_at);
  const dueU = formatU(due);

  return {
    ok: true as const,
    loan_id: loanId,
    ...(agentId ? { agent_id: agentId } : {}),
    due,
    due_u: dueU,
    ...(principal ? { principal, principal_u: formatU(principal) } : {}),
    ...(dueAt !== undefined ? { due_at: dueAt } : {}),
    ...(defaultableAt !== undefined ? { defaultable_at: defaultableAt } : {}),
    txs,
    instructions: [
      `应还 ${dueU} U（本金加全部费用），一次还清，不支持部分还款。`,
      txs.length === 2
        ? "依次发出 txs 里的两笔交易：先授权（approve），再还款（repay）。任何地址都可以代还。"
        : `按顺序依次发出 txs 里的 ${txs.length} 笔交易。任何地址都可以代还。`,
      BAW_TX_HINT,
      HOSTED_NOTICE,
    ],
  };
}
