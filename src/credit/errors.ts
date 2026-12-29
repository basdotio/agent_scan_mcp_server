/**
 * Errors thrown from credit tool handlers. The MCP SDK turns a thrown error
 * into an `isError` result whose text is `error.message`, so messages here are
 * written for the owner (Chinese, spec §10.3 wording) and never echo secrets.
 */

/** Something in the input the owner/agent can fix. */
export class CreditInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CreditInputError";
  }
}

/**
 * The backend returned something we refuse to pass on (malformed transaction,
 * quote that does not match the request, consent asking for a premium, ...).
 * `detail` is logged server-side only.
 */
export class CreditUpstreamError extends Error {
  constructor(message: string, detail: string) {
    super(message);
    this.name = "CreditUpstreamError";
    console.error(`[credit] refused upstream data: ${detail}`);
  }
}

/** Compact, value-free summary of a zod failure for server logs. */
export function issuePaths(error: { issues: Array<{ path: PropertyKey[]; code: string }> }): string {
  return error.issues.map((i) => `${i.path.map(String).join(".") || "(root)"}:${i.code}`).join(", ");
}

export const UPSTREAM_DATA_REFUSED =
  "The data the backend returned is not as expected, so for safety nothing was returned. Try again later; if it " +
  "keeps happening, contact us.";

export const UPSTREAM_TX_REFUSED =
  "The transaction data the backend returned is not as expected, so for safety it was not passed on to the " +
  "owner. Try again later; if it keeps happening, contact us.";
