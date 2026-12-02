/**
 * Guard against an agent pasting a wallet secret into a tool argument.
 * This service never accepts keys (credit spec §9.4); if something looks like
 * one we refuse before any network call and never echo or log the value.
 */
import { CreditInputError } from "./errors.js";

const RAW_KEY = /^(0x)?[0-9a-fA-F]{64}$/; // 32-byte private key
const EXTENDED_KEY = /^[xyzt]prv[1-9A-HJ-NP-Za-km-z]{20,}$/; // BIP-32 extended private key
const MNEMONIC = /^[a-z]+(\s+[a-z]+){11,23}$/; // 12–24 lowercase words

export function looksLikeSecret(value: string): boolean {
  const s = value.trim();
  return RAW_KEY.test(s) || EXTENDED_KEY.test(s) || MNEMONIC.test(s);
}

export const SECRET_REFUSED =
  "这个值看起来像私钥或助记词。本服务绝不接收私钥或助记词，已拒绝且没有发送到任何地方。" +
  "需要的是 owner 对同意书的签名（0x 开头的签名串）。如果刚才粘贴的确实是私钥或助记词，请把它视为已泄露，尽快把资产转到新钱包。";

/**
 * EIP-712 signature: 65-byte ECDSA, or a longer ERC-1271 blob from a contract
 * wallet; the backend caps it at 2048 bytes (creditLineRequest.go MaxSignatureBytes).
 */
export const MAX_SIGNATURE_BYTES = 2048;
const SIGNATURE = new RegExp(`^0x(?:[0-9a-fA-F]{2}){64,${MAX_SIGNATURE_BYTES}}$`);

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
