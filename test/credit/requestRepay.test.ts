import { describe, it, expect, afterEach, vi } from "vitest";
import {
  connect,
  ok,
  reject,
  payload,
  allText,
  lastBlock,
  isError,
  recordWithActive,
  nowSec,
  tx,
  DAY,
  ADDR,
  FORBIDDEN_WORDS,
} from "./harness.js";

const REPAY = "GET /agent/api/credit/tx/repay";
const CHECK = "GET /agent/api/credit/check";

const repayQuote = (overrides: Record<string, unknown> = {}) =>
  ok({
    loan_id: "42",
    agent_id: "12345",
    due: "5023333333333333333",
    due_at: nowSec() + 3 * DAY,
    defaultable_at: nowSec() + 6 * DAY,
    txs: [tx(ADDR.token, 80000), tx(ADDR.pool, 350000)],
    ...overrides,
  });

afterEach(() => vi.unstubAllGlobals());

describe("request_repay", () => {
  it("returns the amount due and the approve + repay txs, with a reminder", async () => {
    const dueAt = nowSec() + 3 * DAY;
    const { client, calls } = await connect({
      [REPAY]: () => repayQuote({ due_at: dueAt }),
      [CHECK]: () => recordWithActive(dueAt),
    });

    const res = await client.callTool({ name: "request_repay", arguments: { loan_id: 42 } });
    expect(isError(res)).toBe(false);
    expect(calls[0].path).toBe("/agent/api/credit/tx/repay");
    expect(calls[0].query).toEqual({ loan_id: "42" });
    expect(calls[1].query).toEqual({ agent_id: "12345" });

    const out = payload(res);
    expect(out.ok).toBe(true);
    expect(out.due_u).toBe("5.023333333333333333");
    expect(out.txs).toEqual([
      { to: ADDR.token, data: "0xabcdef01", value: "0", gas: "80000" },
      { to: ADDR.pool, data: "0xabcdef01", value: "0", gas: "350000" },
    ]);
    const text = allText(res);
    expect(text).toContain("一次还清");
    expect(text).toContain("先授权");
    for (const w of FORBIDDEN_WORDS) expect(text).not.toContain(w);
    expect(lastBlock(res)).toContain("将于");
  });

  it("warns that an overdue borrowing can be marked once the grace period ends", async () => {
    const dueAt = nowSec() - DAY;
    const { client } = await connect({
      [REPAY]: () => repayQuote({ due_at: dueAt, defaultable_at: dueAt + 3 * DAY }),
      [CHECK]: () => recordWithActive(dueAt, {
        repayment: { active_loans: 1, principal_out_usd: "5", next_due_at: dueAt, past_due: true },
      }),
    });
    const res = await client.callTool({ name: "request_repay", arguments: { loan_id: "42" } });
    const tail = lastBlock(res);
    expect(tail).toContain("已逾期，宽限期到");
    expect(tail).toContain("标记永久有效");
  });

  it("surfaces a business rejection with a friendly message", async () => {
    const { client, calls } = await connect({ [REPAY]: () => reject("LOAN_NOT_ACTIVE") });
    const res = await client.callTool({ name: "request_repay", arguments: { loan_id: "42" } });
    expect(isError(res)).toBe(false);
    const out = payload(res);
    expect(out.ok).toBe(false);
    expect(out.reason).toBe("LOAN_NOT_ACTIVE");
    expect(out.message).toContain("已结清");
    expect(calls).toHaveLength(1); // no agent_id known → no record lookup
  });

  it("refuses when the backend returns no transactions", async () => {
    const { client } = await connect({
      [REPAY]: () => repayQuote({ txs: [] }),
      [CHECK]: () => recordWithActive(nowSec() + DAY),
    });
    expect(isError(await client.callTool({ name: "request_repay", arguments: { loan_id: "42" } }))).toBe(true);
  });

  it("rejects an invalid loan_id before calling the backend", async () => {
    const { client, calls } = await connect({});
    await expect(
      client.callTool({ name: "request_repay", arguments: { loan_id: "abc" } }),
    ).rejects.toThrow();
    await expect(
      client.callTool({ name: "request_repay", arguments: { loan_id: 0 } }),
    ).rejects.toThrow();
    expect(calls).toHaveLength(0);
  });
});
