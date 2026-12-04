/**
 * Map `GET /credit/tx/delegate` and `GET /credit/tx/leave` (creditLineController.go):
 *   delegate: { agent_id, owner, current_delegate, delegate, clears, sender, transaction }
 *   leave:    { agent_id, owner, delegate, sponsor_id, bas_line, line, line_usd, frozen,
 *               bond: null | { depositor, amount, amount_usd, releasable_after }, sender, transaction }
 *
 * Cross-checks (fail closed), on top of the pinned chain and pool (toPendingTx):
 * - delegate: the echoed agent and delegate are the requested ones, `clears` says whether the
 *   delegate is the zero address, the owner is a real address other than the delegate, and the
 *   calldata is pool.setDelegate(requested agent, requested delegate).
 * - leave: the echoed agent is the requested one, `bas_line` agrees with the pinned treasury id
 *   (AGENT_SCAN_CREDIT_ROOT_ID), `_usd` amounts describe their unit amounts, and the calldata is
 *   pool.leave(requested agent).
 * - gas: at least the measured minimum (leave reverts `HookStarved` below about 412k).
 */
import { formatU, optDecimal, toUnitString } from "../credit/amount.js";
import { isZeroAddress } from "../credit/address.js";
import { optUintId } from "../credit/assessment.js";
import { decodeLeave, decodeSetDelegate } from "../credit/calldata.js";
import {
  QUOTE_MISMATCH,
  requireDecoded,
  requirePresent,
  requireSame,
  requireSameAddress,
  requireUsdOf,
} from "../credit/crossCheck.js";
import { CreditUpstreamError } from "../credit/errors.js";
import type { CreditDeployment } from "../credit/deployment.js";
import { formatUtc, optTimestamp } from "../credit/format.js";
import { MIN_DELEGATE_GAS, MIN_LEAVE_GAS, requireGasAtLeast, toPendingTx } from "../credit/pendingTx.js";
import { bawTxHint, HOSTED_NOTICE } from "../credit/wording.js";
import type { Raw } from "./coerce.js";
import { isRaw } from "./coerce.js";

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

/** A non-zero address, or undefined ("" and the zero address mean none). */
function optAddress(v: unknown): string | undefined {
  return typeof v === "string" && ADDRESS.test(v) && !isZeroAddress(v) ? v : undefined;
}

const optBool = (v: unknown): boolean | undefined => (typeof v === "boolean" ? v : undefined);

export interface DelegateRequest {
  agentId: string;
  /** The zero address removes the delegate. */
  delegate: string;
}

export function toDelegateQuote(data: Raw, req: DelegateRequest, dep: CreditDeployment) {
  const clears = isZeroAddress(req.delegate);
  requireSame("agent_id", optUintId(data.agent_id), req.agentId);
  requireSameAddress("delegate", typeof data.delegate === "string" ? data.delegate : undefined, req.delegate);
  requireSame("clears", String(optBool(data.clears)), String(clears));
  const owner = requirePresent("owner", optAddress(data.owner));
  if (!clears && owner.toLowerCase() === req.delegate.toLowerCase()) {
    throw new CreditUpstreamError(QUOTE_MISMATCH, "delegate: the owner itself");
  }
  const current = optAddress(data.current_delegate);

  const transaction = toPendingTx(data.transaction, dep.chainId, { what: "setDelegate", to: dep.pool });
  const call = requireDecoded("setDelegate", decodeSetDelegate(transaction.data));
  requireSame("setDelegate agentId", call.agentId, req.agentId);
  requireSameAddress("setDelegate delegate", call.delegate, req.delegate);
  requireGasAtLeast("setDelegate", transaction, MIN_DELEGATE_GAS);

  const what = clears
    ? [`清除代理地址${current ? ` ${current}` : ""}：清除后只有 owner 能借款和退出额度。`]
    : [
        `把 ${req.delegate} 设为 agent ${req.agentId} 的代理地址${current ? `，替换现在的代理地址 ${current}` : ""}。`,
        "代理地址可以用这条额度借款、退出额度，不能签同意书；NFT 转手后自动失效。每个 agent 只有一个代理地址，" +
          "请只设成 owner 自己控制的钱包。",
      ];
  return {
    ok: true as const,
    agent_id: req.agentId,
    owner,
    ...(current ? { current_delegate: current } : {}),
    delegate: req.delegate,
    clears,
    transaction,
    instructions: [
      ...what,
      `这笔交易只能由当前 owner ${owner} 发出，别的地址发出会失败（gas 照扣）。`,
      `建议 gas：${transaction.gas}。`,
      bawTxHint(transaction.chain_id),
      HOSTED_NOTICE,
    ],
  };
}

interface LeaveBondOut {
  depositor: string;
  amount: string;
  amount_u: string;
  releasable_after?: number;
}

function toLeaveBond(raw: unknown): LeaveBondOut | undefined {
  if (raw === null || raw === undefined) return undefined;
  const b = isRaw(raw) ? raw : {};
  const depositor = requirePresent("bond.depositor", optAddress(b.depositor));
  const amount = requirePresent("bond.amount", toUnitString(b.amount));
  const usd = optDecimal(b.amount_usd);
  if (usd !== undefined) requireUsdOf("bond.amount_usd", usd, amount);
  const releasableAfter = optTimestamp(b.releasable_after);
  return {
    depositor,
    amount,
    amount_u: formatU(amount) ?? amount,
    ...(releasableAfter !== undefined ? { releasable_after: releasableAfter } : {}),
  };
}

function bondLine(bond: LeaveBondOut, owner: string, now: number): string {
  const whose = bond.depositor.toLowerCase() === owner.toLowerCase() ? "" : "（不是现在的 owner）";
  const when =
    bond.releasable_after !== undefined && bond.releasable_after > now ? `${formatUtc(bond.releasable_after)} 之后，` : "";
  return (
    `押金 ${bond.amount_u} U 退回缴押金的地址 ${bond.depositor}${whose}：退出上链后，${when}` +
    "由定时任务自动退回（任何人也都可以调用押金合约的 release 退回），不需要 owner 再操作。"
  );
}

export function toLeaveQuote(data: Raw, agentId: string, dep: CreditDeployment, now: number) {
  requireSame("agent_id", optUintId(data.agent_id), agentId);
  const owner = requirePresent("owner", optAddress(data.owner));
  const delegate = optAddress(data.delegate);
  const sponsorId = requirePresent("sponsor_id", optUintId(data.sponsor_id));
  const basLine = requirePresent("bas_line", optBool(data.bas_line));
  requireSame("bas_line vs pinned treasury id", String(basLine), String(sponsorId === dep.rootId));
  const line = requirePresent("line", toUnitString(data.line));
  const lineUsd = optDecimal(data.line_usd);
  if (lineUsd !== undefined) requireUsdOf("line_usd", lineUsd, line);
  const frozen = optBool(data.frozen);
  const bond = toLeaveBond(data.bond);

  const transaction = toPendingTx(data.transaction, dep.chainId, { what: "leave", to: dep.pool });
  const call = requireDecoded("leave", decodeLeave(transaction.data));
  requireSame("leave agentId", call.agentId, agentId);
  requireGasAtLeast("leave", transaction, MIN_LEAVE_GAS);

  const lineU = formatU(line) ?? line;
  const whose = basLine
    ? `这条 ${lineU} U 的 BAS Credit 额度整条退回金库`
    : `这条额度来自另一个担保方（编号 ${sponsorId}），不是 BAS Credit 金库；${lineU} U 额度整条退回该担保方` +
      "（押金合约只接受 BAS Credit 金库的额度或没有担保方的 agent，所以想在这里开额度要先退出）";
  return {
    ok: true as const,
    agent_id: agentId,
    owner,
    ...(delegate ? { delegate } : {}),
    sponsor_id: sponsorId,
    bas_line: basLine,
    line,
    line_u: lineU,
    ...(frozen !== undefined ? { frozen } : {}),
    ...(bond ? { bond } : {}),
    transaction,
    instructions: [
      `退出后，${whose}，之后不能再借款；还款记录保留。以后想再用 BAS Credit，要重新调用 credit_eligibility 申请。`,
      "退出不能撤销，请 owner 确认后再发。",
      ...(bond ? [bondLine(bond, owner, now)] : []),
      `由 owner ${owner}${delegate ? ` 或代理地址 ${delegate}` : ""} 发出，别的地址发出会失败（gas 照扣）。`,
      `建议 gas：${transaction.gas}。退出要通知担保方，gas 上限低于约 412,000 会失败（gas 照扣），钱包自己估的不一定够，请按这里的值发。`,
      bawTxHint(transaction.chain_id),
      HOSTED_NOTICE,
    ],
  };
}
