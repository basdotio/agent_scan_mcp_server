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
  "这个值看起来像私钥或助记词。本服务绝不接收私钥或助记词，已拒绝且没有发送到任何地方。" +
  "需要的是 owner 对同意书的签名（0x 开头的签名串）。如果刚才粘贴的确实是私钥或助记词，请把它视为已泄露，尽快把资产转到新钱包。";

/**
 * EIP-712 signature: 65-byte ECDSA, or a longer ERC-1271 blob from a contract
 * wallet; the backend caps it at 2048 bytes (creditLineRequest.go MaxSignatureBytes).
 * Exactly 64 bytes is refused as secret-shaped above (the backend's ECDSA path
 * needs 65 bytes anyway).
 */
export const MAX_SIGNATURE_BYTES = 2048;
const SIGNATURE = new RegExp(`^0x(?:[0-9a-fA-F]{2}){65,${MAX_SIGNATURE_BYTES}}$`);

export function validateSignature(value: string): string {
  if (looksLikeSecret(value)) throw new CreditInputError(SECRET_REFUSED);
  const s = value.trim();
  if (!SIGNATURE.test(s)) {
    throw new CreditInputError(
      "consent_sig 格式不正确：应为 owner 用 EIP-712 签署同意书得到的 0x 开头的十六进制签名。",
    );
  }
  return s;
}
