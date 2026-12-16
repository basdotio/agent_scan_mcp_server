/**
 * Cross-checks between what we asked the backend for and what it answered,
 * for anything that ends in a transaction the owner will send. On any
 * mismatch nothing is returned (fail closed); details go to the server log.
 */
import { usdToUnits } from "./amount.js";
import { CreditUpstreamError, UPSTREAM_DATA_REFUSED } from "./errors.js";

export const QUOTE_MISMATCH =
  "The quote or transaction the backend returned does not match the request, so for safety no transaction was " +
  "returned. Call again; if it keeps happening, contact us.";

/** `got` must be present and equal to `want`. */
export function requireSame(field: string, got: string | undefined, want: string): void {
  if (got !== want) {
    throw new CreditUpstreamError(QUOTE_MISMATCH, `${field}: got ${got ?? "(missing)"}, want ${want}`);
  }
}

/** A field the contract always sends; refuse the answer without it. */
export function requirePresent<T>(field: string, value: T | undefined): T {
  if (value === undefined) {
    throw new CreditUpstreamError(QUOTE_MISMATCH, `${field}: missing or malformed`);
  }
  return value;
}

/** `requireSame` for addresses, case-insensitive (checksum vs lower case). */
export function requireSameAddress(field: string, got: string | undefined, want: string): void {
  requireSame(field, got?.toLowerCase(), want.toLowerCase());
}

/** A `_usd` amount (from optDecimal) must describe exactly `units` smallest units of USDC. */
export function requireUsdOf(field: string, usd: string, units: string): void {
  if (usdToUnits(usd) !== BigInt(units)) {
    throw new CreditUpstreamError(UPSTREAM_DATA_REFUSED, `${field}: ${usd} does not match ${units} units`);
  }
}

/** Refuse a transaction whose calldata is not the call we expect. */
export function requireDecoded<T>(what: string, decoded: T | undefined): T {
  if (decoded === undefined) {
    throw new CreditUpstreamError(QUOTE_MISMATCH, `${what}: calldata is not the expected call`);
  }
  return decoded;
}
