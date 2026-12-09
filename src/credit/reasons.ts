/**
 * Owner-facing explanations for backend reason codes (`data.reason`), one per
 * code in the backend's reason-code table (credit_line_api.md, creditLineTypes.go).
 * Anything else falls back to a generic message that only shows the code.
 *
 * Wording follows credit spec §10.3 and §10.2 (English: "credit line",
 * "repayment record", "not repaid on time"): no thresholds, quotas or
 * internal grouping.
 */
import { formatUtc } from "./format.js";

export interface ReasonExtras {
  /** `retry_at` (EPOCH_FULL, TRUST_FULL, LINE_OPENED_THIS_EPOCH): start of the next period. */
  retryAt?: number;
  /**
   * The transactions the reason refers to are attached to this result:
   * INVITE_PENDING's `transaction`, NEED_BOND's `bond_transactions`.
   */
  hasTransaction?: boolean;
}

const nextPeriod = (x: ReasonExtras): string =>
  x.retryAt !== undefined ? `The next period starts at ${formatUtc(x.retryAt)}.` : "Apply again in the next period.";

const SEND_BOND =
  "The owner sends the two transactions in bond_transactions in order (approve first, then the bond deposit); " +
  "once they are on chain, sign the consent and call request_line (if the consent has expired, call " +
  "credit_eligibility again first).";

const MESSAGES: Record<string, (x: ReasonExtras) => string> = {
  // eligibility / line checks
  AGENT_NOT_FOUND: () => "Agent not found: there is no such ERC-8004 agent ID on BSC. Check the agent_id.",
  IS_ROOT: () => "This agent ID is a sponsor identity and cannot apply for a credit line.",
  AGENT_DEFAULTED: () =>
    "This agent has a draw that was not repaid on time; it can never get a credit line or borrow again.",
  ALREADY_LINED: () =>
    "This agent already has a credit line; no need to apply again. Use credit_record to see the line and the repayment record.",
  OWNER_DEFAULTED: () =>
    "This agent's owner address has a draw that was not repaid on time; none of its agents can get a credit line or borrow.",
  OWNER_HAS_LINE: () =>
    "One credit line per owner at a time: another agent of this owner already holds a line, or has an application not yet used.",
  OWNER_LIFETIME_LIMIT: () =>
    "This owner has reached the number of agents that can ever hold a credit line; no new agent can apply.",
  LINE_OPENED_THIS_EPOCH: (x) =>
    `This owner already opened a credit line for this agent in the current period. The agent can apply again in the next period. ${nextPeriod(x)}`,
  POOL_PAUSED: () => "BAS Credit is paused for now; try again later. Repaying is not affected by the pause.",
  TREASURY_FULL: () => "No more credit lines can be opened right now; try again later.",
  EPOCH_FULL: (x) => `New credit lines for this period are used up. ${nextPeriod(x)}`,
  TRUST_FULL: (x) =>
    `Bond-free credit lines for this period are used up. You can use the bond lane instead, or apply in the next period. ${nextPeriod(x)}`,
  BLOCKED: () => "This agent or its owner cannot apply for a credit line at this time.",
  BAD_CONSENT: () =>
    "The consent does not match or has expired. Call credit_eligibility again for a new consent and have the owner sign it again.",
  BAD_SIGNATURE: () =>
    "The consent signature is not valid. Make sure the agent's current owner address signed it (a contract wallet " +
    "signs through ERC-1271), then try again.",
  INVITE_PENDING: (x) =>
    x.hasTransaction
      ? "An open-line invitation is already pending; its transaction is attached in transaction. Have the owner send " +
        "that transaction; do not apply again."
      : "An open-line invitation is already pending, but no sendable transaction can be attached this time (it may " +
        "already be used, or belong to another owner). Use credit_record to see whether the line is open, or apply " +
        "again after the invitation expires.",
  RATE_LIMITED: () => "Too many applications; try again later.",
  NEED_BOND: (x) =>
    x.hasTransaction
      ? `This agent needs a bond before a credit line can open: ${SEND_BOND}`
      : "This agent needs a bond before a credit line can open, but the bond transactions were not attached this " +
        "time. Call credit_eligibility again for the two bond transactions (approve first, then the deposit); once " +
        "they are on chain, sign the consent and call request_line.",
  AGENT_ID_USED: () =>
    "This Agent ID has already been used for the bond-free first credit line. Call credit_eligibility again to see the tiers available.",
  INVITES_PAUSED: () => "Credit line invitations are paused for now; try again later.",
  // request / service
  INVALID_REQUEST: () => "The backend rejected the request parameters as invalid; check them and try again.",
  CREDIT_UNAVAILABLE: () => "BAS Credit is temporarily unavailable; try again later.",
  // borrow pre-flight
  NO_LINE: () =>
    "This agent has no BAS Credit treasury line right now. Use credit_eligibility to see whether a line can be opened.",
  OWNER_CHANGED: () =>
    "This agent's NFT has changed hands, so the credit line does not belong to the current holder and cannot be " +
    "drawn on. Use credit_eligibility to check again.",
  LINE_FROZEN: () => "This credit line is frozen: no new draws; what is already drawn is repaid as usual.",
  BOND_MISSING: () =>
    "The bond does not meet the borrowing rules: a bonded line needs the current owner's own bond, and a bond-free " +
    "line must not carry someone else's leftover bond. Sort out the bond, then try again.",
  LOAN_SIZE_OUT_OF_RANGE: () => "The amount of a single draw is outside the allowed range; adjust the amount.",
  TERM_OUT_OF_RANGE: () => "The term is outside the allowed range; adjust term_days.",
  INSUFFICIENT_CAPACITY: () =>
    "Above what can be drawn now (the line minus what is outstanding). Use credit_record to see what is available.",
  INSUFFICIENT_LIQUIDITY: () => "The pool does not have enough funds to lend right now; try again later or draw less.",
  // repay pre-flight
  LOAN_NOT_FOUND: () =>
    "Borrowing not found; check the loan_id (credit_record lists the loan_id of every active borrowing).",
  LOAN_NOT_ACTIVE: () => "This borrowing is already repaid, or was marked not repaid on time; it cannot be repaid again.",
  // delegate / leave pre-flight
  DELEGATE_IS_OWNER: () =>
    "That is the owner's own address: the owner can already borrow and leave, so it does not need to be the " +
    "delegate. Use another wallet the owner controls.",
  DELEGATE_UNCHANGED: () =>
    "The delegate would not change: that address already is the agent's delegate, or there is no delegate to " +
    "remove. Check and try again.",
  LOAN_OPEN: () =>
    "This agent still has outstanding borrowings; repay all of them before leaving the credit line. Use " +
    "credit_record for their loan_id, then request_repay.",
};

export function reasonMessage(reason: string, extras: ReasonExtras = {}): string {
  const make = MESSAGES[reason];
  return make ? make(extras) : `The backend could not complete the request (reason code ${reason}).`;
}

/** Codes this service has a dedicated message for (tests keep this in sync with the backend table). */
export const KNOWN_REASONS = Object.keys(MESSAGES);
