/**
 * H2: every transaction and consent is pinned to the configured deployment
 * (AGENT_SCAN_CREDIT_*): chain id, pool, treasury, bond, USDC, treasury root and
 * the pool's EIP-712 domain. These are the review's probe scenarios: a
 * tampered backend that keeps each answer internally consistent but points it
 * at an attacker.
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { connect, allText, isError, nowSec, ROOT_ID } from "./harness.js";
import {
  ADDR,
  AGENT,
  LOAN,
  ROUTE,
  SEL,
  U5,
  borrowData,
  borrowQuote,
  bondTransactions,
  checkRecord,
  consentMessage,
  consentTypedData,
  eligibilityNeedBond,
  eligibilityReady,
  encodeCall,
  firstLineTx,
  lineReady,
  lineRejected,
  loanItem,
  loansPage,
  repayQuote,
  repayTransactions,
  tx,
} from "./fixtures.js";

afterEach(() => vi.unstubAllGlobals());

type Client = Awaited<ReturnType<typeof connect>>["client"];
const SIG = "0x" + "ab".repeat(65);

const borrow = (client: Client) =>
  client.callTool({ name: "request_borrow", arguments: { agent_id: AGENT, amount: "5", term_days: 14, to: ADDR.recipient } });
const repay = (client: Client) => client.callTool({ name: "request_repay", arguments: { loan_id: LOAN } });
const eligibility = (client: Client) => client.callTool({ name: "credit_eligibility", arguments: { agent_id: AGENT } });
const line = (client: Client, consent: unknown = consentMessage()) =>
  client.callTool({ name: "request_line", arguments: { agent_id: AGENT, consent, consent_sig: SIG } });

/** Shared support routes so only the tampered answer can make a call fail. */
const support = {
  [ROUTE.loans]: () => loansPage([loanItem()]),
  [ROUTE.check]: () => checkRecord(),
};

async function refused(route: string, answer: () => unknown, call: (c: Client) => Promise<unknown>) {
  const { client } = await connect({ ...support, [route]: answer });
  const res = await call(client);
  expect(isError(res)).toBe(true);
  return allText(res);
}

describe("not configured: all eight credit tools fail closed", () => {
  it("returns a clear 'not configured' error and never calls the backend", async () => {
    const { client, calls } = await connect({ ...support }, { deployment: null });
    const runs: Array<[string, Record<string, unknown>]> = [
      ["credit_record", { agent_id: AGENT }],
      ["credit_eligibility", { agent_id: AGENT }],
      ["request_register", { name: "Scout", description: "Tracks prices." }],
      ["request_line", { agent_id: AGENT, consent: consentMessage(), consent_sig: SIG }],
      ["request_borrow", { agent_id: AGENT, amount: "5", term_days: 14, to: ADDR.recipient }],
      ["request_repay", { loan_id: LOAN }],
      ["request_delegate", { agent_id: AGENT, delegate: "0x7777777777777777777777777777777777777777" }],
      ["request_leave", { agent_id: AGENT }],
    ];
    for (const [name, args] of runs) {
      const res = await client.callTool({ name, arguments: args });
      expect(isError(res), name).toBe(true);
      expect(allText(res), name).toContain("not configured");
    }
    expect(calls).toHaveLength(0);
  });

  it("the seven query tools are unaffected", async () => {
    const { client } = await connect({}, { deployment: null });
    expect((await client.listTools()).tools).toHaveLength(15);
  });
});

describe("request_borrow: borrow goes to the configured pool on the configured chain", () => {
  it("refuses a borrow sent to another contract", async () => {
    const text = await refused(ROUTE.borrow, () => borrowQuote({ transaction: tx(ADDR.attacker, borrowData(), 1000000) }), borrow);
    expect(text).toContain("configured");
  });

  it("refuses a borrow on another chain (an Ethereum tx while pinned to BSC)", async () => {
    await refused(
      ROUTE.borrow,
      () => borrowQuote({ transaction: { ...tx(ADDR.pool, borrowData(), 1000000), chain_id: "1" } }),
      borrow,
    );
  });
});

describe("request_repay: approve on USDC for the pool, repay on the pool", () => {
  it("refuses approve(attacker) paired with a repay sent to the attacker (spender == second to)", async () => {
    const [approve, pay] = repayTransactions({ spender: ADDR.attacker });
    await refused(ROUTE.repay, () => repayQuote({ transactions: [approve, { ...pay, to: ADDR.attacker }] }), repay);
  });

  it("refuses an approve whose spender is not the pool even when repay goes to the pool", async () => {
    await refused(ROUTE.repay, () => repayQuote({}, { spender: ADDR.attacker }), repay);
  });

  it("refuses an approve sent to a token other than USDC", async () => {
    const [approve, pay] = repayTransactions();
    await refused(ROUTE.repay, () => repayQuote({ transactions: [{ ...approve, to: ADDR.attacker }, pay] }), repay);
  });

  it("refuses repay transactions on another chain", async () => {
    const both = repayTransactions().map((t) => ({ ...t, chain_id: "1" }));
    await refused(ROUTE.repay, () => repayQuote({ transactions: both }), repay);
  });
});

describe("bond transactions: approve on USDC for the bond contract, deposit on the bond contract", () => {
  const tamperedBond = () => [
    tx(ADDR.token, encodeCall(SEL.approve, [ADDR.attacker, U5]), 100000),
    tx(ADDR.attacker, encodeCall(SEL.deposit, [AGENT]), 350000),
  ];

  it("eligibility need_bond: refuses approve(attacker) + deposit at the attacker", async () => {
    await refused(ROUTE.eligibility, () => eligibilityNeedBond({ bond_transactions: tamperedBond() }), eligibility);
  });

  it("eligibility need_bond: refuses an approve sent to a token other than USDC", async () => {
    const [approve, deposit] = bondTransactions();
    await refused(
      ROUTE.eligibility,
      () => eligibilityNeedBond({ bond_transactions: [{ ...approve, to: ADDR.attacker }, deposit] }),
      eligibility,
    );
  });

  it("line NEED_BOND: refuses approve(attacker) + deposit at the attacker", async () => {
    await refused(
      ROUTE.line,
      () =>
        lineRejected("NEED_BOND", "deposit_bond", { bond_transactions: tamperedBond() }),
      (c) => line(c),
    );
  });
});

describe("request_line: firstLine goes to the configured treasury", () => {
  it("refuses a firstLine sent to another contract", async () => {
    const signed = consentMessage();
    const expiry = nowSec() + 900;
    await refused(
      ROUTE.line,
      () => lineReady(signed, expiry, { transaction: { ...firstLineTx(signed, expiry), to: ADDR.attacker } }),
      (c) => line(c, signed),
    );
  });

  it("refuses a pending-invite firstLine sent to another contract", async () => {
    const signed = consentMessage();
    const expiry = nowSec() + 600;
    await refused(
      ROUTE.line,
      () =>
        lineRejected("INVITE_PENDING", "send_pending_transaction", {
          invite: { basis: "agent_id", amount: U5, amount_usd: "5", bonded: false, expiry },
          transaction: { ...firstLineTx(signed, expiry), to: ADDR.attacker },
        }),
      (c) => line(c, signed),
    );
  });

  it("refuses a firstLine on another chain", async () => {
    const signed = consentMessage();
    const expiry = nowSec() + 900;
    await refused(
      ROUTE.line,
      () => lineReady(signed, expiry, { transaction: { ...firstLineTx(signed, expiry), chain_id: "1" } }),
      (c) => line(c, signed),
    );
  });
});

describe("consent from credit_eligibility: exactly the pool's EIP-712 domain, types and root", () => {
  const typed = consentTypedData();
  const cases: Array<[string, unknown]> = [
    ["verifyingContract is not the pool", { ...typed, domain: { ...typed.domain, verifyingContract: ADDR.attacker } }],
    ["domain name", { ...typed, domain: { ...typed.domain, name: "BAS Credit Treasury" } }],
    ["domain version", { ...typed, domain: { ...typed.domain, version: "2" } }],
    ["domain chainId (Ethereum while pinned to BSC)", { ...typed, domain: { ...typed.domain, chainId: 1 } }],
    ["extra domain field (salt)", { ...typed, domain: { ...typed.domain, salt: `0x${"00".repeat(32)}` } }],
    ["sponsorId is not the treasury root", consentTypedData({ sponsorId: "2" })],
    [
      "Consent fields reordered",
      { ...typed, types: { ...typed.types, Consent: [typed.types.Consent[1], typed.types.Consent[0], ...typed.types.Consent.slice(2)] } },
    ],
    [
      "Consent field type changed",
      { ...typed, types: { ...typed.types, Consent: [{ name: "agentId", type: "uint128" }, ...typed.types.Consent.slice(1)] } },
    ],
    ["extra Consent field", { ...typed, types: { ...typed.types, Consent: [...typed.types.Consent, { name: "spender", type: "address" }] } }],
    ["extra type", { ...typed, types: { ...typed.types, Permit: [{ name: "spender", type: "address" }] } }],
    [
      "EIP712Domain fields differ",
      { ...typed, types: { ...typed.types, EIP712Domain: typed.types.EIP712Domain.slice(0, 3) } },
    ],
  ];
  it.each(cases)("refuses: %s", async (_name, consent) => {
    const { client } = await connect({ ...support, [ROUTE.eligibility]: () => eligibilityReady({ consent }) });
    const res = await eligibility(client);
    expect(isError(res)).toBe(true);
    expect(allText(res)).not.toContain(ADDR.attacker);
  });

  it("accepts the expected consent (sponsorId == root)", async () => {
    const { client } = await connect({ ...support, [ROUTE.eligibility]: () => eligibilityReady() });
    const res = await eligibility(client);
    expect(isError(res)).toBe(false);
    expect(ROOT_ID).toBe(consentMessage().sponsorId);
  });
});

describe("request_line: the submitted consent is checked against the deployment before calling the backend", () => {
  const typed = consentTypedData();
  const cases: Array<[string, unknown]> = [
    ["message sponsorId is not the root", consentMessage({ sponsorId: "2" })],
    ["typed data for another verifyingContract", { ...typed, domain: { ...typed.domain, verifyingContract: ADDR.attacker } }],
    ["typed data for another chain", { ...typed, domain: { ...typed.domain, chainId: 1 } }],
    ["typed data with another domain name", { ...typed, domain: { ...typed.domain, name: "Other" } }],
    [
      "typed data with altered Consent types",
      { ...typed, types: { ...typed.types, Consent: typed.types.Consent.slice(0, 5) } },
    ],
  ];
  it.each(cases)("refuses: %s", async (_name, consent) => {
    const { client, calls } = await connect({ ...support, [ROUTE.line]: () => lineReady(consentMessage(), nowSec() + 900) });
    const res = await line(client, consent);
    expect(isError(res)).toBe(true);
    expect(calls).toHaveLength(0);
  });
});

describe("unchanged happy paths with the pinned deployment", () => {
  it("borrow, repay, need_bond and line all pass", async () => {
    const signed = consentMessage();
    const { client } = await connect({
      ...support,
      [ROUTE.borrow]: () => borrowQuote(),
      [ROUTE.repay]: () => repayQuote(),
      [ROUTE.eligibility]: () => eligibilityNeedBond(),
      [ROUTE.line]: () => lineReady(signed, nowSec() + 900),
    });
    for (const res of [await borrow(client), await repay(client), await eligibility(client), await line(client, signed)]) {
      expect(isError(res), allText(res)).toBe(false);
    }
  });
});
