/** $U amount helpers. $U has 18 decimals (credit spec §2); amounts travel as smallest-unit strings. */
import { CreditInputError } from "./errors.js";

export const U_DECIMALS = 18;
const SCALE = 10n ** BigInt(U_DECIMALS);

/** Plain decimal, at most 18 fractional digits; no sign, no exponent. */
export const U_AMOUNT_PATTERN = /^\d{1,30}(\.\d{1,18})?$/;

/** "5" | 5 | "0.5" → smallest units. Throws CreditInputError on anything else. */
export function parseUAmount(input: string | number): bigint {
  const s = String(input).trim();
  if (!U_AMOUNT_PATTERN.test(s)) {
    throw new CreditInputError(
      "金额格式不正确：请用 U 为单位的普通小数（例如 5 或 12.5），最多 18 位小数。",
    );
  }
  const [whole, frac = ""] = s.split(".");
  return BigInt(whole) * SCALE + BigInt(frac.padEnd(U_DECIMALS, "0"));
}

/** Smallest units (string | safe integer | bigint) → "5.5". Undefined if not an amount. */
export function formatU(minUnits: unknown): string | undefined {
  const units = toBigInt(minUnits);
  if (units === undefined) return undefined;
  const whole = units / SCALE;
  const frac = (units % SCALE).toString().padStart(U_DECIMALS, "0").replace(/0+$/, "");
  return frac === "" ? whole.toString() : `${whole}.${frac}`;
}

/**
 * A plain decimal amount from the backend (e.g. `_usd` fields), or undefined.
 * Only digits and one dot survive, so it is safe to put into owner-facing text.
 */
export function optDecimal(v: unknown): string | undefined {
  const s = typeof v === "number" && Number.isFinite(v) && v >= 0 ? String(v) : v;
  return typeof s === "string" && /^\d{1,30}(\.\d{1,30})?$/.test(s) ? s : undefined;
}

/**
 * A `_usd` decimal as $U smallest units (1 U = 1 USD), so it can be compared
 * with the amount it describes. Undefined when it has more precision than $U.
 */
export function usdToUnits(usd: string): bigint | undefined {
  const [whole, frac = ""] = usd.split(".");
  const digits = frac.replace(/0+$/, "");
  return digits.length > U_DECIMALS ? undefined : BigInt(whole) * SCALE + BigInt(digits.padEnd(U_DECIMALS, "0"));
}

/** Smallest units as a canonical decimal string, or undefined. */
export function toUnitString(v: unknown): string | undefined {
  return toBigInt(v)?.toString();
}

/** Sum of smallest-unit amounts as a decimal string; undefined if any is not an amount. */
export function sumUnits(...values: unknown[]): string | undefined {
  const parts = values.map(toBigInt);
  return parts.every((p): p is bigint => p !== undefined)
    ? parts.reduce((a, b) => a + b, 0n).toString()
    : undefined;
}

function toBigInt(v: unknown): bigint | undefined {
  if (typeof v === "bigint") return v >= 0n ? v : undefined;
  if (typeof v === "number") {
    return Number.isSafeInteger(v) && v >= 0 ? BigInt(v) : undefined;
  }
  if (typeof v === "string" && /^\d{1,78}$/.test(v)) return BigInt(v);
  return undefined;
}
