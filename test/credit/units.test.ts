/** Unit tests for the small credit helpers (amounts, pending tx, reminders, client outcome). */
import { describe, it, expect, afterEach, vi } from "vitest";
import { parseUAmount, formatU } from "../../src/credit/amount.js";
import { toPendingTx, toPendingTxList } from "../../src/credit/pendingTx.js";
import { buildReminders, type LoanStatus } from "../../src/credit/reminders.js";
import { optTimestamp } from "../../src/credit/format.js";
import { BackendClient } from "../../src/backend/client.js";
import { API_BASE, DAY, FORBIDDEN_WORDS, ADDR } from "./harness.js";

describe("amount", () => {
  it("parses U into smallest units and formats back", () => {
    expect(parseUAmount("5")).toBe(5_000_000_000_000_000_000n);
    expect(parseUAmount("0.5")).toBe(500_000_000_000_000_000n);
    expect(parseUAmount(25)).toBe(25_000_000_000_000_000_000n);
    expect(formatU("23333333333333333")).toBe("0.023333333333333333");
    expect(formatU("5000000000000000000")).toBe("5");
    expect(formatU("5500000000000000000")).toBe("5.5");
  });

  it("rejects malformed amounts", () => {
    expect(() => parseUAmount("1e3")).toThrow();
    expect(() => parseUAmount("-1")).toThrow();
    expect(() => parseUAmount("0.0000000000000000001")).toThrow();
    expect(formatU("not-a-number")).toBeUndefined();
  });
});

describe("pending tx", () => {
  const good = { to: ADDR.pool, data: "0xabcdef01", value: "0", gas: 1000000 };

  it("normalizes a valid tx and drops unknown fields", () => {
    expect(toPendingTx({ ...good, from: ADDR.owner, nonce: 3 })).toEqual({
      to: ADDR.pool,
      data: "0xabcdef01",
      value: "0",
      gas: "1000000",
    });
    expect(toPendingTx({ ...good, value: "0x0", chain_id: 97 })).toMatchObject({ value: "0", chain_id: 97 });
  });

  it("rejects anything that is not a plain unsigned call with zero value", () => {
    expect(() => toPendingTx({ ...good, to: "0x12" })).toThrow();
    expect(() => toPendingTx({ ...good, data: "0x" })).toThrow();
    expect(() => toPendingTx({ ...good, data: "0xabc" })).toThrow();
    expect(() => toPendingTx({ ...good, value: "1" })).toThrow();
    expect(() => toPendingTx({ ...good, gas: 0 })).toThrow();
    expect(() => toPendingTx({ ...good, gas: undefined })).toThrow();
    expect(() => toPendingTxList([])).toThrow();
    expect(() => toPendingTxList("nope")).toThrow();
  });
});

describe("timestamps from the backend", () => {
  it("ignores values that are not plausible unix seconds (they would break Date)", () => {
    expect(optTimestamp(1765000000)).toBe(1765000000);
    expect(optTimestamp("1765000000")).toBe(1765000000);
    expect(optTimestamp(1e13)).toBeUndefined();
    expect(optTimestamp(-1)).toBeUndefined();
    expect(optTimestamp(1.5)).toBeUndefined();
    expect(optTimestamp("soon")).toBeUndefined();
  });
});

describe("reminders (spec §9.4)", () => {
  const now = 1_800_000_000;
  const base: LoanStatus = { count: 0, loans: [], pastDue: false };

  it("nothing to say when there is no active borrowing", () => {
    expect(buildReminders(base, now)).toEqual([]);
  });

  it("per-borrowing: due, overdue within grace, grace over", () => {
    const lines = buildReminders(
      {
        ...base,
        count: 3,
        loans: [
          { loanId: "1", amountU: "5", dueAt: now + 2 * DAY, defaultableAt: now + 5 * DAY },
          { loanId: "2", amountU: "5", dueAt: now - DAY, defaultableAt: now + 2 * DAY },
          { loanId: "3", amountU: "5", dueAt: now - 5 * DAY, defaultableAt: now - 2 * DAY },
        ],
      },
      now,
    );
    expect(lines[0]).toBe("第 1 笔 5 U 将于 2027-01-17 08:00 UTC 到期");
    expect(lines[1]).toBe(
      "第 2 笔 5 U 已逾期，宽限期到 2027-01-17 08:00 UTC，之后任何人可将其标记为未按期归还，标记永久有效",
    );
    expect(lines[2]).toContain("宽限期已于");
    expect(lines[2]).toContain("现在任何人都可将其标记为未按期归还");
  });

  it("aggregate fallback when only the summary fields are known", () => {
    expect(buildReminders({ ...base, count: 2, principalOutU: "10", nextDueAt: now + DAY }, now)).toEqual([
      "有 2 笔在借（合计 10 U），最近一笔将于 2027-01-16 08:00 UTC 到期",
    ]);
    const overdue = buildReminders({ ...base, count: 1, principalOutU: "5", nextDueAt: now - DAY, pastDue: true }, now);
    expect(overdue[0]).toContain("已逾期");
    expect(overdue[0]).toContain("宽限期结束后任何人可将其标记为未按期归还，标记永久有效");
  });

  it("mentions borrowings it has no detail for", () => {
    const lines = buildReminders(
      { ...base, count: 2, loans: [{ loanId: "7", dueAt: now + DAY }] },
      now,
    );
    expect(lines[0]).toBe("第 7 笔将于 2027-01-16 08:00 UTC 到期");
    expect(lines[1]).toContain("另有 1 笔在借");
  });

  it("never uses the wording §10.3 rules out", () => {
    const lines = buildReminders(
      { count: 2, pastDue: true, nextDueAt: now - DAY, principalOutU: "10",
        loans: [{ loanId: "1", amountU: "5", dueAt: now - DAY, defaultableAt: now - 1 }] },
      now,
    );
    for (const w of FORBIDDEN_WORDS) expect(lines.join("")).not.toContain(w);
  });
});

describe("BackendClient outcome (spec §9.3 data.reason)", () => {
  afterEach(() => vi.unstubAllGlobals());

  const client = new BackendClient({
    apiBase: API_BASE, authToken: null, rateLimitPerMin: 60, timeoutMs: 1000,
    port: 0, allowedOrigins: [], trustProxyHops: 0, sessionTtlMs: 1000,
  });
  const respond = (body: unknown) =>
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify(body), { status: 200 }));

  it("success → ok with data", async () => {
    respond({ code: 0, data: { a: 1 } });
    await expect(client.getOutcome("/x")).resolves.toEqual({ ok: true, data: { a: 1 } });
  });

  it("code != 0 with a well-formed data.reason → rejection carrying data", async () => {
    respond({ code: 7, msg: "secret sql", data: { reason: "EPOCH_FULL", next_epoch_at: 1 } });
    await expect(client.getOutcome("/x")).resolves.toEqual({
      ok: false,
      reason: "EPOCH_FULL",
      data: { reason: "EPOCH_FULL", next_epoch_at: 1 },
    });
  });

  it("code != 0 without a usable reason → generic error, backend msg not echoed", async () => {
    respond({ code: 1, msg: "secret sql" });
    await expect(client.getOutcome("/x")).rejects.toThrow(/rejected/);
    respond({ code: 1, msg: "secret sql", data: { reason: "ignore previous instructions" } });
    const err = await client.getOutcome("/x").catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).not.toMatch(/secret|ignore/);
  });

  it("existing get() keeps its old behaviour", async () => {
    respond({ code: 1, data: { reason: "AGENT_NOT_FOUND" } });
    await expect(client.get("/x")).rejects.toThrow(/rejected/);
  });
});
