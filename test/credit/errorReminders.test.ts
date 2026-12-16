/**
 * Spec §9.4: results about an agent with active borrowings end with the due /
 * overdue reminders, on the error paths too (refused backend answers, backend
 * errors), not only on successes and business rejections. (L5)
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { connect, isError, lastBlock, nowSec } from "./harness.js";
import {
  ADDR,
  AGENT,
  LOAN,
  ROUTE,
  borrowData,
  borrowQuote,
  checkRecord,
  consentMessage,
  consentTypedData,
  eligibilityReady,
  firstLineTx,
  lineReady,
  loanItem,
  loansPage,
  repayQuote,
  tx,
} from "./fixtures.js";

afterEach(() => vi.unstubAllGlobals());

const REMINDER = `loan_id ${LOAN} (borrowed 5 USDC, due 5.023333333333333333 USDC) is due at`;
const active = { [ROUTE.loans]: () => loansPage([loanItem()]), [ROUTE.check]: () => checkRecord() };
const internalError = () => ({ code: 1, status: "failed", msg: "Internal Error" });

describe("error paths still end with the reminders", () => {
  it("request_borrow: refused quote", async () => {
    const { client } = await connect({
      ...active,
      [ROUTE.borrow]: () => borrowQuote({ transaction: tx(ADDR.attacker, borrowData(), 1000000) }),
    });
    const res = await client.callTool({
      name: "request_borrow",
      arguments: { agent_id: AGENT, amount: "5", term_days: 14, to: ADDR.recipient },
    });
    expect(isError(res)).toBe(true);
    expect(lastBlock(res)).toContain(REMINDER);
  });

  it("request_borrow: backend internal error", async () => {
    const { client } = await connect({ ...active, [ROUTE.borrow]: internalError });
    const res = await client.callTool({
      name: "request_borrow",
      arguments: { agent_id: AGENT, amount: "5", term_days: 14, to: ADDR.recipient },
    });
    expect(isError(res)).toBe(true);
    expect(lastBlock(res)).toContain(REMINDER);
  });

  it("credit_eligibility: refused consent", async () => {
    const typed = consentTypedData();
    const { client } = await connect({
      ...active,
      [ROUTE.eligibility]: () =>
        eligibilityReady({ consent: { ...typed, domain: { ...typed.domain, verifyingContract: ADDR.attacker } } }),
    });
    const res = await client.callTool({ name: "credit_eligibility", arguments: { agent_id: AGENT } });
    expect(isError(res)).toBe(true);
    expect(lastBlock(res)).toContain(REMINDER);
  });

  it("request_line: refused firstLine", async () => {
    const signed = consentMessage();
    const expiry = nowSec() + 900;
    const { client } = await connect({
      ...active,
      [ROUTE.line]: () => lineReady(signed, expiry, { transaction: { ...firstLineTx(signed, expiry), to: ADDR.attacker } }),
    });
    const res = await client.callTool({
      name: "request_line",
      arguments: { agent_id: AGENT, consent: signed, consent_sig: "0x" + "ab".repeat(65) },
    });
    expect(isError(res)).toBe(true);
    expect(lastBlock(res)).toContain(REMINDER);
  });

  it("request_repay: refused quote (once the agent is known)", async () => {
    const { client } = await connect({ ...active, [ROUTE.repay]: () => repayQuote({}, { spender: ADDR.attacker }) });
    const res = await client.callTool({ name: "request_repay", arguments: { loan_id: LOAN } });
    expect(isError(res)).toBe(true);
    expect(lastBlock(res)).toContain(REMINDER);
  });

  it("the error message itself comes first and is unchanged", async () => {
    const { client } = await connect({ ...active, [ROUTE.repay]: () => repayQuote({}, { spender: ADDR.attacker }) });
    const res = (await client.callTool({ name: "request_repay", arguments: { loan_id: LOAN } })) as {
      content: Array<{ text: string }>;
    };
    expect(res.content[0].text).toContain("configured");
    expect(res.content[1].text.startsWith("Reminders:")).toBe(true);
  });
});
