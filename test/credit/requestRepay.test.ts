import { describe, it, expect, afterEach, vi } from "vitest";
import { connect, expectInputRefused, reject, payload, allText, lastBlock, isError, nowSec, DAY, FORBIDDEN_WORDS } from "./harness.js";
import {
  ADDR,
  AGENT,
  DUE,
  LOAN,
  PATH,
  ROUTE,
  checkRecord,
  loanItem,
  loansPage,
  noLoans,
  recordData,
  repayQuote,
  repayTransactions,
} from "./fixtures.js";

afterEach(() => vi.unstubAllGlobals());

type Client = Awaited<ReturnType<typeof connect>>["client"];
const repay = (client: Client, loan_id: unknown = LOAN) =>
  client.callTool({ name: "request_repay", arguments: { loan_id } });

describe("request_repay", () => {
  it("returns the amount due and the two transactions (approve, then repay), with a reminder", async () => {
    const dueAt = nowSec() + 3 * DAY;
    const { client, calls } = await connect({
      [ROUTE.repay]: () => repayQuote({ due_at: dueAt }),
      [ROUTE.loans]: () => loansPage([loanItem({ due_at: dueAt })]),
    });

    const res = await repay(client, 7);
    expect(isError(res)).toBe(false);
    expect(calls.map((c) => c.path)).toEqual([PATH.repay, PATH.loans, PATH.check]);
    expect(calls[0].query).toEqual({ loan_id: LOAN });
    expect(calls[1].query).toMatchObject({ agent_id: AGENT, status: "active" });
    expect(calls[2].query).toEqual({ agent_id: AGENT });

    const out = payload(res);
    expect(out).toMatchObject({ ok: true, loan_id: LOAN, agent_id: AGENT, due: DUE, due_u: "5.023333333333333333" });
    expect(out).toMatchObject({ past_due: false, in_grace: false, markable: false });
    const [approve, pay] = repayTransactions();
    expect(out.transactions).toEqual([
      { chain_id: "56", to: ADDR.token, data: approve.data, value: "0", gas: 100000 },
      { chain_id: "56", to: ADDR.pool, data: pay.data, value: "0", gas: 450000 },
    ]);
    const text = allText(res);
    expect(text).toContain("repaid in one go");
    expect(text).toContain("first approve");
    expect(text).toContain("Suggested gas: approve 100000, repay 450000");
    expect(text).toContain(
      "baw contract-call preview --binanceChainId 56 --from <Agentic Wallet address> --to <to> --value 0 --inputData <data> --gasLimit <gas>",
    );
    expect(text).toContain("baw wallet chains --json");
    expect(text).toContain("Repaying now is on time and counts as a qualifying repayment");
    for (const w of FORBIDDEN_WORDS) expect(text).not.toMatch(w);
    expect(lastBlock(res)).toContain(`loan_id ${LOAN} (borrowed 5 USDC, due 5.023333333333333333 USDC) is due at`);
  });

  it("before qualifies_after: says repaying now is on time but does not count yet", async () => {
    const later = nowSec() + DAY;
    const { client } = await connect({
      [ROUTE.repay]: () => repayQuote({ qualifies_after: later }),
      [ROUTE.loans]: () => loansPage([loanItem()]),
    });
    const out = payload(await repay(client));
    expect(out.qualifies_after).toBe(later);
    expect(out.instructions.join("\n")).toContain("does not count as a qualifying repayment");
  });

  it("qualifies_after null: says it never counts", async () => {
    const { client } = await connect({
      [ROUTE.repay]: () => repayQuote({ qualifies_after: null }),
      [ROUTE.loans]: () => loansPage([loanItem()]),
    });
    const out = payload(await repay(client));
    expect(out.qualifies_after).toBeNull();
    expect(out.instructions.join("\n")).toContain("shorter than the qualifying hold");
  });

  it("warns that an overdue borrowing can be marked once the grace period ends", async () => {
    const dueAt = nowSec() - DAY;
    const { client } = await connect({
      [ROUTE.repay]: () =>
        repayQuote({ due_at: dueAt, defaultable_at: dueAt + 3 * DAY, past_due: true, in_grace: true }),
      [ROUTE.loans]: () => loansPage([loanItem({ due_at: dueAt, defaultable_at: dueAt + 3 * DAY })]),
    });
    const res = await repay(client);
    expect(payload(res).instructions.join("\n")).toContain("This borrowing is past due");
    const tail = lastBlock(res);
    expect(tail).toContain("is past due; the grace period runs until");
    expect(tail).toContain("the mark is permanent");
  });

  describe("cross-checks the amount due against the agent's loans list (M6)", () => {
    it("refuses a due that is not the listed principal + fee, even when approve and maxDue agree with it", async () => {
      const inflated = "6000000000000000000";
      const { client } = await connect({
        [ROUTE.repay]: () => repayQuote({ due: inflated }, { approveAmount: inflated, maxDue: inflated }),
        [ROUTE.loans]: () => loansPage([loanItem()]),
      });
      const res = await repay(client);
      expect(isError(res)).toBe(true);
      expect(allText(res)).toContain("does not match");
    });

    it("refuses when the loans list cannot be fetched, and says why", async () => {
      const { client } = await connect({
        [ROUTE.repay]: () => repayQuote(),
        [ROUTE.loans]: () => reject("CREDIT_UNAVAILABLE", { next_step: "retry_later" }),
      });
      const res = await repay(client);
      expect(isError(res)).toBe(true);
      expect(allText(res)).toContain("list of outstanding borrowings");
      expect(allText(res)).toContain("cannot be checked independently");
    });

    it("refuses when this loan is not in the agent's active list (e.g. not indexed yet), and says why", async () => {
      const { client } = await connect({
        [ROUTE.repay]: () => repayQuote(),
        [ROUTE.loans]: () => loansPage([loanItem({ loan_id: "8" })]),
      });
      const res = await repay(client);
      expect(isError(res)).toBe(true);
      expect(allText(res)).toContain(`loan_id ${LOAN}`);
      expect(allText(res)).toContain("cannot be checked independently");
    });

    it("refuses when the listed loan has no fee to add up", async () => {
      const { client } = await connect({
        [ROUTE.repay]: () => repayQuote(),
        [ROUTE.loans]: () => loansPage([loanItem({ fee: undefined })]),
      });
      expect(isError(await repay(client))).toBe(true);
    });

    it("refuses a due sent as a JSON number (L5)", async () => {
      const item = loanItem({ principal: "10000", fee: "100" }); // 1% fee: within the caps
      const route = (due: unknown) => () => repayQuote({ due }, { approveAmount: "10100", maxDue: "10100" });
      for (const [due, refused] of [[10100, true], ["10100", false]] as const) {
        const { client } = await connect({ [ROUTE.repay]: route(due), [ROUTE.loans]: () => loansPage([item]) });
        expect(isError(await repay(client)), String(typeof due)).toBe(refused);
      }
    });

    describe("independent caps: principal and fee ratio (M6)", () => {
      const U = 10n ** 18n;
      /** A quote and loans entry that agree with each other, for any principal / fee. */
      const consistent = (principal: bigint, fee: bigint) => {
        const due = (principal + fee).toString();
        return {
          [ROUTE.repay]: () => repayQuote({ due }, { approveAmount: due, maxDue: due }),
          [ROUTE.loans]: () => loansPage([loanItem({ principal: principal.toString(), fee: fee.toString() })]),
        };
      };
      const run = async (principal: bigint, fee: bigint, credit = {}) => {
        const { client } = await connect(consistent(principal, fee), credit);
        return repay(client);
      };

      it("refuses an absurd amount even when quote and list agree (2^256 - 1)", async () => {
        const res = await run(2n ** 256n - 2n, 1n);
        expect(isError(res)).toBe(true);
        expect(allText(res)).toContain("above what this service allows");
      });

      it("principal: at most 25 USDC by default", async () => {
        expect(isError(await run(25n * U, U / 100n))).toBe(false);
        const over = await run(25n * U + 1n, 0n);
        expect(isError(over)).toBe(true);
        expect(allText(over)).toContain("25 USDC");
      });

      it("fee: at most 5% of the principal by default", async () => {
        expect(isError(await run(5n * U, (5n * U * 5n) / 100n))).toBe(false);
        const over = await run(5n * U, (5n * U * 5n) / 100n + 1n);
        expect(isError(over)).toBe(true);
        expect(allText(over)).toContain("5%");
      });

      it("both caps are configurable", async () => {
        const res = await run(5n * U, U / 100n, { maxPrincipal: (4n * U).toString() });
        expect(isError(res)).toBe(true);
        expect(allText(res)).toContain("4 USDC");
        expect(isError(await run(5n * U, U / 100n, { maxFeeBps: 10 }))).toBe(true); // 0.2% > 0.1%
      });
    });

    it("an empty active list is not a confirmation either", async () => {
      const { client } = await connect({ [ROUTE.repay]: () => repayQuote(), [ROUTE.loans]: () => noLoans() });
      expect(isError(await repay(client))).toBe(true);
    });
  });

  it("surfaces a business rejection with a friendly message", async () => {
    const { client, calls } = await connect({
      [ROUTE.repay]: () => reject("LOAN_NOT_ACTIVE", { next_step: "not_available" }),
    });
    const res = await repay(client);
    expect(isError(res)).toBe(false);
    const out = payload(res);
    expect(out).toMatchObject({ ok: false, reason: "LOAN_NOT_ACTIVE", next_step: "not_available" });
    expect(out.message).toContain("already repaid");
    expect(calls).toHaveLength(1); // no agent_id known → no loans lookup
  });

  describe("refuses transactions that do not repay this loan", () => {
    const cases: Array<[string, () => unknown]> = [
      ["only one transaction", () => repayQuote({ transactions: repayTransactions().slice(1) })],
      ["loan_id echo", () => repayQuote({ loan_id: "8" })],
      ["missing agent_id", () => repayQuote({ agent_id: undefined })],
      ["repay for another loan", () => repayQuote({}, { loanId: "8" })],
      ["repay for another agent", () => repayQuote({}, { agentId: "999" })],
      ["maxDue != due", () => repayQuote({}, { maxDue: "1" })],
      ["approve amount != due", () => repayQuote({}, { approveAmount: "1" })],
      ["approve spender is not the pool", () => repayQuote({}, { spender: ADDR.recipient })],
      ["transactions in the wrong order", () => repayQuote({ transactions: [...repayTransactions()].reverse() })],
    ];
    it.each(cases)("%s", async (_name, route) => {
      const { client } = await connect({ [ROUTE.repay]: route, [ROUTE.loans]: () => loansPage([loanItem()]) });
      expect(isError(await repay(client))).toBe(true);
    });
  });

  describe("repay gas on a frozen line or a marked agent (L5)", () => {
    const lineOf = (frozen: boolean) => ({ ...(recordData().line as Record<string, unknown>), frozen });
    const withGas = (gas: number) => {
      const [approve, pay] = repayTransactions();
      return repayQuote({ transactions: [approve, { ...pay, gas }] });
    };
    const run = async (check: () => unknown, gas: number) => {
      const { client } = await connect({
        [ROUTE.repay]: () => withGas(gas),
        [ROUTE.loans]: () => loansPage([loanItem()]),
        [ROUTE.check]: check,
      });
      return repay(client);
    };

    it.each([
      ["frozen line", () => checkRecord({ line: lineOf(true) })],
      ["marked agent", () => checkRecord({ line: null, defaulted: true })],
    ])("%s: refuses a repay gas below 750,000, accepts 800,000", async (_name, check) => {
      const low = await run(check, 450_000);
      expect(isError(low)).toBe(true);
      expect(allText(low)).toContain("gas");
      expect(isError(await run(check, 749_999))).toBe(true);
      expect(isError(await run(check, 800_000))).toBe(false);
    });

    it("normal line: 450,000 is fine and nothing extra is said", async () => {
      const res = await run(() => checkRecord({ line: lineOf(false) }), 450_000);
      expect(isError(res)).toBe(false);
      expect(allText(res)).not.toContain("750,000");
    });

    it("state unknown (check unavailable): not refused, but the owner is told the higher limit", async () => {
      const res = await run(() => reject("CREDIT_UNAVAILABLE", { next_step: "retry_later" }), 450_000);
      expect(isError(res)).toBe(false);
      expect(payload(res).instructions.join("\n")).toContain("750,000");
    });
  });

  it("rejects an invalid loan_id before calling the backend", async () => {
    const { client, calls } = await connect({});
    await expectInputRefused(repay(client, "abc"));
    await expectInputRefused(repay(client, 0));
    expect(calls).toHaveLength(0);
  });
});
