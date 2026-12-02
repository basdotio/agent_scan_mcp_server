/**
 * Map `GET /credit/eligibility` success (code 0; creditLineService.go
 * `EligibilityResponse`): the public assessment plus `consent` (full EIP-712
 * JSON) and, for `need_bond`, `bond_transactions` [approve, deposit].
 * `status = rejected` comes as code 1 and goes through `rejectionPayload`.
 *
 * Only for the applying agent, and only pass / fail / skipped per check plus
 * the next step (spec §10.2, BT-11): anything else is dropped.
 */
import { z } from "zod";
import { EvmAddress } from "../schemas.js";
import { formatU } from "../credit/amount.js";
import {
  type PublicCheck,
  type TierOut,
  optNextStep,
  optUintId,
  toChecks,
  toNotes,
  toTier,
} from "../credit/assessment.js";
import { decodeApprove, decodeDeposit } from "../credit/calldata.js";
import { requireDecoded, requireSame, requireSameAddress } from "../credit/crossCheck.js";
import { CreditUpstreamError, UPSTREAM_DATA_REFUSED, issuePaths } from "../credit/errors.js";
import { formatUtc, optTimestamp } from "../credit/format.js";
import { CREDIT_CHAIN_IDS, toPendingTxList, type PendingTx } from "../credit/pendingTx.js";
import { bawTxHint, HOSTED_NOTICE } from "../credit/wording.js";
import type { Raw } from "./coerce.js";

const DecimalString = z.string().regex(/^\d{1,78}$/);

/** creditLineEIP712.go `TypedData`: message values are decimal strings, chainId a number. */
const ConsentTypedData = z.object({
  types: z.record(z.array(z.object({ name: z.string().max(64), type: z.string().max(64) })).max(16)),
  primaryType: z.literal("Consent"),
  domain: z.object({
    name: z.string().max(64),
    version: z.string().max(16),
    chainId: z.number().int().refine((n) => (CREDIT_CHAIN_IDS as readonly string[]).includes(String(n))),
    verifyingContract: EvmAddress,
  }),
  message: z.object({
    agentId: DecimalString,
    sponsorId: DecimalString,
    owner: EvmAddress,
    maxPremiumBps: DecimalString,
    nonce: DecimalString,
    deadline: DecimalString,
  }),
});

export type ConsentTypedData = z.infer<typeof ConsentTypedData>;

const CONSENT_REFUSED =
  "后端给出的同意书不符合预期，为安全起见没有返回给 owner 签名。请稍后重试；如果持续出现请联系我们。";

/**
 * The EIP-712 consent for the owner to sign. Refused unless it is for this
 * agent and asks for no premium (spec C-9: maxPremiumBps == 0).
 */
export function toConsentTypedData(raw: unknown, agentId: string): ConsentTypedData {
  const parsed = ConsentTypedData.safeParse(raw);
  if (!parsed.success) {
    throw new CreditUpstreamError(CONSENT_REFUSED, `bad consent: ${issuePaths(parsed.error)}`);
  }
  const { message, types } = parsed.data;
  if (!types.Consent) throw new CreditUpstreamError(CONSENT_REFUSED, "consent types missing Consent");
  if (message.agentId !== agentId) {
    throw new CreditUpstreamError(CONSENT_REFUSED, `consent for agent ${message.agentId}, asked ${agentId}`);
  }
  if (message.maxPremiumBps !== "0") {
    throw new CreditUpstreamError(CONSENT_REFUSED, `consent premium ${message.maxPremiumBps}`);
  }
  return parsed.data;
}

export interface BondTransactions {
  transactions: PendingTx[];
  /** Amount the approve lets the bond contract take, in U. */
  amountU: string;
}

/**
 * `bond_transactions` = [U.approve(bond, amount), bond.deposit(agentId)]
 * (creditLineTx.go BondDeposit). The approve must name the deposit's contract
 * as spender and the deposit must be for this agent.
 */
export function toBondTransactions(raw: unknown, agentId: string): BondTransactions {
  const transactions = toPendingTxList(raw, 2);
  const [approveTx, depositTx] = transactions;
  const approve = requireDecoded("bond approve", decodeApprove(approveTx.data));
  const deposit = requireDecoded("bond deposit", decodeDeposit(depositTx.data));
  requireSameAddress("bond approve spender", approve.spender, depositTx.to);
  requireSame("bond deposit agentId", deposit.agentId, agentId);
  return { transactions, amountU: formatU(approve.amount) ?? approve.amount };
}

export function bondInstructions(bond: BondTransactions): string[] {
  const amountU = bond.amountU;
  return [
    `先缴押金：owner 依次发出 bond_transactions 里的两笔交易——第一笔授权押金合约取走 ${amountU} U，` +
      "第二笔缴押金（只能由 owner 发出）。两笔都上链后再继续。",
    bawTxHint(bond.transactions[0].chain_id),
    HOSTED_NOTICE,
  ];
}

export interface EligibilityOut {
  ok: true;
  agent_id: string;
  status: "ready" | "need_bond";
  reason?: string;
  tier?: TierOut;
  checks: PublicCheck[];
  next_step?: string;
  notes?: string[];
  consent: ConsentTypedData | null;
  bond_transactions?: PendingTx[];
  instructions: string[];
}

const STATUSES = ["ready", "need_bond"] as const;

export function toEligibility(data: Raw, agentId: string): EligibilityOut {
  requireSame("agent_id", optUintId(data.agent_id), agentId);
  const status = STATUSES.find((s) => s === data.status);
  if (!status) {
    throw new CreditUpstreamError(UPSTREAM_DATA_REFUSED, `eligibility status ${String(data.status)}`);
  }
  const tier = toTier(data.tier);
  const consent = data.consent == null ? null : toConsentTypedData(data.consent, agentId);
  const bond = status === "need_bond" && data.bond_transactions != null
    ? toBondTransactions(data.bond_transactions, agentId)
    : undefined;
  const nextStep = optNextStep(data.next_step);
  const notes = toNotes(data.notes);

  return {
    ok: true,
    agent_id: agentId,
    status,
    ...(status === "need_bond" ? { reason: "NEED_BOND" } : {}),
    ...(tier ? { tier } : {}),
    checks: toChecks(data.checks),
    ...(nextStep ? { next_step: nextStep } : {}),
    ...(notes.length > 0 ? { notes } : {}),
    consent,
    ...(bond ? { bond_transactions: bond.transactions } : {}),
    instructions: eligibilityInstructions(status, consent, bond),
  };
}

function eligibilityInstructions(
  status: EligibilityOut["status"],
  consent: ConsentTypedData | null,
  bond: BondTransactions | undefined,
): string[] {
  const bondSteps =
    status !== "need_bond"
      ? []
      : bond
        ? bondInstructions(bond)
        : ["该 agent 需要先缴押金，但后端这次没有返回缴押金的交易。请稍后重新调用 credit_eligibility。"];
  return [...bondSteps, ...consentSteps(consent)];
}

function consentSteps(consent: ConsentTypedData | null): string[] {
  if (!consent) {
    return ["后端这次没有返回待签的同意书，暂时无法继续。请稍后重新调用 credit_eligibility。"];
  }
  const deadline = optTimestamp(consent.message.deadline);
  return [
    "请 owner 本人用 EIP-712 签署 consent：同意由 BAS Credit 金库为该 agent 提供额度担保，签名本身不转移资金。" +
      (deadline !== undefined ? `同意书有效期到 ${formatUtc(deadline)}。` : ""),
    "Binance Agentic Wallet：先在 Binance App 打开开发者模式（一次性），再用 " +
      `\`baw sign-message preview --binanceChainId ${consent.domain.chainId} --signType EIP712 --message '<consent 的完整 JSON>'\`` +
      " 预览，owner 确认后 `execute`。",
    "签好后调用 request_line（agent_id、consent、consent_sig），拿到开额度的待发交易，由 owner 自己发出并支付 gas。",
  ];
}
