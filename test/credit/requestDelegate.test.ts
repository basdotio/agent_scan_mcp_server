import { describe, it, expect, afterEach, vi } from "vitest";
import { connect, reject, payload, allText, isError, FORBIDDEN_WORDS } from "./harness.js";
import {
  ADDR,
  AGENT,
  DELEGATE,
  OLD_DELEGATE,
  PATH,
  ROUTE,
  ZERO,
  delegateData,
  delegateQuote,
  leaveData,
  loansPage,
} from "./fixtures.js";

afterEach(() => vi.unstubAllGlobals());

type Client = Awaited<ReturnType<typeof connect>>["client"];
const call = (client: Client, args: Record<string, unknown>) => client.callTool({ name: "request_delegate", arguments: args });

describe("request_delegate", () => {
  it("returns pool.setDelegate for the owner to send, with who may send it and the gas", async () => {
    const { client, calls } = await connect({
      [ROUTE.delegate]: () => delegateQuote(),
      [ROUTE.loans]: () => loansPage([]),
    });
    const res = await call(client, { agent_id: AGENT, delegate: DELEGATE });
    expect(isError(res)).toBe(false);
    expect(calls.map((c) => c.path)).toEqual([PATH.delegate, PATH.loans]);
    expect(calls[0].query).toEqual({ agent_id: AGENT, delegate: DELEGATE });

    const out = payload(res);
    expect(out).toMatchObject({ ok: true, agent_id: AGENT, owner: ADDR.owner, delegate: DELEGATE, clears: false });
    expect(out.current_delegate).toBeUndefined();
    expect(out.transaction).toEqual({ chain_id: "56", to: ADDR.pool, data: delegateData(), value: "0", gas: 150000 });
    const text = allText(res);
    expect(text).toContain(`Only the current owner ${ADDR.owner} can send this transaction`);
    expect(text).toContain("cannot sign the consent");
    expect(text).toContain("lapses when the NFT changes hands");
    expect(text).toContain("Suggested gas: 150000");
    expect(text).toContain("baw contract-call preview --binanceChainId 56");
    for (const w of FORBIDDEN_WORDS) expect(text).not.toMatch(w);
  });

  it("says which delegate it replaces", async () => {
    const { client } = await connect({
      [ROUTE.delegate]: () => delegateQuote({ current_delegate: OLD_DELEGATE }),
      [ROUTE.loans]: () => loansPage([]),
    });
    const res = await call(client, { agent_id: AGENT, delegate: DELEGATE });
    expect(payload(res).current_delegate).toBe(OLD_DELEGATE);
    expect(allText(res)).toContain(`replacing the current delegate ${OLD_DELEGATE}`);
  });

  it("clear: true removes the delegate (the zero address)", async () => {
    const { client, calls } = await connect({
      [ROUTE.delegate]: () => delegateQuote({ current_delegate: OLD_DELEGATE }, { delegate: ZERO }),
      [ROUTE.loans]: () => loansPage([]),
    });
    const res = await call(client, { agent_id: AGENT, clear: true });
    expect(isError(res)).toBe(false);
    expect(calls[0].query).toEqual({ agent_id: AGENT, delegate: ZERO });
    const out = payload(res);
    expect(out).toMatchObject({ clears: true, delegate: ZERO, current_delegate: OLD_DELEGATE });
    expect(allText(res)).toContain(`Remove the delegate ${OLD_DELEGATE}`);
  });

  it("refuses inputs before calling the backend", async () => {
    const { client, calls } = await connect({});
    for (const args of [
      { agent_id: AGENT }, // neither
      { agent_id: AGENT, delegate: DELEGATE, clear: true }, // both
      { agent_id: AGENT, delegate: ZERO }, // the zero address only through clear
      { agent_id: AGENT, delegate: "0x123" },
      { agent_id: AGENT, delegate: "0xAbCdEf0000000000000000000000000000000000" }, // bad checksum
      { agent_id: AGENT, clear: false },
    ]) {
      // Schema refusals come back as an MCP protocol error (-32602), handler refusals as isError.
      const refused = await call(client, args).then(isError, () => true);
      expect(refused, JSON.stringify(args)).toBe(true);
    }
    expect(calls).toHaveLength(0);
  });

  it("refuses an answer that does not match the request or the pinned pool", async () => {
    const tampered: Array<[string, () => unknown]> = [
      ["other contract", () => delegateQuote({ transaction: { chain_id: "56", to: ADDR.attacker, data: delegateData(), value: "0", gas: 150000 } })],
      ["other chain", () => delegateQuote({ transaction: { chain_id: "97", to: ADDR.pool, data: delegateData(), value: "0", gas: 150000 } })],
      ["calldata names another delegate", () => delegateQuote({}, { delegate: ADDR.attacker })],
      ["calldata for another agent", () => delegateQuote({}, { agentId: "999" })],
      ["not setDelegate", () => delegateQuote({ transaction: { chain_id: "56", to: ADDR.pool, data: leaveData(), value: "0", gas: 150000 } })],
      ["echoed delegate differs", () => delegateQuote({ delegate: ADDR.attacker })],
      ["echoed agent differs", () => delegateQuote({ agent_id: "999" })],
      ["owner missing", () => delegateQuote({ owner: undefined })],
      ["owner is the delegate", () => delegateQuote({ owner: DELEGATE })],
      ["gas too low", () => delegateQuote({ transaction: { chain_id: "56", to: ADDR.pool, data: delegateData(), value: "0", gas: 50000 } })],
    ];
    for (const [name, answer] of tampered) {
      const { client } = await connect({ [ROUTE.delegate]: answer, [ROUTE.loans]: () => loansPage([]) });
      const res = await call(client, { agent_id: AGENT, delegate: DELEGATE });
      expect(isError(res), name).toBe(true);
      expect(allText(res), name).not.toContain(delegateData());
    }
  });

  it("explains the refusals", async () => {
    for (const [reason, phrase] of [
      ["DELEGATE_IS_OWNER", "the owner's own address"],
      ["DELEGATE_UNCHANGED", "would not change"],
      ["AGENT_NOT_FOUND", "Agent not found"],
    ]) {
      const { client } = await connect({
        [ROUTE.delegate]: () => reject(reason, { next_step: "fix_request" }),
        [ROUTE.loans]: () => loansPage([]),
      });
      const res = await call(client, { agent_id: AGENT, delegate: DELEGATE });
      expect(isError(res), reason).toBe(false);
      const out = payload(res);
      expect(out).toMatchObject({ ok: false, reason });
      expect(out.message, reason).toContain(phrase);
    }
  });
});
