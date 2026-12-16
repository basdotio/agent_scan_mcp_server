/**
 * This service's own ceilings on a single loan, independent of the backend
 * (CreditSettings: AGENT_SCAN_CREDIT_MAX_PRINCIPAL, AGENT_SCAN_CREDIT_MAX_FEE_BPS).
 *
 * request_borrow and request_repay apply the same pair to the same loan: the
 * borrow's maxFee caps the fee the pool records, and that fee is what the
 * repay is later checked against. One pair keeps "anything this service
 * helped borrow, it will also help repay" true by construction.
 */
import type { CreditSettings } from "../config.js";
import { formatU } from "./amount.js";

export interface CreditCaps {
  /** Largest principal, smallest units. */
  maxPrincipal: string;
  /** Largest fee in basis points of the principal (500 = 5%). */
  maxFeeBps: number;
}

const BPS = 10_000n;

export const capsOf = ({ maxPrincipal, maxFeeBps }: CreditSettings): CreditCaps => ({ maxPrincipal, maxFeeBps });

export const overPrincipalCap = (principal: bigint, caps: CreditCaps): boolean => principal > BigInt(caps.maxPrincipal);

/** fee / principal > maxFeeBps / 10000, in exact integer arithmetic. */
export const overFeeCap = (principal: bigint, fee: bigint, caps: CreditCaps): boolean =>
  fee * BPS > principal * BigInt(caps.maxFeeBps);

/** "25 USDC" */
export const principalCapText = (caps: CreditCaps): string => `${formatU(caps.maxPrincipal)} USDC`;

/** "5%" */
export const feeCapText = (caps: CreditCaps): string => `${caps.maxFeeBps / 100}%`;
