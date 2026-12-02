import { describe, it, expect, afterEach, vi } from "vitest";
import {
  connect,
  ok,
  reject,
  payload,
  allText,
  isError,
  noRecord,
  nowSec,
  tx,
  ADDR,
  FORBIDDEN_WORDS,
} from "./harness.js";

const LINE = "POST /agent/api/credit/line";
const CHECK = "GET /agent/api/credit/check";

const consent = (overrides: Record<string, unknown> = {}) => ({
  agentId: "12345",
  sponsorId: "1",
  owner: ADDR.owner,
  maxPremiumBps: "0",
  nonce: "0",
  deadline: String(nowSec() + 3600),
  ...overrides,
});
const SIG = "0x" + "ab".repeat(65);

afterEach(() => vi.unstubAllGlobals());

describe("request_line", () => {
  it("forwards consent + signature and returns only the unsigned firstLine tx", async () => {
    const expiry = nowSec() + 900;
    const { client, calls } = await connect({
      [LINE]: () =>
        ok({
          agent_id: "12345",
          basis: "agent_id",
          amount: "5000000000000000000",
          bonded: false,
          expiry,
          tx: tx(ADDR.treasury, 600000),
          invite_signature: "0xshould-not-leak",
        }),
      [CHECK]: () => noRecord(),
    });

    const signed = consent();
    const res = await client.callTool({
      name: "request_line",
      arguments: { agent_id: "12345", consent: signed, consent_sig: SIG },
    });
    expect(isError(res)).toBe(false);

    const post = calls.find((c) => c.method === "POST")!;
    expect(post.path).toBe("/agent/api/credit/line");
    expect(post.body).toEqual({ agent_id: "12345", consent: signed, consent_sig: SIG });

    const out = payload(res);
    expect(out.ok).toBe(true);
    expect(out.amount_u).toBe("5");
    expect(out.tx).toEqual({ to: ADDR.treasury, data: "0xabcdef01", value: "0", gas: "600000" });
    expect(out.expiry).toBe(expiry);
    expect(out).not.toHaveProperty("invite_signature");
    const text = allText(res);
    expect(text).toContain("owner 自己发出");
    expect(text).toContain("不持有密钥");
    for (const w of FORBIDDEN_WORDS) expect(text).not.toContain(w);
  });

  it("surfaces BAD_SIGNATURE as a friendly message", async () => {
    const { client } = await connect({
      [LINE]: () => reject("BAD_SIGNATURE"),
      [CHECK]: () => noRecord(),
    });
    const res = await client.callTool({
      name: "request_line",
      arguments: { agent_id: "12345", consent: consent(), consent_sig: SIG },
    });
    const out = payload(res);
    expect(out.ok).toBe(false);
    expect(out.reason).toBe("BAD_SIGNATURE");
    expect(out.message).toContain("签名");
  });

  it("INVITE_PENDING hands back the existing pending tx instead of a new one", async () => {
    const { client } = await connect({
      [LINE]: () => reject("INVITE_PENDING", { tx: tx(ADDR.treasury), expiry: nowSec() + 600 }),
      [CHECK]: () => noRecord(),
    });
    const res = await client.callTool({
      name: "request_line",
      arguments: { agent_id: "12345", consent: consent(), consent_sig: SIG },
    });
    const out = payload(res);
    expect(out.reason).toBe("INVITE_PENDING");
    expect(out.tx.to).toBe(ADDR.treasury);
  });

  it("refuses anything that looks like a private key and never calls the backend", async () => {
    const { client, calls } = await connect({ [LINE]: () => ok({}) });
    const key = "0x" + "1f".repeat(32);
    const res = await client.callTool({
      name: "request_line",
      arguments: { agent_id: "12345", consent: consent(), consent_sig: key },
    });
    expect(isError(res)).toBe(true);
    const text = allText(res);
    expect(text).toContain("私钥");
    expect(text).not.toContain(key); // never echo it back
    expect(calls).toHaveLength(0);
  });

  it("refuses a seed phrase in the signature field", async () => {
    const { client, calls } = await connect({ [LINE]: () => ok({}) });
    const words = Array.from({ length: 12 }, () => "abandon").join(" ");
    const res = await client.callTool({
      name: "request_line",
      arguments: { agent_id: "12345", consent: consent(), consent_sig: words },
    });
    expect(isError(res)).toBe(true);
    expect(allText(res)).not.toContain("abandon");
    expect(calls).toHaveLength(0);
  });

  it("checks the consent locally (agent mismatch, premium, expired) before calling the backend", async () => {
    const { client, calls } = await connect({ [LINE]: () => ok({}) });
    const cases = [
      consent({ agentId: "999" }),
      consent({ maxPremiumBps: "1" }),
      consent({ deadline: String(nowSec() - 10) }),
    ];
    for (const c of cases) {
      const res = await client.callTool({
        name: "request_line",
        arguments: { agent_id: "12345", consent: c, consent_sig: SIG },
      });
      expect(isError(res)).toBe(true);
    }
    expect(calls).toHaveLength(0);
  });

  it("does not accept unknown fields inside consent (e.g. a key)", async () => {
    const { client, calls } = await connect({ [LINE]: () => ok({}) });
    await expect(
      client.callTool({
        name: "request_line",
        arguments: { agent_id: "12345", consent: { ...consent(), privateKey: "0x01" }, consent_sig: SIG },
      }),
    ).rejects.toThrow();
    expect(calls).toHaveLength(0);
  });

  it("refuses a malformed tx from the backend rather than passing it on", async () => {
    const { client } = await connect({
      [LINE]: () => ok({ agent_id: "12345", amount: "5000000000000000000", tx: { ...tx(ADDR.treasury), to: "0xnope" } }),
      [CHECK]: () => noRecord(),
    });
    const res = await client.callTool({
      name: "request_line",
      arguments: { agent_id: "12345", consent: consent(), consent_sig: SIG },
    });
    expect(isError(res)).toBe(true);
    expect(allText(res)).not.toContain("0xnope");
  });
});
