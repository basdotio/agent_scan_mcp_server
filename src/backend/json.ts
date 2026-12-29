/**
 * JSON.parse that keeps large integers exact. The backend sends uint64 ids
 * (e.g. a job's `job_id`) as JSON numbers; past 2^53 JSON.parse silently rounds
 * them to a different id. Those integers, and only those, come back as decimal
 * strings instead.
 */

/** A string literal (skipped), or a number: integer part, then any fraction / exponent. */
const STRING_OR_NUMBER = /"[^"\\]*(?:\\.[^"\\]*)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;
const INTEGER = /^-?\d{16,}$/;
/** Quick test: 2^53 has 16 digits, so nothing shorter can have been rounded. */
const MAYBE_LARGE = /\d{16}/;

function quoteIfLarge(token: string): string {
  return INTEGER.test(token) && !Number.isSafeInteger(Number(token)) ? `"${token}"` : token;
}

export function parseJsonExact(text: string): unknown {
  const parsed: unknown = JSON.parse(text); // rejects malformed input before the rewrite below
  return MAYBE_LARGE.test(text) ? JSON.parse(text.replace(STRING_OR_NUMBER, quoteIfLarge)) : parsed;
}
