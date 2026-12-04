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
export function issuePaths(error: { issues: Array<{ path: Array<string | number>; code: string }> }): string {
  return error.issues.map((i) => `${i.path.join(".") || "(root)"}:${i.code}`).join(", ");
}

export const UPSTREAM_DATA_REFUSED =
  "后端返回的数据不符合预期，为安全起见没有返回。请稍后重试；如果持续出现请联系我们。";

export const UPSTREAM_TX_REFUSED =
  "后端返回的交易数据不符合预期，为安全起见没有返回给 owner。请稍后重试；如果持续出现请联系我们。";
