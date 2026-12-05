/**
 * credit_record passes through `exists`, `line.owner` and, for address / name lookups,
 * the wallet's own repayment facts (`wallet`), so an agent can screen by owner through
 * the MCP as well. Backend: creditLineCheck.go (exists, line.owner), check?address= /
 * ?name= `wallet` (owner_at_borrow facts).
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { connect, payload, allText } from "./harness.js";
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
