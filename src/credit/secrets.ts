/**
 * Guard against an agent pasting a wallet secret into a tool argument.
 * This service never accepts keys (credit spec §9.4); if something looks like
 * one we refuse before any network call and never echo or log the value.
 */
import { CreditInputError } from "./errors.js";

/** 32-byte private key, or 64 bytes (BIP-39 seed as hex, ed25519 secret+public keypair); `0x` / `0X` optional. */
const RAW_KEY = /^(?:0[xX])?(?:[0-9a-fA-F]{64}|[0-9a-fA-F]{128})$/;
const EXTENDED_KEY = /^[xyzt]prv[1-9A-HJ-NP-Za-km-z]{20,}$/; // BIP-32 extended private key
/** Mnemonic words, separated by whitespace (incl. newlines), commas or semicolons (ASCII or CJK). */
const WORD_SEPARATORS = /[\s,;，；、]+/;
const MIN_WORDS = 12;
const MAX_WORDS = 24;

function looksLikeMnemonic(s: string): boolean {
  const words = s.toLowerCase().split(WORD_SEPARATORS).filter((w) => w !== "");
  return words.length >= MIN_WORDS && words.length <= MAX_WORDS && words.every((w) => /^[a-z]+$/.test(w));
}

/** Pure check: never logs or returns the value. */
export function looksLikeSecret(value: string): boolean {
  const s = value.trim().replace(/^["'`]+|["'`]+$/g, "");
  return RAW_KEY.test(s) || EXTENDED_KEY.test(s) || looksLikeMnemonic(s);
}

export const SECRET_REFUSED =
  "This value looks like a private key or a seed phrase. This service never accepts private keys or seed " +
  "phrases; it was refused and not sent anywhere. What is needed is the owner's signature over the consent. If " +
  "what you pasted really is a private key or seed phrase, treat it as leaked and move the assets to a new wallet " +
  "as soon as possible.";

/**
 * EIP-712 signature: 65-byte ECDSA, or a longer ERC-1271 blob from a contract
 * wallet; the backend caps it at 2048 bytes (creditLineRequest.go MaxSignatureBytes).
 *
 * Binance Agentic Wallet (`baw sign-message execute --json`, binance-skills-hub
 * binance-agentic-wallet/references/external-sign.md) returns `signature` as hex WITHOUT
 * 0x and the recovery id apart, in `signatureRecovery` (example "01", i.e. 0/1); the
 * docs elide whether `signature` is 64 (r‖s) or 65 (r‖s‖v) bytes. The pool verifies with
 * OZ ECDSA: 65 bytes, v 27 or 28, low s. So:
 *   - 0x is optional;
 *   - with a recovery id, a 64-byte r‖s gets v = 27 + id appended, and a 65-byte
 *     signature has its v (0/1 or 27/28) normalized to 27/28 and checked against the id;
 *   - without one, the bytes are never changed (a contract wallet's ERC-1271 signature
 *     may legitimately end in 0 or 1).
 * s is never touched (the backend refuses high s). Not yet verified with a real Agentic Wallet.
 */
export const MAX_SIGNATURE_BYTES = 2048;
const HEX_BYTES = /^(?:[0-9a-fA-F]{2})+$/;
const ECDSA_RS_BYTES = 64;
const ECDSA_BYTES = 65;

/** signatureRecovery spellings → recovery id 0/1: hex 00/01/1b/1c (0x optional) or decimal 0/1/27/28. */
const RECOVERY_IDS: Record<string, number> = {
  "0": 0, "00": 0, "27": 0, "1b": 0, "0x0": 0, "0x00": 0, "0x1b": 0,
  "1": 1, "01": 1, "28": 1, "1c": 1, "0x1": 1, "0x01": 1, "0x1c": 1,
};

const BAD_SIGNATURE =
  "consent_sig is not a valid signature: expected the owner's EIP-712 signature over the consent as hex " +
  "(0x optional), 65 bytes for a normal wallet, or longer for a contract wallet.";

function recoveryId(raw: string): number {
  const id = RECOVERY_IDS[raw.trim().toLowerCase()];
  if (id === undefined) {
    throw new CreditInputError(
      'consent_sig_recovery must be the recovery id of the signature: 0 or 1 (as "00"/"01", or 27/28 / "1b"/"1c"), ' +
        "e.g. the signatureRecovery field of baw sign-message execute --json.",
    );
  }
  return id;
}

/** 0x-prefixed signature for the backend; see the rules above. */
export function validateSignature(value: string, recovery?: string): string {
  const hex = value.trim().replace(/^0[xX]/, "");
  // A 64-byte hex is also the shape of a BIP-39 seed or an ed25519 keypair; it is taken as a
  // signature (r‖s) only together with a recovery id, as baw returns them. Everything else
  // secret-shaped (32-byte key, extended key, mnemonic) is refused either way.
  const rsWithRecovery = recovery !== undefined && hex.length === 2 * ECDSA_RS_BYTES && HEX_BYTES.test(hex);
  if (!rsWithRecovery && looksLikeSecret(value)) throw new CreditInputError(SECRET_REFUSED);
  if (!HEX_BYTES.test(hex) || hex.length / 2 > MAX_SIGNATURE_BYTES) throw new CreditInputError(BAD_SIGNATURE);
  const bytes = hex.length / 2;
  if (recovery === undefined) {
    if (bytes < ECDSA_BYTES) throw new CreditInputError(BAD_SIGNATURE);
    return `0x${hex}`;
  }
  const v = 27 + recoveryId(recovery);
  if (bytes === ECDSA_RS_BYTES) return `0x${hex}${v.toString(16)}`;
  if (bytes !== ECDSA_BYTES) {
    throw new CreditInputError(
      `consent_sig_recovery only applies to an ECDSA signature of 64 or 65 bytes; this one is ${bytes} bytes. ` +
        "Leave consent_sig_recovery out for a contract wallet's signature.",
    );
  }
  const own = Number.parseInt(hex.slice(-2), 16);
  const ownV = own < 2 ? own + 27 : own;
  if (ownV !== 27 && ownV !== 28) throw new CreditInputError(BAD_SIGNATURE);
  if (ownV !== v) {
    throw new CreditInputError(
      "consent_sig and consent_sig_recovery disagree: the signature's last byte says a different recovery id. " +
        "Pass the signature and signatureRecovery from the same baw sign-message result.",
    );
  }
  return `0x${hex.slice(0, -2)}${v.toString(16)}`;
}
