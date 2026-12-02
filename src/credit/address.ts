/**
 * EIP-55 mixed-case checksums. An address written all lower case or all upper
 * case claims no checksum and passes; mixed case must be exactly the checksum
 * (a typo in a hand-copied address is then caught before it is used).
 */
import { keccak256Hex } from "./keccak.js";

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

/** EIP-55 form of a 0x-prefixed 20-byte address (any case in). */
export function toChecksumAddress(address: string): string {
  const hex = address.slice(2).toLowerCase();
  const hash = keccak256Hex(new TextEncoder().encode(hex));
  const chars = Array.from(hex, (c, i) => (/[a-f]/.test(c) && parseInt(hash[i], 16) >= 8 ? c.toUpperCase() : c));
  return `0x${chars.join("")}`;
}

/** True for a well-formed address that is all lower case, all upper case, or correctly checksummed. */
export function isChecksumValid(address: string): boolean {
  if (!ADDRESS.test(address)) return false;
  const body = address.slice(2);
  if (body === body.toLowerCase() || body === body.toUpperCase()) return true;
  return toChecksumAddress(address) === address;
}

export const isZeroAddress = (address: string): boolean => /^0x0{40}$/i.test(address);
