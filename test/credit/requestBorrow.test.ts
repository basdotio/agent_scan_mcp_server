import { describe, it, expect, afterEach, vi } from "vitest";
import {
  connect,
  ok,
  reject,
  payload,
  allText,
  lastBlock,
  isError,
  noRecord,
  recordWithActive,
  nowSec,
  tx,
  DAY,
  ADDR,
  FORBIDDEN_WORDS,
} from "./harness.js";

const BORROW = "GET /agent/api/credit/tx/borrow";
const CHECK = "GET /agent/api/credit/check";

const quote = (overrides: Record<string, unknown> = {}) => {
  const issued = nowSec();
  return ok({
    agent_id: "12345",
    amount: "5000000000000000000",
    fee: "23333333333333333",
    term_days: 14,
    due_at: issued + 14 * DAY,
    defaultable_at: issued + 17 * DAY,
    qualifies: true,
    to: ADDR.recipient,
    tx: tx(ADDR.pool, 1000000),
    ...overrides,
  });
};

const args = (overrides: Record<string, unknown> = {}) => ({
  agent_id: "12345",
  amount: "5",
  term_days: 14,
  to: ADDR.recipient,
  ...overrides,
});

afterEach(() => vi.unstubAllGlobals());

describe("request_borrow", () => {
  it("returns the quote and the unsigned borrow tx, amount sent in smallest units", async () => {
    const { client, calls } = await connect({ [BORROW]: () => quote(), [CHECK]: () => noRecord() });

    const res = await client.callTool({ name: "request_borrow", arguments: args() });
    expect(isError(res)).toBe(false);
    expect(calls[0].path).toBe("/agent/api/credit/tx/borrow");
    expect(calls[0].query).toEqual({
      agent_id: "12345",
      amount: "5000000000000000000",
      term_days: "14",
      to: ADDR.recipient,
    });

    const out = payload(res);
    expect(out.ok).toBe(true);
    expect(out.quote.amount_u).toBe("5");
    expect(out.quote.fee_u).toBe("0.023333333333333333");
    expect(out.quote.qualifies).toBe(true);
    expect(out.tx).toEqual({ to: ADDR.pool, data: "0xabcdef01", value: "0", gas: "1000000" });

    const text = allText(res);
    expect(text).toContain(ADDR.recipient); // owner must see where the money goes
    expect(text).toContain("提前还也收全额费用");
    expect(text).toContain("未按期归还");
    for (const w of FORBIDDEN_WORDS) expect(text).not.toContain(w);
  });

  it("surfaces a business rejection with a friendly message", async () => {
    const { client } = await connect({
      [BORROW]: () => reject("INSUFFICIENT_CAPACITY"),
      [CHECK]: () => noRecord(),
    });
    const res = await client.callTool({ name: "request_borrow", arguments: args() });
    expect(isError(res)).toBe(false);
    const out = payload(res);
    expect(out.ok).toBe(false);
    expect(out.reason).toBe("INSUFFICIENT_CAPACITY");
    expect(out.message).toContain("可借额度");
  });

  it("an unknown reason code still yields a safe, generic message", async () => {
    const { client } = await connect({
      [BORROW]: () => reject("SOMETHING_NEW"),
      [CHECK]: () => noRecord(),
    });
    const res = await client.callTool({ name: "request_borrow", arguments: args() });
    const out = payload(res);
    expect(out.reason).toBe("SOMETHING_NEW");
    expect(out.message).toContain("SOMETHING_NEW");
  });

  it("advises at least 8 days when the term is short", async () => {
    const { client } = await connect({
      [BORROW]: () => quote({ term_days: 3, qualifies: false }),
      [CHECK]: () => noRecord(),
    });
    const res = await client.callTool({ name: "request_borrow", arguments: args({ term_days: 3 }) });
    expect(allText(res)).toContain("至少 8 天");
  });

  it("reminds about other active borrowings at the end", async () => {
    const { client } = await connect({
      [BORROW]: () => quote(),
      [CHECK]: () => recordWithActive(nowSec() + 4 * DAY),
    });
    const res = await client.callTool({ name: "request_borrow", arguments: args() });
    expect(lastBlock(res)).toContain("有 1 笔在借（5 U），将于");
  });

  it("refuses a quote whose amount or recipient differs from the request", async () => {
    const { client } = await connect({
      [BORROW]: () => quote({ to: "0x9999999999999999999999999999999999999999" }),
      [CHECK]: () => noRecord(),
    });
    const res = await client.callTool({ name: "request_borrow", arguments: args() });
    expect(isError(res)).toBe(true);

    const { client: c2 } = await connect({
      [BORROW]: () => quote({ amount: "25000000000000000000" }),
      [CHECK]: () => noRecord(),
    });
    expect(isError(await c2.callTool({ name: "request_borrow", arguments: args() }))).toBe(true);
  });

  it("refuses a tx that would send BNB (value must be 0)", async () => {
    const { client } = await connect({
      [BORROW]: () => quote({ tx: { ...tx(ADDR.pool, 1000000), value: "1" } }),
      [CHECK]: () => noRecord(),
    });
    expect(isError(await client.callTool({ name: "request_borrow", arguments: args() }))).toBe(true);
  });

  it("validates inputs before calling the backend", async () => {
    const { client, calls } = await connect({});
    const bad = [
      args({ to: "0x" + "1f".repeat(32) }), // a 32-byte value (key-shaped) is not an address
      args({ amount: "-1" }),
      args({ amount: "1e3" }),
      args({ amount: "0.0000000000000000001" }), // more than 18 decimals
      args({ term_days: 0 }),
    ];
    for (const a of bad) {
      await expect(client.callTool({ name: "request_borrow", arguments: a })).rejects.toThrow();
    }
    const zero = await client.callTool({ name: "request_borrow", arguments: args({ amount: "0" }) });
    expect(isError(zero)).toBe(true);
    expect(calls).toHaveLength(0);
  });
});
