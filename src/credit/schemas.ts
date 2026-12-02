/** zod input fragments for the credit tools (credit spec §9.3 parameters). */
import { z } from "zod";
import { EvmAddress } from "../schemas.js";
import { U_AMOUNT_PATTERN } from "./amount.js";

/** uint256 as a decimal string (numbers within the safe range are accepted). */
export const UintString = z
  .union([
    z.string().trim().regex(/^\d{1,78}$/, "expected a non-negative decimal integer"),
    z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  ])
  .transform((v) => String(v));

/** Pool loan number; ids start at 1 (spec §5.2). */
export const LoanId = z
  .union([
    z.string().trim().regex(/^[1-9]\d{0,77}$/, "expected a positive decimal integer"),
    z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  ])
  .transform((v) => String(v));

/** SPACE ID `.ai` name, e.g. "example.ai". */
export const DotAiName = z
  .string()
  .trim()
  .max(100)
  .regex(/^[^\s/?#&=%]{1,96}\.ai$/i, "expected a .ai name, e.g. example.ai");

/** Amount in whole U (decimal, ≤ 18 fractional digits). Converted to smallest units before sending. */
export const UAmountInput = z.union([
  z.string().trim().regex(U_AMOUNT_PATTERN, "expected an amount in U, e.g. 5 or 12.5"),
  z.number().positive().max(1e12),
]);

/** Whole days; the pool enforces its own min/max term. */
export const TermDays = z.number().int().min(1).max(365);

/**
 * The `message` of the EIP-712 Consent the owner signed (spec F-1 step 3).
 * Strict: unknown fields are rejected, so nothing else can ride along.
 */
export const ConsentMessage = z
  .object({
    agentId: UintString,
    sponsorId: UintString,
    owner: EvmAddress,
    maxPremiumBps: UintString,
    nonce: UintString,
    deadline: UintString,
  })
  .strict();

export type ConsentMessageInput = z.infer<typeof ConsentMessage>;
