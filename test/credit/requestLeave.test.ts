import { describe, it, expect, afterEach, vi } from "vitest";
import { connect, reject, payload, allText, isError, nowSec, DAY, FORBIDDEN_WORDS, ROOT_ID } from "./harness.js";
import { ADDR, AGENT, DELEGATE, PATH, ROUTE, U5, delegateData, leaveData, leaveQuote, loanItem, loansPage } from "./fixtures.js";

afterEach(() => vi.unstubAllGlobals());

type Client = Awaited<ReturnType<typeof connect>>["client"];
const leave = (client: Client, agent_id: unknown = AGENT) => client.callTool({ name: "request_leave", arguments: { agent_id } });
const poolTx = (data: string, gas = 600000, to = ADDR.pool, chain_id = "56") => ({ chain_id, to, data, value: "0", gas });

describe("request_leave", () => {
  it("returns pool.leave with what happens to the line and the bond", async () => {
    const { client, calls } = await connect({
      [ROUTE.leave]: () => leaveQuote({ delegate: DELEGATE }),
      [ROUTE.loans]: () => loansPage([]),
    });
    const res = await leave(client);
    expect(isError(res)).toBe(false);
    expect(calls.map((c) => c.path)).toEqual([PATH.leave, PATH.loans]);
    expect(calls[0].query).toEqual({ agent_id: AGENT });

    const out = payload(res);
    expect(out).toMatchObject({
      ok: true,
      agent_id: AGENT,
      owner: ADDR.owner,
      delegate: DELEGATE,
      sponsor_id: ROOT_ID,
      bas_line: true,
      line: U5,
      line_u: "5",
    });
    expect(out.bond).toMatchObject({ depositor: ADDR.owner, amount: U5, amount_u: "5" });
    expect(out.transaction).toEqual(poolTx(leaveData()));
    const text = allText(res);
    expect(text).toContain("the whole 5 USDC BAS Credit line goes back to the treasury");
    expect(text).toContain("the repayment record stays");
    expect(text).toContain("credit_eligibility");
    expect(text).toContain("cannot be undone");
    expect(text).toContain(`owner ${ADDR.owner} or the delegate ${DELEGATE}`);
    expect(text).toContain("The 5 USDC bond");
    expect(text).toContain("returns it automatically");
    expect(text).toContain("Suggested gas: 600000");
    expect(text).toContain("baw contract-call preview --binanceChainId 56");
    for (const w of FORBIDDEN_WORDS) expect(text).not.toMatch(w);
  });

  it("a bond posted by someone else goes back to them, after its earliest time", async () => {
    const later = nowSec() + DAY;
    const { client } = await connect({
      [ROUTE.leave]: () =>
        leaveQuote({ bond: { depositor: ADDR.recipient, amount: U5, amount_usd: "5", releasable_after: later } }),
      [ROUTE.loans]: () => loansPage([]),
    });
    const text = allText(await leave(client));
    expect(text).toContain(ADDR.recipient);
    expect(text).toContain("not the current owner");
    expect(text).toMatch(/after \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC/);
  });

  it("another sponsor's line, no bond", async () => {
    const { client } = await connect({
      [ROUTE.leave]: () => leaveQuote({ sponsor_id: "42", bas_line: false, bond: null }),
      [ROUTE.loans]: () => loansPage([]),
    });
    const res = await leave(client);
    const out = payload(res);
    expect(out).toMatchObject({ bas_line: false, sponsor_id: "42" });
    expect(out.bond).toBeUndefined();
    const text = allText(res);
    expect(text).toContain("another sponsor");
    expect(text).not.toContain("The 5 USDC bond");
  });

  it("refuses an answer that does not match the request, the pinned pool or the pinned treasury id", async () => {
    const tampered: Array<[string, () => unknown]> = [
      ["other contract", () => leaveQuote({ transaction: poolTx(leaveData(), 600000, ADDR.attacker) })],
      ["other chain", () => leaveQuote({ transaction: poolTx(leaveData(), 600000, ADDR.pool, "97") })],
      ["another agent", () => leaveQuote({}, { agentId: "999" })],
      ["not leave", () => leaveQuote({ transaction: poolTx(delegateData()) })],
      ["echoed agent differs", () => leaveQuote({ agent_id: "999" })],
      ["bas_line but another sponsor", () => leaveQuote({ sponsor_id: "42" })],
      ["treasury sponsor but bas_line false", () => leaveQuote({ bas_line: false })],
      ["line_usd disagrees", () => leaveQuote({ line_usd: "25" })],
      ["bond amount_usd disagrees", () => leaveQuote({ bond: { depositor: ADDR.owner, amount: U5, amount_usd: "50", releasable_after: 1 } })],
      ["gas below the hook floor", () => leaveQuote({}, { gas: 400000 })],
    ];
    for (const [name, answer] of tampered) {
      const { client } = await connect({ [ROUTE.leave]: answer, [ROUTE.loans]: () => loansPage([]) });
      const res = await leave(client);
      expect(isError(res), name).toBe(true);
      expect(allText(res), name).not.toContain(leaveData());
    }
  });

  it("LOAN_OPEN: repay first, with the reminders of the open borrowing", async () => {
    const { client } = await connect({
      [ROUTE.leave]: () => reject("LOAN_OPEN", { next_step: "repay_loans" }),
      [ROUTE.loans]: () => loansPage([loanItem({ due_at: nowSec() + 3 * DAY })]),
    });
    const res = await leave(client);
    expect(isError(res)).toBe(false);
    const out = payload(res);
    expect(out).toMatchObject({ ok: false, reason: "LOAN_OPEN", next_step: "repay_loans" });
    expect(out.message).toContain("repay all of them before leaving");
    expect(out.message).toContain("request_repay");
    expect(allText(res)).toContain("loan_id");
  });

  it("NO_LINE is explained", async () => {
    const { client } = await connect({
      [ROUTE.leave]: () => reject("NO_LINE", { next_step: "check_eligibility_again" }),
      [ROUTE.loans]: () => loansPage([]),
    });
    expect(payload(await leave(client))).toMatchObject({ ok: false, reason: "NO_LINE" });
  });
});
