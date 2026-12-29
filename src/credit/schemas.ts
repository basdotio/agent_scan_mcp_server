/** zod input fragments for the credit tools (credit spec §9.3 parameters). */
import { z } from "zod";
import { EvmAddress } from "../schemas.js";
import { isChecksumValid, isZeroAddress } from "./address.js";
import { U_AMOUNT_PATTERN } from "./amount.js";

/**
 * 20-byte address; mixed case must be a correct EIP-55 checksum (all lower or
 * all upper case claims none and passes).
 */
export const ChecksummedAddress = EvmAddress.refine(
  isChecksumValid,
  "bad EIP-55 checksum: copy the address exactly, or write it all in lower case",
);

/** Where borrowed USDC is sent: any address but the zero address (the tokens would be burned). The pool
 *  itself is refused by request_borrow against the configured deployment (the pool reverts InvalidParams). */
export const Recipient = ChecksummedAddress.refine((a) => !isZeroAddress(a), "the zero address cannot receive USDC");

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

/**
 * Amount in whole USDC as a decimal string (≤ 18 fractional digits); converted
 * to smallest units before sending. JSON numbers are refused: they may have
 * lost precision before reaching us.
 */
export const UAmountInput = z
  .string()
  .trim()
  .regex(U_AMOUNT_PATTERN, 'expected an amount in USDC as a decimal string, e.g. "5" or "12.5"');

/** Whole days; the pool enforces its own min/max term. */
export const TermDays = z.number().int().min(1).max(365);

/**
 * The `message` of the EIP-712 Consent the owner signed (credit_line_api.md
 * `POST /credit/line`; numbers as strings or JSON numbers).
 * Strict: unknown fields are rejected, so nothing else can ride along.
 */
export const ConsentMessage = z
  .object({
    agentId: UintString,
    sponsorId: UintString,
    owner: ChecksummedAddress,
    maxPremiumBps: UintString,
    nonce: UintString,
    deadline: UintString,
  })
  .strict();

export type ConsentMessageInput = z.infer<typeof ConsentMessage>;

const TypedField = z.object({ name: z.string().max(64), type: z.string().max(64) }).strict();

/**
 * The whole EIP-712 object credit_eligibility returned. The backend also
 * accepts it (it uses `message`); we forward only the message.
 */
export const ConsentTypedDataInput = z
  .object({
    types: z.record(z.string(), z.array(TypedField).max(16)),
    primaryType: z.literal("Consent"),
    domain: z
      .object({
        name: z.string().max(64),
        version: z.string().max(16),
        chainId: z.union([z.number().int().positive(), z.string().regex(/^\d{1,12}$/)]),
        verifyingContract: ChecksummedAddress,
      })
      .strict(),
    message: ConsentMessage,
  })
  .strict();

/** Either form; normalize with `consentMessageOf`. */
export const ConsentInput = z.union([ConsentMessage, ConsentTypedDataInput]);

export type ConsentInputValue = z.infer<typeof ConsentInput>;

export function consentMessageOf(consent: ConsentInputValue): ConsentMessageInput {
  return "message" in consent ? consent.message : consent;
}
