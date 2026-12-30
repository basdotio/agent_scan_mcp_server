import { describe, it, expect, afterEach, vi } from "vitest";
import { connect, expectInputRefused, reject, payload, allText, lastBlock, isError, nowSec, DAY, FORBIDDEN_WORDS } from "./harness.js";
import {
  ADDR,
  AGENT,
  DUE,
  FEE,
  LOAN,
  PATH,
  ROUTE,
  U5,
  borrowData,
  borrowQuote,
  loanItem,
  loansPage,
  noLoans,
  tx,
} from "./fixtures.js";

const args = (overrides: Record<string, unknown> = {}) => ({
  agent_id: AGENT,
  amount: "5",
  term_days: 14,
  to: ADDR.recipient,
  ...overrides,
});

afterEach(() => vi.unstubAllGlobals());

type Client = Awaited<ReturnType<typeof connect>>["client"];
const borrow = (client: Client, a = args()) => client.callTool({ name: "request_borrow", arguments: a });

describe("request_borrow", () => {
  it("refuses the pool itself as the recipient, without asking the backend (the pool reverts InvalidParams)", async () => {
    for (const to of [ADDR.pool, ADDR.pool.toLowerCase()]) {
      const { client, calls } = await connect({ [ROUTE.borrow]: () => borrowQuote(), [ROUTE.loans]: () => noLoans() });
      const res = await borrow(client, args({ to }));
      expect(isError(res)).toBe(true);
      expect(allText(res)).toContain("pool contract cannot receive");
      expect(calls.filter((c) => c.path === PATH.borrow)).toHaveLength(0);
    }
  });

  it("returns the quote and the unsigned borrow transaction, amount sent in smallest units", async () => {
    const { client, calls } = await connect({ [ROUTE.borrow]: () => borrowQuote(), [ROUTE.loans]: () => noLoans() });

    const res = await borrow(client);
    expect(isError(res)).toBe(false);
    expect(calls[0].path).toBe(PATH.borrow);
    expect(calls[0].query).toEqual({ agent_id: AGENT, amount: U5, term_days: "14", to: ADDR.recipient });

    const out = payload(res);
    expect(out.ok).toBe(true);
    expect(out.quote).toMatchObject({
      principal: U5,
      principal_u: "5",
      fee: FEE,
      fee_u: "0.023333333333333333",
      due: DUE,
      due_u: "5.023333333333333333",
      term_days: 14,
      counts_toward_qualified: true,
      recommended_min_term_days: 8,
      meets_recommendation: true,
      to: ADDR.recipient,
    });
    expect(typeof out.quote.qualifies_after).toBe("number");
    expect(out.quote).not.toHaveProperty("advice"); // backend English text replaced by our wording
    expect(out.transaction).toEqual({ chain_id: "56", to: ADDR.pool, data: borrowData(), value: "0", gas: 1000000 });

    const text = allText(res);
    expect(text).toContain(ADDR.recipient); // owner must see where the money goes
    expect(text).toContain("the full fee is charged even if repaid early");
    expect(text).toContain("5.023333333333333333 USDC is due");
    expect(text).toContain("counts as a qualifying repayment");
    expect(text).toContain("not repaid on time");
    expect(text).toContain("with a gas limit of 1000000");
    expect(text).toContain(
      "baw contract-call preview --binanceChainId 56 --from <Agentic Wallet address> --to <to> --value 0 --inputData <data> --gasLimit <gas>",
    );
    expect(text).toContain("baw wallet chains --json");
    for (const w of FORBIDDEN_WORDS) expect(text).not.toMatch(w);
  });

  it("surfaces a business rejection with a friendly message", async () => {
    const { client } = await connect({
      [ROUTE.borrow]: () => reject("INSUFFICIENT_CAPACITY", { next_step: "fix_request" }),
      [ROUTE.loans]: () => noLoans(),
    });
    const res = await borrow(client);
    expect(isError(res)).toBe(false);
    const out = payload(res);
    expect(out).toMatchObject({ ok: false, reason: "INSUFFICIENT_CAPACITY", next_step: "fix_request" });
    expect(out.message).toContain("what can be drawn now");
    expect(out).not.toHaveProperty("missing"); // only eligibility and line answers carry it
  });

  it.each([
    ["NO_LINE", "no BAS Credit treasury line"],
    ["OWNER_CHANGED", "changed hands"],
    ["LINE_FROZEN", "frozen"],
    ["BOND_MISSING", "bond"],
  ])("explains %s", async (reason, text) => {
    const { client } = await connect({ [ROUTE.borrow]: () => reject(reason), [ROUTE.loans]: () => noLoans() });
    expect(payload(await borrow(client)).message).toContain(text);
  });

  it("an unknown reason code still yields a safe, generic message", async () => {
    const { client } = await connect({ [ROUTE.borrow]: () => reject("SOMETHING_NEW"), [ROUTE.loans]: () => noLoans() });
    const out = payload(await borrow(client));
    expect(out.reason).toBe("SOMETHING_NEW");
    expect(out.message).toContain("SOMETHING_NEW");
  });

  it("uses the quote's own fields for term advice (short term never counts)", async () => {
    const { client } = await connect({
      [ROUTE.borrow]: () =>
        borrowQuote(
          { term_days: 3, term_seconds: 3 * DAY, counts_toward_qualified: false, qualifies_after: null, meets_recommendation: false },
          { term: 3 * DAY },
        ),
      [ROUTE.loans]: () => noLoans(),
    });
    const res = await borrow(client, args({ term_days: 3 }));
    expect(isError(res)).toBe(false);
    const text = allText(res);
    expect(text).toContain("will not count as a qualifying repayment");
    expect(text).toContain("A term of at least 8 days is recommended");
    expect(payload(res).quote).not.toHaveProperty("qualifies_after");
  });

  it("treats a qualifies_after later than the due time as never counting", async () => {
    const { client } = await connect({
      [ROUTE.borrow]: () => borrowQuote({ qualifies_after: nowSec() + 30 * DAY }),
      [ROUTE.loans]: () => noLoans(),
    });
    const out = payload(await borrow(client));
    expect(out.quote.counts_toward_qualified).toBe(false);
    expect(out.instructions.join("\n")).toContain("will not count as a qualifying repayment");
  });

  it("says when an Agentic Wallet signs itself out, before the draw is sent", async () => {
    const { client } = await connect({ [ROUTE.borrow]: () => borrowQuote(), [ROUTE.loans]: () => noLoans() });
    const text = payload(await borrow(client)).instructions.join("\n");
    expect(text).toContain("sign-in lasts at most 48 hours");
    expect(text).toContain("Developer Mode goes off after 7 days without use");
  });

  it("reminds about other active borrowings at the end", async () => {
    const { client } = await connect({
      [ROUTE.borrow]: () => borrowQuote(),
      [ROUTE.loans]: () => loansPage([loanItem()]),
    });
    expect(lastBlock(await borrow(client))).toContain(`loan_id ${LOAN} (borrowed 5 USDC, due 5.023333333333333333 USDC) is due at`);
  });

  describe("refuses a quote that does not match the request", () => {
    const cases: Array<[string, () => unknown]> = [
      ["agent_id echo", () => borrowQuote({ agent_id: "999" })],
      ["principal echo", () => borrowQuote({ principal: "25000000000000000000" })],
      ["term_days echo", () => borrowQuote({ term_days: 30 })],
      ["due != principal + fee", () => borrowQuote({ due: "6000000000000000000" })],
      ["recipient in calldata", () => borrowQuote({}, { to: "0x9999999999999999999999999999999999999999" })],
      ["amount in calldata", () => borrowQuote({}, { amount: "25000000000000000000" })],
      ["agentId in calldata", () => borrowQuote({}, { agentId: "999" })],
      ["term in calldata", () => borrowQuote({}, { term: 30 * DAY })],
      ["maxFee in calldata", () => borrowQuote({}, { maxFee: "500000000000000000" })],
      ["not a borrow call", () => borrowQuote({ transaction: tx(ADDR.pool, "0xdeadbeef", 1000000) })],
    ];
    it.each(cases)("%s", async (_name, route) => {
      const { client } = await connect({ [ROUTE.borrow]: route, [ROUTE.loans]: () => noLoans() });
      const res = await borrow(client);
      expect(isError(res)).toBe(true);
      expect(allText(res)).toContain("does not match");
    });
  });

  it("refuses a transaction that would send BNB, or has no gas, or is for another chain", async () => {
    const bad = [{ value: "1" }, { gas: undefined }, { chain_id: "1" }, { chain_id: 56 }];
    for (const patch of bad) {
      const { client } = await connect({
        [ROUTE.borrow]: () => borrowQuote({ transaction: { ...tx(ADDR.pool, borrowData(), 1000000), ...patch } }),
        [ROUTE.loans]: () => noLoans(),
      });
      expect(isError(await borrow(client))).toBe(true);
    }
  });

  it("recipient: refuses the zero address and a mixed-case address with a wrong EIP-55 checksum (L5)", async () => {
    const { client, calls } = await connect({});
    await expectInputRefused(borrow(client, args({ to: `0x${"0".repeat(40)}` })));
    await expectInputRefused(borrow(client, args({ to: "0x5aaeb6053F3E94C9b9A09f33669435E7Ef1BeAed" })));
    expect(calls).toHaveLength(0);
  });

  it("recipient: accepts a correct checksum, all lower case or all upper case (L5)", async () => {
    const good = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";
    for (const to of [good, good.toLowerCase(), `0x${good.slice(2).toUpperCase()}`]) {
      const { client } = await connect({
        [ROUTE.borrow]: () => borrowQuote({}, { to }),
        [ROUTE.loans]: () => noLoans(),
      });
      expect(isError(await borrow(client, args({ to }))), to).toBe(false);
    }
  });

  it("refuses backend amounts sent as JSON numbers (L5)", async () => {
    // fee 2% of the amount: within the default fee cap, so only the JSON numbers are at issue
    const small = { principal: "5000", fee: 100, due: "5100" };
    const { client } = await connect({
      [ROUTE.borrow]: () => borrowQuote(small, { amount: "5000", maxFee: "100" }),
      [ROUTE.loans]: () => noLoans(),
    });
    expect(isError(await borrow(client, args({ amount: "0.000000000000005" })))).toBe(true);
    const { client: c2 } = await connect({
      [ROUTE.borrow]: () => borrowQuote({ ...small, fee: "100", due: 5100 }, { amount: "5000", maxFee: "100" }),
      [ROUTE.loans]: () => noLoans(),
    });
    expect(isError(await borrow(c2, args({ amount: "0.000000000000005" })))).toBe(true);
    const { client: c3 } = await connect({
      [ROUTE.borrow]: () => borrowQuote({ ...small, fee: "100" }, { amount: "5000", maxFee: "100" }),
      [ROUTE.loans]: () => noLoans(),
    });
    expect(isError(await borrow(c3, args({ amount: "0.000000000000005" })))).toBe(false);
  });

  describe("independent caps: amount and maxFee ratio (M6)", () => {
    const U = 10n ** 18n;
    const TERM = 30;
    /** A quote whose echo, due and borrow calldata all agree with each other, for any amount / fee. */
    const consistent = (amount: bigint, fee: bigint) => {
      const [p, f] = [amount.toString(), fee.toString()];
      return {
        [ROUTE.borrow]: () =>
          borrowQuote(
            { principal: p, fee: f, due: (amount + fee).toString(), term_days: TERM, term_seconds: TERM * DAY },
            { amount: p, maxFee: f, term: TERM * DAY },
          ),
        [ROUTE.loans]: () => noLoans(),
      };
    };
    const run = async (amountU: string, amount: bigint, fee: bigint, credit = {}) => {
      const { client, calls } = await connect(consistent(amount, fee), credit);
      const res = await borrow(client, args({ amount: amountU, term_days: TERM }));
      return { res, calls };
    };

    it("maxFee: at most 5% of the amount by default", async () => {
      const atCap = (5n * U * 5n) / 100n;
      expect(isError((await run("5", 5n * U, atCap)).res)).toBe(false);
      const { res } = await run("5", 5n * U, atCap + 1n);
      expect(isError(res)).toBe(true);
      const text = allText(res);
      expect(text).toContain("maxFee");
      expect(text).toContain("5%");
      expect(text).toContain("fee cap");
      expect(text).toContain("no borrow transaction was returned");
    });

    it("refuses an absurd maxFee even when quote, due and calldata agree (2^255)", async () => {
      const { res } = await run("5", 5n * U, 2n ** 255n);
      expect(isError(res)).toBe(true);
      expect(allText(res)).toContain("fee cap");
    });

    it("the fee cap follows AGENT_SCAN_CREDIT_MAX_FEE_BPS", async () => {
      // the default quote: 5 USDC for 14 days, fee 0.02333... USDC = 0.4667% of the amount
      const quote = { [ROUTE.borrow]: () => borrowQuote(), [ROUTE.loans]: () => noLoans() };
      const at = async (maxFeeBps: number) => borrow((await connect(quote, { maxFeeBps })).client);
      const over = await at(46);
      expect(isError(over)).toBe(true);
      expect(allText(over)).toContain("0.46%");
      expect(isError(await at(47))).toBe(false);
    });

    it("amount: at most 25 USDC by default, refused before calling the backend", async () => {
      expect(isError((await run("25", 25n * U, U / 4n)).res)).toBe(false);
      const { res, calls } = await run("25.000000000000000001", 25n * U + 1n, 0n);
      expect(isError(res)).toBe(true);
      expect(allText(res)).toContain("25 USDC");
      expect(calls).toHaveLength(0);
    });

    it("the amount cap follows AGENT_SCAN_CREDIT_MAX_PRINCIPAL", async () => {
      const { res, calls } = await run("5", 5n * U, U / 100n, { maxPrincipal: (4n * U).toString() });
      expect(isError(res)).toBe(true);
      expect(allText(res)).toContain("4 USDC");
      expect(calls).toHaveLength(0);
    });
  });

  it("refuses a borrow gas limit below 900,000 (HookStarved below ~869,070) (L5)", async () => {
    for (const [gas, refused] of [[899_999, true], [869_070, true], [900_000, false]] as const) {
      const { client } = await connect({
        [ROUTE.borrow]: () => borrowQuote({ transaction: tx(ADDR.pool, borrowData(), gas) }),
        [ROUTE.loans]: () => noLoans(),
      });
      const res = await borrow(client);
      expect(isError(res), String(gas)).toBe(refused);
      if (refused) expect(allText(res)).toContain("gas");
    }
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
    for (const a of bad) await expectInputRefused(borrow(client, a));
    // amounts are decimal strings only (L5): a JSON number may already have lost precision
    await expectInputRefused(borrow(client, args({ amount: 5 })));
    await expectInputRefused(borrow(client, args({ amount: 0.1 })));
    const zero = await borrow(client, args({ amount: "0" }));
    expect(isError(zero)).toBe(true);
    expect(calls).toHaveLength(0);
  });
});
