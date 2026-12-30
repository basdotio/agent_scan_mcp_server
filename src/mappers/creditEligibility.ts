/**
 * Map `GET /credit/eligibility` success (code 0; creditLineService.go
 * `EligibilityResponse`): the public assessment plus `consent` (full EIP-712
 * JSON) and, for `need_bond`, `bond_transactions` [approve, deposit].
 * `status = rejected` comes as code 1 and goes through `rejectionPayload`.
 *
 * Only for the applying agent, and only pass / fail / skipped per check, the
 * `missing` codes and the next step (spec §10.2, BT-11): anything else is dropped.
 */
import { z } from "zod";
import { formatU } from "../credit/amount.js";
import {
  type PublicCheck,
  type TierOut,
  optNextStep,
  optUintId,
  toChecks,
  toMissing,
  toNotes,
  toTier,
} from "../credit/assessment.js";
import { decodeApprove, decodeDeposit } from "../credit/calldata.js";
import { envelopeMismatch, messageMismatch } from "../credit/consent.js";
import { requireDecoded, requireSame } from "../credit/crossCheck.js";
import { type CreditDeployment, requireContract } from "../credit/deployment.js";
import { CreditUpstreamError, UPSTREAM_DATA_REFUSED, issuePaths } from "../credit/errors.js";
import { formatUtc, optTimestamp } from "../credit/format.js";
import { toPendingTxList, type PendingTx } from "../credit/pendingTx.js";
import { ChecksummedAddress } from "../credit/schemas.js";
import { BAW_EIP712_MESSAGE, bawTxHint, HOSTED_NOTICE } from "../credit/wording.js";
import type { Raw } from "./coerce.js";

const DecimalString = z.string().regex(/^\d{1,78}$/);

/**
 * creditLineEIP712.go `TypedData`: message values are decimal strings, chainId
 * a number. The domain is strict: an extra field (e.g. `salt`) would change
 * what the owner signs.
 */
const ConsentTypedData = z.object({
  types: z.record(z.string(), z.array(z.object({ name: z.string().max(64), type: z.string().max(64) }).strict()).max(16)),
  primaryType: z.literal("Consent"),
  domain: z
    .object({
      name: z.string().max(64),
      version: z.string().max(16),
      chainId: z.number().int().positive(),
      verifyingContract: ChecksummedAddress,
    })
    .strict(),
  message: z.object({
    agentId: DecimalString,
    sponsorId: DecimalString,
    owner: ChecksummedAddress,
    maxPremiumBps: DecimalString,
    nonce: DecimalString,
    deadline: DecimalString,
  }),
});

export type ConsentTypedData = z.infer<typeof ConsentTypedData>;

const CONSENT_REFUSED =
  "The consent the backend returned is not as expected, so for safety it was not passed on for the owner to " +
  "sign. Try again later; if it keeps happening, contact us.";

/**
 * The EIP-712 consent for the owner to sign. Refused unless the domain is the
 * configured pool's ("BAS Credit" / "1", chain id, verifyingContract), the
 * types are exactly the pool's Consent, and the message is for this agent,
 * names the treasury root as sponsor and asks for no premium (spec C-9).
 */
export function toConsentTypedData(raw: unknown, agentId: string, dep: CreditDeployment): ConsentTypedData {
  const parsed = ConsentTypedData.safeParse(raw);
  if (!parsed.success) {
    throw new CreditUpstreamError(CONSENT_REFUSED, `bad consent: ${issuePaths(parsed.error)}`);
  }
  const problem = envelopeMismatch(parsed.data, dep) ?? messageMismatch(parsed.data.message, agentId, dep);
  if (problem !== undefined) throw new CreditUpstreamError(CONSENT_REFUSED, `consent ${problem}`);
  return parsed.data;
}

export interface BondTransactions {
  transactions: PendingTx[];
  /** Amount the approve lets the bond contract take, in USDC. */
  amountU: string;
}

/**
 * `bond_transactions` = [USDC.approve(bond, amount), bond.deposit(agentId)]
 * (creditLineTx.go BondDeposit). The approve must be sent to the configured
 * USDC, name the configured bond contract as spender and be for exactly the
 * configured bond amount (InviteBond.amount(), immutable; M6), never a
 * backend figure: line's NEED_BOND carries no tier at all. The deposit must
 * be sent to the configured bond contract and be for this agent.
 */
export function toBondTransactions(raw: unknown, agentId: string, dep: CreditDeployment): BondTransactions {
  const transactions = toPendingTxList(raw, dep.chainId, [
    { what: "bond approve", to: dep.asset },
    { what: "bond deposit", to: dep.bond },
  ]);
  const [approveTx, depositTx] = transactions;
  const approve = requireDecoded("bond approve", decodeApprove(approveTx.data));
  const deposit = requireDecoded("bond deposit", decodeDeposit(depositTx.data));
  requireContract("bond approve spender", approve.spender, dep.bond);
  requireSame("bond approve amount vs configured bond amount", approve.amount, dep.bondAmount);
  requireSame("bond deposit agentId", deposit.agentId, agentId);
  return { transactions, amountU: formatU(approve.amount) ?? approve.amount };
}

export function bondInstructions(bond: BondTransactions): string[] {
  const amountU = bond.amountU;
  return [
    "Bond first: the owner sends the two transactions in bond_transactions in order: the first lets the bond " +
      `contract take ${amountU} USDC, the second deposits the bond (only the owner can send it). Continue once both are on chain.`,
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
  /** The backend's codes in its own order, normally []; go by `status`. */
  missing: string[];
  next_step?: string;
  notes?: string[];
  consent: ConsentTypedData | null;
  bond_transactions?: PendingTx[];
  instructions: string[];
}

const STATUSES = ["ready", "need_bond"] as const;

export function toEligibility(data: Raw, agentId: string, dep: CreditDeployment): EligibilityOut {
  requireSame("agent_id", optUintId(data.agent_id), agentId);
  const status = STATUSES.find((s) => s === data.status);
  if (!status) {
    throw new CreditUpstreamError(UPSTREAM_DATA_REFUSED, `eligibility status ${String(data.status)}`);
  }
  const tier = toTier(data.tier);
  const consent = data.consent == null ? null : toConsentTypedData(data.consent, agentId, dep);
  const bond = status === "need_bond" && data.bond_transactions != null
    ? toBondTransactions(data.bond_transactions, agentId, dep)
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
    missing: toMissing(data.missing),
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
        : ["This agent needs a bond first, but the backend did not return the bond transactions this time. Call credit_eligibility again later."];
  return [...bondSteps, ...consentSteps(consent)];
}

/**
 * When the signed consent has to reach request_line. Its own deadline is an
 * hour away, but the backend refuses a consent that ends before the 30-minute
 * invite it is about to issue would (C-9), so only the first half is usable.
 */
const INVITE_TTL_SEC = 30 * 60;

function submitBy(deadline: number | undefined): string {
  const latest = deadline === undefined ? "" : `, by ${formatUtc(deadline - INVITE_TTL_SEC)}`;
  return (
    ` Submit it with request_line within 30 minutes of getting it${latest}: later than that it is refused, even ` +
    "though the deadline inside the consent is an hour away. If that time has passed, call credit_eligibility again " +
    "and have the owner sign the new consent."
  );
}

function consentSteps(consent: ConsentTypedData | null): string[] {
  if (!consent) {
    return ["The backend did not return a consent to sign this time, so this cannot continue yet. Call credit_eligibility again later."];
  }
  const deadline = optTimestamp(consent.message.deadline);
  return [
    "The wallet that owns the agent signs the consent with EIP-712: it agrees that the BAS Credit treasury sponsors a " +
      "credit line for this agent; the signature itself moves no funds." +
      submitBy(deadline),
    "Binance Agentic Wallet: first turn on Developer Mode in the Binance App (Agentic Wallet page → settings at " +
      "the top right → Developer Mode; check with `baw wallet settings --json` that devMode.enabled is true), then " +
      `preview with \`baw sign-message preview --binanceChainId ${consent.domain.chainId} --signType EIP712 --message '${BAW_EIP712_MESSAGE}' --json\`` +
      " (--message must be the whole signing request naming the wallet, not the consent alone). With the owner's " +
      "yes, or inside the rules they set, run `baw sign-message execute --requestId <requestId> --json`: it returns `signature` (hex " +
      "without 0x) and `signatureRecovery`; pass them to request_line as consent_sig and consent_sig_recovery.",
    "Once signed, call request_line (agent_id, consent, consent_sig) to get the transaction that opens the line; " +
      "the same wallet sends it and pays the gas.",
  ];
}
