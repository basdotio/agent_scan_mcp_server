/**
 * Backend fixtures, rewritten from the examples in the backend's
 * docs/credit_line_api.md and the json tags in server/api/logic/creditline/,
 * plus the fields the backend is adding: `agent_uid` on check records, `gas`
 * on every transaction (approve 100000, bond deposit 350000), and
 * `qualifies_after` on loans items and tx/repay.
 *
 * Transaction calldata is real ABI encoding (checked against `cast calldata`
 * in units.test.ts), so the cross-checks in the mappers really run.
 */
import { CONTRACTS, DAY, ROOT_ID, nowSec, ok, reject } from "./harness.js";

export const AGENT = "12345";
export const LOAN = "7";
export const UID = 4321;

export const U5 = "5000000000000000000";
export const FEE = "23333333333333333";
export const DUE = "5023333333333333333";

/** pool / treasury / token / bond are the pinned deployment (harness CONTRACTS). */
export const ADDR = {
  owner: "0x1111111111111111111111111111111111111111",
  ...CONTRACTS,
  recipient: "0x6666666666666666666666666666666666666666",
  /** Not part of the deployment: what a tampered backend would slip in. */
  attacker: "0x9999999999999999999999999999999999999999",
};

/** Backend routes, as requested under a backend-root base (the harness's); a gateway base maps them in test/backendUrl.test.ts. */
export const PATH = {
  check: "/agent/credit/check",
  loans: "/agent/credit/loans",
  eligibility: "/agent/credit/eligibility",
  line: "/agent/credit/line",
  borrow: "/agent/credit/tx/borrow",
  repay: "/agent/credit/tx/repay",
  delegate: "/agent/credit/tx/delegate",
  leave: "/agent/credit/tx/leave",
};

export const ROUTE = {
  check: `GET ${PATH.check}`,
  loans: `GET ${PATH.loans}`,
  eligibility: `GET ${PATH.eligibility}`,
  line: `POST ${PATH.line}`,
  borrow: `GET ${PATH.borrow}`,
  repay: `GET ${PATH.repay}`,
  delegate: `GET ${PATH.delegate}`,
  leave: `GET ${PATH.leave}`,
};

// ------------------------------------------------------------------ calldata

/** Selectors from `cast sig` (bas-credit-contracts/abi). */
export const SEL = {
  borrow: "0x1a29492b",
  repay: "0x895a7485",
  firstLine: "0x23bbfe96",
  deposit: "0xb6b55f25",
  approve: "0x095ea7b3",
  setDelegate: "0x94dcf2e6",
  leave: "0x67dfd4c9",
};

type Arg = string | number | bigint | boolean;

function word(v: Arg): string {
  if (typeof v === "boolean") return (v ? 1n : 0n).toString(16).padStart(64, "0");
  if (typeof v === "string" && /^0x[0-9a-fA-F]{40}$/.test(v)) return v.slice(2).toLowerCase().padStart(64, "0");
  return BigInt(v).toString(16).padStart(64, "0");
}

/** selector ‖ static words. */
export function encodeCall(selector: string, args: Arg[]): string {
  return selector + args.map(word).join("");
}

function bytesTail(hex: string): string {
  const body = hex.slice(2);
  const padded = body.padEnd(Math.ceil(body.length / 64) * 64, "0");
  return word(body.length / 2) + padded;
}

export interface ConsentMsg {
  agentId: string;
  sponsorId: string;
  owner: string;
  maxPremiumBps: string;
  nonce: string;
  deadline: string;
}

export interface FirstLineArgs {
  agentId?: string;
  amount?: string;
  bonded?: boolean;
  expiry: number;
  consent: ConsentMsg;
  invite?: string;
  consentSig?: string;
}

/** treasury.firstLine(id, amount, bonded, expiry, invite, consent, consentSig). */
export function encodeFirstLine(a: FirstLineArgs): string {
  const invite = a.invite ?? `0x${"aa".repeat(65)}`;
  const sig = a.consentSig ?? `0x${"ab".repeat(65)}`;
  const inviteTail = bytesTail(invite);
  const head = 12 * 32;
  const c = a.consent;
  const words = [
    word(a.agentId ?? AGENT),
    word(a.amount ?? U5),
    word(a.bonded ?? false),
    word(a.expiry),
    word(head),
    word(c.agentId),
    word(c.sponsorId),
    word(c.owner),
    word(c.maxPremiumBps),
    word(c.nonce),
    word(c.deadline),
    word(head + inviteTail.length / 2),
  ];
  return SEL.firstLine + words.join("") + inviteTail + bytesTail(sig);
}

// ------------------------------------------------------------------ transactions

export const tx = (to: string, data: string, gas: number, description = "test transaction") => ({
  chain_id: "56",
  to,
  data,
  value: "0",
  gas,
  description,
});

export const bondTransactions = (agentId = AGENT) => [
  tx(ADDR.token, encodeCall(SEL.approve, [ADDR.bond, U5]), 100000, "Allow the bond contract to take the bond"),
  tx(ADDR.bond, encodeCall(SEL.deposit, [agentId]), 350000, "Deposit the bond (owner only)"),
];

// ------------------------------------------------------------------ eligibility / line

export const consentMessage = (overrides: Partial<ConsentMsg> = {}): ConsentMsg => ({
  agentId: AGENT,
  sponsorId: ROOT_ID,
  owner: ADDR.owner,
  maxPremiumBps: "0",
  nonce: "0",
  deadline: String(nowSec() + 3600),
  ...overrides,
});

export const consentTypedData = (overrides: Partial<ConsentMsg> = {}) => ({
  types: {
    EIP712Domain: [
      { name: "name", type: "string" },
      { name: "version", type: "string" },
      { name: "chainId", type: "uint256" },
      { name: "verifyingContract", type: "address" },
    ],
    Consent: [
      { name: "agentId", type: "uint256" },
      { name: "sponsorId", type: "uint256" },
      { name: "owner", type: "address" },
      { name: "maxPremiumBps", type: "uint256" },
      { name: "nonce", type: "uint256" },
      { name: "deadline", type: "uint256" },
    ],
  },
  primaryType: "Consent",
  domain: { name: "BAS Credit", version: "1", chainId: 56, verifyingContract: ADDR.pool },
  message: consentMessage(overrides),
});

/** The backend lists only the C group (2026-12-22); what the owner can fix is in `missing`. */
const eligibilityChecks = [
  { id: "C-1", status: "pass" },
  { id: "C-2", status: "pass" },
  { id: "C-13", status: "pass" },
  { id: "C-14", status: "pass" },
];

const agentIdTier = { basis: "agent_id", amount: U5, amount_usd: "5", bonded: false };

export const eligibilityReady = (overrides: Record<string, unknown> = {}) =>
  ok({
    agent_id: AGENT,
    status: "ready",
    tier: agentIdTier,
    checks: eligibilityChecks,
    missing: [],
    next_step: "sign_consent",
    notes: [],
    consent: consentTypedData(),
    ...overrides,
  });

export const eligibilityNeedBond = (overrides: Record<string, unknown> = {}) =>
  ok({
    agent_id: AGENT,
    status: "need_bond",
    reason: "NEED_BOND",
    tier: { basis: "bond", amount: U5, amount_usd: "5", bonded: true },
    checks: eligibilityChecks,
    missing: ["NO_AGENT_ID", "ENDPOINT_SILENT"],
    next_step: "deposit_bond",
    notes: ["The bond channel only opens a 5 USDC line; a raise to 25 USDC comes from the repayment record."],
    consent: consentTypedData(),
    bond_transactions: bondTransactions(),
    ...overrides,
  });

/**
 * `status = rejected`: code 1, same structure; `tier` and `consent` are absent
 * (creditLinePublic.go: omitempty, no tier when rejected).
 */
export const eligibilityRejected = (reason: string, nextStep: string, overrides: Record<string, unknown> = {}) =>
  reject(reason, {
    agent_id: AGENT,
    status: "rejected",
    checks: [
      { id: "C-1", status: "pass" },
      { id: "C-4", status: "fail" },
      { id: "C-5", status: "skipped" },
    ],
    missing: [],
    next_step: nextStep,
    notes: [],
    ...overrides,
  });

const lineChecks = [
  { id: "C-9", status: "pass" },
  { id: "C-10", status: "pass" },
  { id: "C-11", status: "pass" },
  { id: "C-12", status: "pass" },
];

export const firstLineTx = (consent: ConsentMsg, expiry: number, overrides: Partial<FirstLineArgs> = {}) =>
  tx(
    ADDR.treasury,
    encodeFirstLine({ expiry, consent, ...overrides }),
    600000,
    "Open the credit line (owner sends, pays gas)",
  );

export const lineReady = (consent: ConsentMsg, expiry: number, overrides: Record<string, unknown> = {}) =>
  ok({
    agent_id: AGENT,
    status: "ready",
    tier: agentIdTier,
    checks: lineChecks,
    missing: [],
    next_step: "send_transaction",
    notes: [],
    invite: { ...agentIdTier, expiry },
    transaction: firstLineTx(consent, expiry),
    ...overrides,
  });

/**
 * Line rejection as served (creditLineIssue.go / creditLinePublic.go): code 1,
 * `status: "rejected"`, no `tier`. NEED_BOND adds only `bond_transactions`,
 * INVITE_PENDING `invite` + `transaction`.
 */
export const lineRejected = (reason: string, nextStep: string, overrides: Record<string, unknown> = {}) =>
  reject(reason, {
    agent_id: AGENT,
    status: "rejected",
    checks: lineChecks,
    missing: [],
    next_step: nextStep,
    notes: [],
    ...overrides,
  });

// ------------------------------------------------------------------ borrow / repay

export interface BorrowCallArgs {
  agentId: string;
  amount: string;
  term: number;
  to: string;
  maxFee: string;
}

export const borrowData = (overrides: Partial<BorrowCallArgs> = {}) => {
  const a = { agentId: AGENT, amount: U5, term: 14 * DAY, to: ADDR.recipient, maxFee: FEE, ...overrides };
  return encodeCall(SEL.borrow, [a.agentId, a.amount, a.term, a.to, a.maxFee]);
};

export const borrowQuote = (overrides: Record<string, unknown> = {}, call: Partial<BorrowCallArgs> = {}) => {
  const now = nowSec();
  return ok({
    agent_id: AGENT,
    principal: U5,
    principal_usd: "5",
    fee: FEE,
    fee_usd: "0.023333333333333333",
    due: DUE,
    due_usd: "5.023333333333333333",
    term_days: 14,
    term_seconds: 14 * DAY,
    due_at: now + 14 * DAY,
    defaultable_at: now + 17 * DAY,
    counts_toward_qualified: true,
    qualifies_after: now + 7 * DAY,
    recommended_min_term_days: 8,
    meets_recommendation: true,
    advice: "Choose a term of at least 8 days and repay after 7 days have passed but before the due time.",
    sender: "owner or delegate",
    transaction: tx(ADDR.pool, borrowData(call), 1000000, "Draw on the line (owner or delegate sends)"),
    ...overrides,
  });
};

export interface RepayCallArgs {
  spender: string;
  approveAmount: string;
  loanId: string;
  agentId: string;
  maxDue: string;
}

export const repayTransactions = (overrides: Partial<RepayCallArgs> = {}) => {
  const a = { spender: ADDR.pool, approveAmount: DUE, loanId: LOAN, agentId: AGENT, maxDue: DUE, ...overrides };
  return [
    tx(ADDR.token, encodeCall(SEL.approve, [a.spender, a.approveAmount]), 100000, "Allow the pool to take the amount due"),
    tx(ADDR.pool, encodeCall(SEL.repay, [a.loanId, a.agentId, a.maxDue]), 450000, "Repay in full (anyone may send)"),
  ];
};

export const repayQuote = (overrides: Record<string, unknown> = {}, call: Partial<RepayCallArgs> = {}) => {
  const now = nowSec();
  return ok({
    loan_id: LOAN,
    agent_id: AGENT,
    due: DUE,
    due_usd: "5.023333333333333333",
    due_at: now + 3 * DAY,
    defaultable_at: now + 6 * DAY,
    qualifies_after: now - 4 * DAY,
    past_due: false,
    in_grace: false,
    markable: false,
    sender: "anyone",
    transactions: repayTransactions(call),
    ...overrides,
  });
};

// ------------------------------------------------------------------ check / loans

export const noRecordData = (agentId = AGENT, uid: number | null = UID) => ({
  agent_id: agentId,
  agent_uid: uid,
  name: "example.ai",
  exists: true,
  has_record: false,
});

export const checkNoRecord = (agentId = AGENT) => ok(noRecordData(agentId));

export const recordData = (overrides: Record<string, unknown> = {}) => ({
  agent_id: AGENT,
  agent_uid: UID,
  name: "example.ai",
  exists: true,
  has_record: true,
  line: {
    amount: U5,
    amount_usd: "5",
    available_usd: "0",
    backer: "treasury",
    bonded: false,
    basis: "agent_id",
    opened_at: 1764500000,
    frozen: false,
    owner: ADDR.owner,
  },
  repayment: {
    loans_repaid: 3,
    qualified: 2,
    on_time: 3,
    late: 0,
    repaid_by_other: 0,
    paid_to_other: 1,
    volume_repaid_usd: "15",
    fees_paid_usd: "0.07",
    active_loans: 1,
    principal_out_usd: "5",
    next_due_at: nowSec() + 5 * DAY,
    past_due: false,
  },
  raise_progress: {
    next_line_usd: "25",
    qualified_needed: 1,
    days_needed: 0,
    seconds_needed: 0,
    blocked_by_late: false,
    blocked_by_budget: false,
    budget_resets_at: null,
  },
  defaulted: false,
  owner_defaulted: false,
  score_onchain: 113,
  enrolled_at: 1764500000,
  evidence: {
    pool: ADDR.pool,
    treasury: ADDR.treasury,
    first_tx: `0x${"aa".repeat(32)}`,
    last_tx: `0x${"bb".repeat(32)}`,
  },
  ...overrides,
});

export const checkRecord = (overrides: Record<string, unknown> = {}) => ok(recordData(overrides));

/** One active item of GET /credit/loans (closed-loan fields null or omitted, as served). */
export const loanItem = (overrides: Record<string, unknown> = {}) => {
  const issued = nowSec() - 2 * DAY;
  return {
    loan_id: LOAN,
    principal: U5,
    principal_usd: "5",
    fee: FEE,
    fee_usd: "0.023333333333333333",
    issued_at: issued,
    due_at: issued + 14 * DAY,
    defaultable_at: issued + 17 * DAY,
    qualifies_after: issued + 7 * DAY,
    status: "active",
    closed_at: null,
    qualified: null,
    to_relation: "other",
    borrow_tx: `0x${"cc".repeat(32)}`,
    close_tx: null,
    ...overrides,
  };
};

export const loansPage = (items: unknown[], total = items.length) => ok({ total, items });
export const noLoans = () => loansPage([]);

// ------------------------------------------------------------------ delegate / leave

/** A hot wallet the owner names as delegate, and the one it replaces. */
export const DELEGATE = "0x7777777777777777777777777777777777777777";
export const OLD_DELEGATE = "0x8888888888888888888888888888888888888888";
export const ZERO = "0x0000000000000000000000000000000000000000";

const poolTx = (data: string, gas: number) => ({ chain_id: "56", to: ADDR.pool, data, value: "0", gas, description: "x" });

export const delegateData = (agentId = AGENT, delegate = DELEGATE) => encodeCall(SEL.setDelegate, [agentId, delegate]);

/** GET /credit/tx/delegate (creditLineController.go DelegateQuote). */
export const delegateQuote = (overrides: Record<string, unknown> = {}, call: { agentId?: string; delegate?: string } = {}) => {
  const delegate = call.delegate ?? DELEGATE;
  return ok({
    agent_id: AGENT,
    owner: ADDR.owner,
    current_delegate: "",
    delegate,
    clears: delegate === ZERO,
    sender: "owner",
    transaction: poolTx(delegateData(call.agentId ?? AGENT, delegate), 150000),
    ...overrides,
  });
};

export const leaveData = (agentId = AGENT) => encodeCall(SEL.leave, [agentId]);

/** GET /credit/tx/leave (creditLineController.go LeaveQuote). */
export const leaveQuote = (overrides: Record<string, unknown> = {}, call: { agentId?: string; gas?: number } = {}) =>
  ok({
    agent_id: AGENT,
    owner: ADDR.owner,
    delegate: "",
    sponsor_id: ROOT_ID,
    bas_line: true,
    line: U5,
    line_usd: "5",
    frozen: false,
    bond: { depositor: ADDR.owner, amount: U5, amount_usd: "5", releasable_after: nowSec() - DAY },
    sender: "owner or delegate",
    transaction: poolTx(leaveData(call.agentId ?? AGENT), call.gas ?? 600000),
    ...overrides,
  });
