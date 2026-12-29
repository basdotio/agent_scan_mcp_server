/**
 * Map `POST /credit/line` (creditLinePublic.go `LineResponse`):
 *   success (code 0, status ready): public assessment + `invite{basis, amount,
 *     amount_usd, bonded, expiry}` + `transaction` (treasury.firstLine);
 *   rejection (code 1, `status: "rejected"`, no `tier`): same structure with
 *     `reason`. Same-owner INVITE_PENDING adds the pending invite and its
 *     `transaction`; NEED_BOND adds only `bond_transactions` (checked against
 *     the configured bond amount). Other rejections carry no transaction.
 *
 * The firstLine transaction must be on the configured chain and sent to the
 * configured treasury; its calldata is decoded and must be for this agent and
 * carry exactly the consent we submitted (sponsor = the treasury root); the
 * invite shown to the owner (amount, bonded, expiry) is read from the calldata
 * and must match the backend's.
 */
import { formatU } from "../credit/amount.js";
import { type InviteOut, optUintId, toChecks, toInvite, toMissing, toNotes, optNextStep } from "../credit/assessment.js";
import { decodeFirstLine, type FirstLineCall } from "../credit/calldata.js";
import { requireDecoded, requireSame, requireSameAddress } from "../credit/crossCheck.js";
import type { CreditDeployment } from "../credit/deployment.js";
import { CreditUpstreamError, UPSTREAM_DATA_REFUSED } from "../credit/errors.js";
import { formatUtc, optTimestamp } from "../credit/format.js";
import { toPendingTx, type PendingTx } from "../credit/pendingTx.js";
import { type Rejection, rejectionPayload } from "../credit/result.js";
import type { ConsentMessageInput } from "../credit/schemas.js";
import { bawTxHint, HOSTED_NOTICE } from "../credit/wording.js";
import { bondInstructions, toBondTransactions } from "./creditEligibility.js";
import type { Raw } from "./coerce.js";

const canonical = (uint: string): string => BigInt(uint).toString();

/** The firstLine transaction: our treasury, this agent, and exactly the consent we sent. */
function firstLineOf(raw: unknown, agentId: string, consent: ConsentMessageInput, dep: CreditDeployment) {
  const tx = toPendingTx(raw, dep.chainId, { what: "firstLine", to: dep.treasury });
  return { tx, call: checkFirstLine(tx, agentId, consent, dep) };
}

function checkFirstLine(tx: PendingTx, agentId: string, consent: ConsentMessageInput, dep: CreditDeployment): FirstLineCall {
  const call = requireDecoded("firstLine", decodeFirstLine(tx.data));
  requireSame("firstLine id", call.agentId, agentId);
  const c = call.consent;
  requireSame("firstLine consent.agentId", c.agentId, canonical(consent.agentId));
  requireSame("firstLine consent.sponsorId", c.sponsorId, canonical(consent.sponsorId));
  requireSame("firstLine consent.sponsorId (root)", c.sponsorId, dep.rootId);
  requireSameAddress("firstLine consent.owner", c.owner, consent.owner);
  requireSame("firstLine consent.maxPremiumBps", c.maxPremiumBps, "0");
  requireSame("firstLine consent.nonce", c.nonce, canonical(consent.nonce));
  requireSame("firstLine consent.deadline", c.deadline, canonical(consent.deadline));
  return call;
}

/** Invite as the transaction will execute it; backend values must agree where given. */
function inviteOf(call: FirstLineCall, raw: unknown): InviteOut {
  const backend = toInvite(raw, call.amount) ?? {};
  if (backend.amount !== undefined) requireSame("invite.amount", backend.amount, call.amount);
  if (backend.bonded !== undefined) requireSame("invite.bonded", String(backend.bonded), String(call.bonded));
  if (backend.expiry !== undefined) requireSame("invite.expiry", String(backend.expiry), call.expiry);
  const expiry = optTimestamp(call.expiry);
  return {
    ...backend,
    amount: call.amount,
    amount_u: formatU(call.amount),
    bonded: call.bonded,
    ...(expiry !== undefined ? { expiry } : {}),
  };
}

function sendInstructions(tx: PendingTx, invite: InviteOut, pending: boolean): string[] {
  const kind = invite.bonded ? "with a bond" : "without a bond";
  return [
    (pending
      ? "This is the open-line transaction of the earlier invitation, which has not expired yet"
      : "This is the unsigned transaction that opens the line") +
      `: a ${invite.amount_u} USDC credit line (${kind}); the owner sends it and pays the gas (suggested gas ${tx.gas}). ` +
      "Once open, the agent can draw within the line; drawing and repaying both move real funds.",
    invite.expiry !== undefined
      ? `Send it before ${formatUtc(invite.expiry)}; after that, start again from credit_eligibility.`
      : "The backend gave no expiry for the invitation; invitations are short-lived, so send it soon. After it expires, start again from credit_eligibility.",
    bawTxHint(tx.chain_id),
    HOSTED_NOTICE,
  ];
}

export function toLineOffer(data: Raw, agentId: string, consent: ConsentMessageInput, dep: CreditDeployment) {
  requireSame("agent_id", optUintId(data.agent_id), agentId);
  if (data.status !== "ready") {
    throw new CreditUpstreamError(UPSTREAM_DATA_REFUSED, `line success with status ${String(data.status)}`);
  }
  const { tx: transaction, call } = firstLineOf(data.transaction, agentId, consent, dep);
  const invite = inviteOf(call, data.invite);
  const nextStep = optNextStep(data.next_step);
  const notes = toNotes(data.notes);
  return {
    ok: true as const,
    agent_id: agentId,
    status: "ready" as const,
    invite,
    checks: toChecks(data.checks),
    missing: toMissing(data.missing),
    ...(nextStep ? { next_step: nextStep } : {}),
    ...(notes.length > 0 ? { notes } : {}),
    transaction,
    instructions: sendInstructions(transaction, invite, false),
  };
}

export interface LineRejection extends Rejection {
  invite?: InviteOut;
  transaction?: PendingTx;
  bond_transactions?: PendingTx[];
  instructions?: string[];
}

export function toLineRejection(
  reason: string,
  data: Raw,
  agentId: string,
  consent: ConsentMessageInput,
  dep: CreditDeployment,
): LineRejection {
  const pendingTx = reason === "INVITE_PENDING" && data.transaction != null;
  const bondTxs = reason === "NEED_BOND" && data.bond_transactions != null;
  const base = rejectionPayload(reason, data, { hasTransaction: pendingTx || bondTxs, assessment: true });
  if (pendingTx) {
    requireSame("agent_id", optUintId(data.agent_id), agentId);
    const { tx: transaction, call } = firstLineOf(data.transaction, agentId, consent, dep);
    const invite = inviteOf(call, data.invite);
    return { ...base, invite, transaction, instructions: sendInstructions(transaction, invite, true) };
  }
  if (bondTxs) {
    requireSame("agent_id", optUintId(data.agent_id), agentId);
    const bond = toBondTransactions(data.bond_transactions, agentId, dep);
    return {
      ...base,
      bond_transactions: bond.transactions,
      instructions: [
        ...bondInstructions(bond),
        "Once the bond is on chain, call request_line again with the same signed consent if that is still within 30 minutes of getting it; otherwise call credit_eligibility again and sign the new one.",
      ],
    };
  }
  return base;
}
