/**
 * credit_record passes through `exists`, `line.owner` and, for address / name lookups,
 * the wallet's own repayment facts (`wallet`), so an agent can screen by owner through
 * the MCP as well. Backend: creditLineCheck.go (exists, line.owner), check?address= /
 * ?name= `wallet` (owner_at_borrow facts).
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { connect, payload, allText, FORBIDDEN_WORDS } from "./harness.js";
import { ADDR, AGENT, ROUTE, checkRecord, noRecordData, recordData, loansPage } from "./fixtures.js";
import { ok } from "./harness.js";

afterEach(() => vi.unstubAllGlobals());

const WALLET = {
  address: ADDR.owner,
  on_time: 3,
  late: 1,
  not_repaid_on_time: 0,
  repaid_on_time: true,
};

describe("credit_record: exists, line.owner, wallet", () => {
  it("agent_id lookup: exists and line.owner are passed through", async () => {
    const { client } = await connect({ [ROUTE.check]: () => checkRecord(), [ROUTE.loans]: () => loansPage([]) });
    const rec = payload(await client.callTool({ name: "credit_record", arguments: { agent_id: AGENT } })).records[0];
    expect(rec.exists).toBe(true);
    expect(rec.line.owner).toBe(ADDR.owner);
  });

  it("an agent ID that is not registered says so, not just 'no record'", async () => {
    const { client } = await connect({
      [ROUTE.check]: () => ok({ ...noRecordData("999999", null), name: null, exists: false }),
    });
    const res = await client.callTool({ name: "credit_record", arguments: { agent_id: "999999" } });
    const rec = payload(res).records[0];
    expect(rec).toMatchObject({ agent_id: "999999", exists: false, has_record: false });
    expect(allText(res)).toMatch(/not registered on the BSC ERC-8004 registry/);
  });

  it("a registered agent without a record does not get the not-registered note", async () => {
    const { client } = await connect({ [ROUTE.check]: () => ok(noRecordData()) });
    const res = await client.callTool({ name: "credit_record", arguments: { agent_id: AGENT } });
    expect(payload(res).records[0]).toMatchObject({ exists: true, has_record: false });
    expect(allText(res)).not.toMatch(/not registered/);
  });

  it("address lookup: the wallet's own facts are passed through", async () => {
    const { client } = await connect({
      [ROUTE.check]: () => ok({ query: ADDR.owner, wallet: WALLET, agents: [recordData({ agent_id: "2" })] }),
      [ROUTE.loans]: () => loansPage([]),
    });
    const out = payload(await client.callTool({ name: "credit_record", arguments: { address: ADDR.owner } }));
    expect(out.wallet).toEqual(WALLET);
  });

  it("name lookup nobody holds: wallet is null", async () => {
    const { client } = await connect({ [ROUTE.check]: () => ok({ query: "example.ai", wallet: null, agents: [] }) });
    const out = payload(await client.callTool({ name: "credit_record", arguments: { name: "example.ai" } }));
    expect(out.wallet).toBeNull();
  });

  it.each([
    ["address not an address", { ...WALLET, address: "0x1234" }],
    ["counts not numbers", { ...WALLET, on_time: "3" }],
    ["negative count", { ...WALLET, late: -1 }],
    ["repaid_on_time not a boolean", { ...WALLET, repaid_on_time: "yes" }],
  ])("a malformed wallet is dropped: %s", async (_name, wallet) => {
    const { client } = await connect({
      [ROUTE.check]: () => ok({ query: ADDR.owner, wallet, agents: [] }),
    });
    const out = payload(await client.callTool({ name: "credit_record", arguments: { address: ADDR.owner } }));
    expect(out.wallet).toBeUndefined();
  });

  it("a line.owner that is not an address is dropped", async () => {
    const line = { ...recordData().line, owner: "not-an-address" };
    const { client } = await connect({ [ROUTE.check]: () => checkRecord({ line }), [ROUTE.loans]: () => loansPage([]) });
    const rec = payload(await client.callTool({ name: "credit_record", arguments: { agent_id: AGENT } })).records[0];
    expect(rec.line.owner).toBeUndefined();
  });

  it("wallet is not shown for an agent_id lookup even if the backend sent one", async () => {
    const { client } = await connect({
      [ROUTE.check]: () => checkRecord({ wallet: WALLET }),
      [ROUTE.loans]: () => loansPage([]),
    });
    const out = payload(await client.callTool({ name: "credit_record", arguments: { agent_id: AGENT } }));
    expect(out.wallet).toBeUndefined();
  });
});

const TX = `0x${"ab".repeat(32)}`;
const BOND = {
  status: "active",
  depositor: ADDR.owner,
  amount: "5000000000000000000",
  amount_usd: "5",
  bonded_at: 1764500000,
  deposit_tx: TX,
  releasable_after: 1764503600,
  closed_at: null,
  close_tx: null,
};

describe("credit_record: bond", () => {
  const recordWith = async (bond: unknown, line: unknown = undefined) => {
    const data = recordData();
    const { client } = await connect({
      [ROUTE.check]: () => ok({ ...data, bond, ...(line === undefined ? {} : { line }) }),
      [ROUTE.loans]: () => loansPage([]),
    });
    const res = await client.callTool({ name: "credit_record", arguments: { agent_id: AGENT } });
    return { rec: payload(res).records[0], text: allText(res) };
  };

  it("a held deposit: status, amount in USDC, earliest return time, deposit transaction", async () => {
    const { rec } = await recordWith(BOND);
    expect(rec.bond).toMatchObject({
      status: "active",
      status_label: "held",
      depositor: ADDR.owner,
      amount: "5000000000000000000",
      amount_u: "5",
      amount_usd: "5",
      bonded_at: 1764500000,
      deposit_tx: TX,
      releasable_after: 1764503600,
    });
    expect(rec.bond).not.toHaveProperty("close_tx");
  });

  it("a held deposit on a closed line says when it comes back", async () => {
    const { text } = await recordWith(BOND, null);
    expect(text).toMatch(/5 USDC deposit is still held/);
    expect(text).toMatch(/2025-11-30 11:53 UTC/);
  });

  it("a returned deposit: when and the return transaction", async () => {
    const { rec } = await recordWith({ ...BOND, status: "released", releasable_after: null, closed_at: 1764600000, close_tx: TX });
    expect(rec.bond).toMatchObject({ status: "released", status_label: "returned", closed_at: 1764600000, close_tx: TX });
    expect(rec.bond).not.toHaveProperty("releasable_after");
  });

  it("a forfeited deposit is labelled so", async () => {
    const { rec, text } = await recordWith({ ...BOND, status: "slashed", releasable_after: null, closed_at: 1764600000, close_tx: TX });
    expect(rec.bond.status_label).toBe("forfeited");
    expect(text).toMatch(/deposit was kept by the pool/);
  });

  it("never bonded: null; malformed or unknown status: dropped, never guessed", async () => {
    expect((await recordWith(null)).rec.bond).toBeNull();
    expect((await recordWith({ ...BOND, status: "frozen" })).rec).not.toHaveProperty("bond");
    for (const status of ["constructor", "toString", "__proto__", "hasOwnProperty"]) {
      expect((await recordWith({ ...BOND, status })).rec, status).not.toHaveProperty("bond");
    }
    expect((await recordWith("5")).rec).not.toHaveProperty("bond");
  });

  it("refuses a bond whose amount_usd disagrees with its amount", async () => {
    const data = recordData();
    const { client } = await connect({
      [ROUTE.check]: () => ok({ ...data, bond: { ...BOND, amount_usd: "50" } }),
      [ROUTE.loans]: () => loansPage([]),
    });
    const res = await client.callTool({ name: "credit_record", arguments: { agent_id: AGENT } });
    expect(res.isError).toBe(true);
  });
});

/** Backend example: every other condition met, but the treasury's raise budget is used up. */
const RESETS_AT = 1796909206; // 2026-12-10 13:26 UTC
const BUDGET_BLOCKED = {
  next_line_usd: "25",
  qualified_needed: 0,
  days_needed: 0,
  seconds_needed: 0,
  blocked_by_late: false,
  blocked_by_budget: true,
  budget_resets_at: RESETS_AT,
};
const BUDGET_NOTE = /No raise this period: the network's shared raise budget is used up/;

describe("credit_record: raise budget (blocked_by_budget, budget_resets_at)", () => {
  const recordWith = async (raise_progress: unknown) => {
    const { client } = await connect({
      [ROUTE.check]: () => checkRecord({ raise_progress }),
      [ROUTE.loans]: () => loansPage([]),
    });
    const res = await client.callTool({ name: "credit_record", arguments: { agent_id: AGENT } });
    const rec = payload(res).records[0];
    const notes: string[] = rec.status_notes ?? [];
    return { progress: rec.raise_progress, notes, budgetNotes: notes.filter((n) => BUDGET_NOTE.test(n)), text: allText(res) };
  };

  it("blocked with a reset time: passed through, and a note says it is network-wide and when it resets", async () => {
    const { progress, budgetNotes, text } = await recordWith(BUDGET_BLOCKED);
    expect(progress).toEqual({ ...BUDGET_BLOCKED, record_threshold_met: null });
    expect(budgetNotes).toEqual([
      "No raise this period: the network's shared raise budget is used up until 2026-12-10 13:26 UTC. " +
        "This is a network-wide limit, not something about this agent; repayments still count toward the raise.",
    ]);
    for (const word of FORBIDDEN_WORDS) expect(text).not.toMatch(word);
  });

  it("accepts a reset time sent as a decimal string, like other timestamps", async () => {
    const { progress } = await recordWith({ ...BUDGET_BLOCKED, budget_resets_at: String(RESETS_AT) });
    expect(progress.budget_resets_at).toBe(RESETS_AT);
  });

  it.each([
    ["null", null],
    ["missing", undefined],
  ])("blocked without a reset time (%s): the note leaves out 'until'", async (_name, resetsAt) => {
    const { progress, budgetNotes } = await recordWith({ ...BUDGET_BLOCKED, budget_resets_at: resetsAt });
    expect(progress).toMatchObject({ blocked_by_budget: true, budget_resets_at: null });
    expect(budgetNotes).toHaveLength(1);
    expect(budgetNotes[0]).toMatch(/budget is used up\. This is a network-wide limit/);
    expect(budgetNotes[0]).not.toMatch(/until/);
  });

  it("not blocked: false, no reset time (even if one is sent), no note", async () => {
    const { progress, budgetNotes } = await recordWith({ ...BUDGET_BLOCKED, blocked_by_budget: false });
    expect(progress).toMatchObject({ blocked_by_budget: false, budget_resets_at: null });
    expect(budgetNotes).toEqual([]);
  });

  it("unknown (null): neither claimed, no reset time, no note", async () => {
    const { progress, budgetNotes } = await recordWith({ ...BUDGET_BLOCKED, blocked_by_budget: null });
    expect(progress).toMatchObject({ blocked_by_budget: null, budget_resets_at: null });
    expect(budgetNotes).toEqual([]);
  });

  it("an older backend without the fields: both null, the rest unchanged, no note", async () => {
    const { blocked_by_budget: _b, budget_resets_at: _r, ...old } = BUDGET_BLOCKED;
    const { progress, budgetNotes } = await recordWith(old);
    expect(progress).toEqual({ ...old, blocked_by_budget: null, budget_resets_at: null, record_threshold_met: null });
    expect(budgetNotes).toEqual([]);
  });

  it.each([["true"], [1], [0], ["yes"], [{}], [[true]]])(
    "a malformed blocked_by_budget (%j) becomes null, with no note",
    async (blocked) => {
      const { progress, budgetNotes } = await recordWith({ ...BUDGET_BLOCKED, blocked_by_budget: blocked });
      expect(progress).toMatchObject({ blocked_by_budget: null, budget_resets_at: null });
      expect(budgetNotes).toEqual([]);
    },
  );

  it.each([["soon"], [-1], [0], [1796909206.5], [99_999_999_999], [true], [{}], [""]])(
    "a malformed budget_resets_at (%j) becomes null; the note stays, without 'until'",
    async (resetsAt) => {
      const { progress, budgetNotes } = await recordWith({ ...BUDGET_BLOCKED, budget_resets_at: resetsAt });
      expect(progress).toMatchObject({ blocked_by_budget: true, budget_resets_at: null });
      expect(budgetNotes).toHaveLength(1);
      expect(budgetNotes[0]).not.toMatch(/until/);
    },
  );

  it("a late repayment already ends raises for good: only that note, not the budget one", async () => {
    const { progress, notes, budgetNotes } = await recordWith({ ...BUDGET_BLOCKED, blocked_by_late: true });
    expect(progress).toMatchObject({ blocked_by_late: true, blocked_by_budget: true, budget_resets_at: RESETS_AT });
    expect(notes).toContain("A draw was repaid after its due time, so the line can no longer be raised.");
    expect(budgetNotes).toEqual([]);
  });

  it("no raise_progress (null) stays absent, with no note", async () => {
    const { progress, budgetNotes } = await recordWith(null);
    expect(progress).toBeUndefined();
    expect(budgetNotes).toEqual([]);
  });
});

describe("credit_record: a raise waiting for the scheduled run", () => {
  const AWAITING = {
    next_line_usd: "25",
    qualified_needed: 0,
    days_needed: 0,
    seconds_needed: 0,
    blocked_by_late: false,
    blocked_by_budget: false,
    budget_resets_at: null,
  };
  const AWAIT_NOTE = "Every raise condition is met: the backend's scheduled run, about every 30 minutes, sends the raise.";
  const awaitNotes = async (overrides: Record<string, unknown>) => {
    const { client } = await connect({
      [ROUTE.check]: () => checkRecord(overrides),
      [ROUTE.loans]: () => loansPage([]),
    });
    const res = await client.callTool({ name: "credit_record", arguments: { agent_id: AGENT } });
    const notes: string[] = payload(res).records[0].status_notes ?? [];
    return { notes: notes.filter((n) => n === AWAIT_NOTE), text: allText(res) };
  };
  const line = recordData().line as Record<string, unknown>;

  it("every condition met and the budget covers it: the next scheduled run sends the raise", async () => {
    const { notes, text } = await awaitNotes({ raise_progress: AWAITING });
    expect(notes).toEqual([AWAIT_NOTE]);
    for (const word of FORBIDDEN_WORDS) expect(text).not.toMatch(word);
  });

  it("an older backend without seconds_needed: days_needed 0 counts as met", async () => {
    const { seconds_needed: _drop, ...noSeconds } = AWAITING;
    expect((await awaitNotes({ raise_progress: noSeconds })).notes).toEqual([AWAIT_NOTE]);
  });

  it.each([
    ["a qualifying repayment still missing", { raise_progress: { ...AWAITING, qualified_needed: 1 } }],
    ["time on record still missing", { raise_progress: { ...AWAITING, seconds_needed: 600 } }],
    ["the budget is used up", { raise_progress: { ...AWAITING, blocked_by_budget: true } }],
    ["the budget is unknown", { raise_progress: { ...AWAITING, blocked_by_budget: null } }],
    ["an older backend without the budget", { raise_progress: { ...AWAITING, blocked_by_budget: undefined } }],
    ["a late repayment", { raise_progress: { ...AWAITING, blocked_by_late: true } }],
    ["a frozen line", { raise_progress: AWAITING, line: { ...line, frozen: true } }],
    ["no line", { raise_progress: AWAITING, line: null }],
    ["the agent has a draw not repaid on time", { raise_progress: AWAITING, defaulted: true }],
    ["the owner has a draw not repaid on time", { raise_progress: AWAITING, owner_defaulted: true }],
    ["no raise_progress", { raise_progress: null }],
  ])("no waiting note when %s", async (_name, overrides) => {
    expect((await awaitNotes(overrides)).notes).toEqual([]);
  });
});

describe("credit_record: amount due and the next repay-by time", () => {
  const repaymentWith = async (extra: Record<string, unknown>) => {
    const base = recordData().repayment as Record<string, unknown>;
    const { client } = await connect({
      [ROUTE.check]: () => checkRecord({ repayment: { ...base, ...extra } }),
      [ROUTE.loans]: () => loansPage([]),
    });
    const res = await client.callTool({ name: "credit_record", arguments: { agent_id: AGENT } });
    return payload(res).records[0].repayment as Record<string, unknown>;
  };

  it("passes both through", async () => {
    const at = 1796979839;
    const rep = await repaymentWith({ amount_due_usd: "5.003333333333333333", next_defaultable_at: at });
    expect(rep.amount_due_usd).toBe("5.003333333333333333");
    expect(rep.next_defaultable_at).toBe(at);
  });

  it("accepts nothing due", async () => {
    const rep = await repaymentWith({ amount_due_usd: "0", next_defaultable_at: null });
    expect(rep.amount_due_usd).toBe("0");
    expect(rep).not.toHaveProperty("next_defaultable_at");
  });

  it("leaves both out for an older backend", async () => {
    const rep = await repaymentWith({});
    expect(rep).not.toHaveProperty("amount_due_usd");
    expect(rep).not.toHaveProperty("next_defaultable_at");
  });
});
