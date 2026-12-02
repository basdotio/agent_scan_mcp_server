import { describe, it, expect, afterEach, vi } from "vitest";
import {
  connect,
  ok,
  reject,
  payload,
  allText,
  lastBlock,
  isError,
  noRecord,
  recordWithActive,
  nowSec,
  tx,
  DAY,
  ADDR,
  FORBIDDEN_WORDS,
} from "./harness.js";

const ELIG = "GET /agent/api/credit/eligibility";
const CHECK = "GET /agent/api/credit/check";

const consentTypedData = (overrides: Record<string, unknown> = {}) => ({
  domain: { name: "CreditPool", version: "1", chainId: 56, verifyingContract: ADDR.pool },
  types: {
    Consent: [
      { name: "agentId", type: "uint256" },
      { name: "sponsorId", type: "uint256" },
      { name: "owner", type: "address" },
      { name: "maxPremiumBps", type: "uint256" },
      { name: "nonce", type: "uint256" },
      { name: "deadline", type: "uint256" },
    ],
  },
  primaryType: "Consent",
  message: {
    agentId: "12345",
    sponsorId: "1",
    owner: ADDR.owner,
    maxPremiumBps: "0",
    nonce: "0",
    deadline: String(nowSec() + 3600),
    ...overrides,
  },
});

afterEach(() => vi.unstubAllGlobals());

describe("credit_eligibility", () => {
  it("returns tier, per-check results, next step and the consent to sign", async () => {
    const { client, calls } = await connect({
      [ELIG]: () =>
        ok({
          agent_id: "12345",
          basis: "agent_id",
          amount: "5000000000000000000",
          amount_usd: "5",
          bonded: false,
          checks: [
            { id: "C-1", passed: true, owner: ADDR.owner },
            { id: "A-3", passed: true, host: "evoevo.example", level: "L2" },
          ],
          next_step: "sign_consent",
          consent: consentTypedData(),
          op_group_body: "0xhash",
          trust_room: "95000000000000000000",
        }),
      [CHECK]: () => noRecord(),
    });

    const res = await client.callTool({ name: "credit_eligibility", arguments: { agent_id: "12345" } });
    expect(isError(res)).toBe(false);
    expect(calls.map((c) => c.path)).toEqual([
      "/agent/api/credit/eligibility",
      "/agent/api/credit/check",
    ]);
    expect(calls[0].query).toEqual({ agent_id: "12345" });

    const out = payload(res);
    expect(out.ok).toBe(true);
    expect(out.basis).toBe("agent_id");
    expect(out.amount_u).toBe("5");
    expect(out.bonded).toBe(false);
    // BT-11: only pass/fail per check, never raw data
    expect(out.checks).toEqual([
      { id: "C-1", passed: true },
      { id: "A-3", passed: true },
    ]);
    expect(out).not.toHaveProperty("op_group_body");
    expect(out).not.toHaveProperty("trust_room");
    expect(allText(res)).not.toMatch(/evoevo|0xhash|95000/);

    expect(out.consent.primaryType).toBe("Consent");
    expect(out.consent.message.agentId).toBe("12345");
    expect(out.instructions.join("\n")).toContain("baw sign-message");
    for (const w of FORBIDDEN_WORDS) expect(allText(res)).not.toContain(w);
  });

  it("surfaces a business rejection with a friendly message", async () => {
    const { client } = await connect({
      [ELIG]: () => reject("OWNER_HAS_LINE", { checks: { "C-1": true, "C-4": false } }),
      [CHECK]: () => noRecord(),
    });
    const res = await client.callTool({ name: "credit_eligibility", arguments: { agent_id: "12345" } });
    const out = payload(res);
    expect(out.ok).toBe(false);
    expect(out.reason).toBe("OWNER_HAS_LINE");
    expect(out.message).toContain("同一 owner");
    expect(out.checks).toEqual([
      { id: "C-1", passed: true },
      { id: "C-4", passed: false },
    ]);
  });

  it("NEED_BOND returns the two bond transactions to send", async () => {
    const { client } = await connect({
      [ELIG]: () => reject("NEED_BOND", { bond_txs: [tx(ADDR.token, 80000), tx(ADDR.bond, 200000)] }),
      [CHECK]: () => noRecord(),
    });
    const res = await client.callTool({ name: "credit_eligibility", arguments: { agent_id: "12345" } });
    const out = payload(res);
    expect(out.reason).toBe("NEED_BOND");
    expect(out.bond_txs).toHaveLength(2);
    expect(out.bond_txs[0]).toEqual({ to: ADDR.token, data: "0xabcdef01", value: "0", gas: "80000" });
    expect(out.message).toContain("押金");
  });

  it("TRUST_FULL mentions when the next period starts", async () => {
    const next = 1767225600; // 2026-01-01 00:00 UTC
    const { client } = await connect({
      [ELIG]: () => reject("TRUST_FULL", { next_epoch_at: next }),
      [CHECK]: () => noRecord(),
    });
    const res = await client.callTool({ name: "credit_eligibility", arguments: { agent_id: "12345" } });
    expect(payload(res).message).toContain("2026-01-01 00:00 UTC");
  });

  it("appends a reminder when the agent already has an active borrowing", async () => {
    const { client } = await connect({
      [ELIG]: () => reject("ALREADY_LINED"),
      [CHECK]: () => recordWithActive(nowSec() + 2 * DAY),
    });
    const res = await client.callTool({ name: "credit_eligibility", arguments: { agent_id: "12345" } });
    expect(payload(res).reason).toBe("ALREADY_LINED");
    expect(lastBlock(res)).toContain("有 1 笔在借（5 U），将于");
  });

  it("refuses to present a consent that asks for a premium", async () => {
    const { client } = await connect({
      [ELIG]: () =>
        ok({ agent_id: "12345", basis: "agent_id", amount: "5000000000000000000", bonded: false,
             consent: consentTypedData({ maxPremiumBps: "200" }) }),
      [CHECK]: () => noRecord(),
    });
    const res = await client.callTool({ name: "credit_eligibility", arguments: { agent_id: "12345" } });
    expect(isError(res)).toBe(true);
    expect(allText(res)).not.toContain("maxPremiumBps\": \"200");
  });

  it("rejects an invalid agent_id before calling the backend", async () => {
    const { client, calls } = await connect({});
    await expect(
      client.callTool({ name: "credit_eligibility", arguments: { agent_id: "0" } }),
    ).rejects.toThrow();
    expect(calls).toHaveLength(0);
  });
});
