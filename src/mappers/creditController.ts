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
    ? [`Remove the delegate${current ? ` ${current}` : ""}: afterwards only the owner can borrow and leave the credit line.`]
    : [
        `Make ${req.delegate} the delegate of agent ${req.agentId}${current ? `, replacing the current delegate ${current}` : ""}.`,
        "A delegate can draw on this credit line and leave it, but cannot sign the consent; it lapses when the NFT " +
          "changes hands. Each agent has one delegate; set it only to a wallet the owner controls.",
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
      `Only the current owner ${owner} can send this transaction; from any other address it fails (and the gas is still spent).`,
      `Suggested gas: ${transaction.gas}.`,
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
  const whose = bond.depositor.toLowerCase() === owner.toLowerCase() ? "" : " (not the current owner)";
  const when =
    bond.releasable_after !== undefined && bond.releasable_after > now ? ` after ${formatUtc(bond.releasable_after)}` : "";
  return (
    `The ${bond.amount_u} USDC bond goes back to the address that paid it, ${bond.depositor}${whose}: once the leave ` +
    `is on chain, the keeper returns it automatically${when} (anyone may also call release on the bond contract); ` +
    "the owner does not need to do anything."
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
    ? `the whole ${lineU} USDC BAS Credit line goes back to the treasury`
    : `this line is from another sponsor (agent ID ${sponsorId}), not the BAS Credit treasury, and the whole ` +
      `${lineU} USDC goes back to that sponsor (the bond contract only takes BAS Credit treasury lines or agents with ` +
      "no sponsor, so leaving is how to open a line here)";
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
      `After leaving, ${whose}, and the agent can no longer draw on it; the repayment record stays. Using BAS Credit again means applying again through credit_eligibility; that line starts at 5 USDC with a 5 USDC bond, for the same owner too.`,
      "Leaving cannot be undone; send it only if the owner said so or their rules allow it.",
      ...(bond ? [bondLine(bond, owner, now)] : []),
      `Sent by the owner ${owner}${delegate ? ` or the delegate ${delegate}` : ""}; from any other address it fails (and the gas is still spent).`,
      `Suggested gas: ${transaction.gas}. Leaving notifies the sponsor, so a gas limit below about 412,000 fails (and the gas is still spent); the wallet's own estimate may fall short, so send it with this value.`,
      bawTxHint(transaction.chain_id),
      HOSTED_NOTICE,
    ],
  };
}
