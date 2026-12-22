import { describe, it, expect, afterEach, vi } from "vitest";
import { connect, ok, payload, allText, isError, nowSec, FORBIDDEN_WORDS } from "./harness.js";
import {
  ADDR,
  AGENT,
  PATH,
  ROUTE,
  SEL,
  U5,
  bondTransactions,
  consentMessage,
  consentTypedData,
  encodeCall,
  firstLineTx,
  lineReady,
  lineRejected,
  noLoans,
  tx,
} from "./fixtures.js";

const SIG = "0x" + "ab".repeat(65);

afterEach(() => vi.unstubAllGlobals());

type Client = Awaited<ReturnType<typeof connect>>["client"];
const requestLine = (client: Client, consent: unknown = consentMessage(), consent_sig = SIG) =>
  client.callTool({ name: "request_line", arguments: { agent_id: AGENT, consent, consent_sig } });

describe("request_line", () => {
  it("forwards consent + signature and returns the invite and the unsigned firstLine transaction", async () => {
    const signed = consentMessage();
    const expiry = nowSec() + 900;
    const { client, calls } = await connect({
      [ROUTE.line]: () => lineReady(signed, expiry, { invite_signature: "0xshould-not-leak" }),
      [ROUTE.loans]: () => noLoans(),
    });

    const res = await requestLine(client, signed);
    expect(isError(res)).toBe(false);

    const post = calls.find((c) => c.method === "POST")!;
    expect(post.path).toBe(PATH.line);
    expect(post.body).toEqual({ agent_id: AGENT, consent: signed, consent_sig: SIG });

    const out = payload(res);
    expect(out).toMatchObject({ ok: true, agent_id: AGENT, status: "ready", next_step: "send_transaction" });
    expect(out.invite).toEqual({
      basis: "agent_id",
      basis_label: "Agent ID (bond-free)",
      amount: U5,
      amount_u: "5",
      amount_usd: "5",
      bonded: false,
      expiry,
    });
    const sent = firstLineTx(signed, expiry);
    expect(out.transaction).toEqual({ chain_id: "56", to: ADDR.treasury, data: sent.data, value: "0", gas: 600000 });
    expect(out.checks.map((c: { id: string }) => c.id)).toEqual(["C-9", "C-10", "C-11", "C-12"]);
    expect(out.missing).toEqual([]);
    expect(out).not.toHaveProperty("invite_signature");
    const text = allText(res);
    expect(text).toContain("the owner sends it and pays the gas");
    expect(text).toContain(
      "baw contract-call preview --binanceChainId 56 --from <Agentic Wallet address> --to <to> --value 0 --inputData <data> --gasLimit <gas>",
    );
    expect(text).toContain("baw wallet chains --json");
    expect(text).toContain("holds no keys");
    expect(text).not.toContain("Open the credit line"); // backend description is not passed on
    for (const w of FORBIDDEN_WORDS) expect(text).not.toMatch(w);
  });

  it("accepts the whole EIP-712 consent from credit_eligibility and forwards only its message", async () => {
    const typed = consentTypedData();
    const { client, calls } = await connect({
      [ROUTE.line]: () => lineReady(typed.message, nowSec() + 900),
      [ROUTE.loans]: () => noLoans(),
    });
    const res = await requestLine(client, typed);
    expect(isError(res)).toBe(false);
    expect(calls.find((c) => c.method === "POST")!.body).toEqual({
      agent_id: AGENT,
      consent: typed.message,
      consent_sig: SIG,
    });
  });

  it("refuses a firstLine transaction that does not carry the submitted consent", async () => {
    const signed = consentMessage();
    const expiry = nowSec() + 900;
    const { client } = await connect({
      [ROUTE.line]: () =>
        lineReady(signed, expiry, {
          transaction: firstLineTx({ ...signed, owner: ADDR.recipient }, expiry),
        }),
      [ROUTE.loans]: () => noLoans(),
    });
    const res = await requestLine(client, signed);
    expect(isError(res)).toBe(true);
    expect(allText(res)).toContain("does not match");
  });

  it("refuses an invite that differs from what the transaction does", async () => {
    const signed = consentMessage();
    const expiry = nowSec() + 900;
    const { client } = await connect({
      [ROUTE.line]: () =>
        lineReady(signed, expiry, { invite: { basis: "agent_id", amount: "25000000000000000000", bonded: false, expiry } }),
      [ROUTE.loans]: () => noLoans(),
    });
    expect(isError(await requestLine(client, signed))).toBe(true);
  });

  it("refuses an invite whose amount_usd disagrees with the amount in the calldata (L5)", async () => {
    const signed = consentMessage();
    const expiry = nowSec() + 900;
    for (const invite of [
      { basis: "agent_id", amount: U5, amount_usd: "25", bonded: false, expiry },
      { basis: "agent_id", amount_usd: "25", bonded: false, expiry }, // no amount: compared with the calldata
    ]) {
      const { client } = await connect({
        [ROUTE.line]: () => lineReady(signed, expiry, { invite }),
        [ROUTE.loans]: () => noLoans(),
      });
      expect(isError(await requestLine(client, signed))).toBe(true);
    }
    const { client } = await connect({
      [ROUTE.line]: () => lineReady(signed, expiry, { invite: { basis: "agent_id", amount_usd: "5", bonded: false, expiry } }),
      [ROUTE.loans]: () => noLoans(),
    });
    expect(payload(await requestLine(client, signed)).invite).toMatchObject({ amount: U5, amount_usd: "5" });
  });

  it("surfaces BAD_SIGNATURE as a friendly message", async () => {
    const { client } = await connect({
      [ROUTE.line]: () => lineRejected("BAD_SIGNATURE", "sign_consent"),
      [ROUTE.loans]: () => noLoans(),
    });
    const out = payload(await requestLine(client));
    expect(out).toMatchObject({ ok: false, reason: "BAD_SIGNATURE", next_step: "sign_consent" });
    expect(out.message).toContain("signature");
    expect(out).not.toHaveProperty("transaction");
  });

  it("INVITE_PENDING with a transaction hands back the pending invite to send", async () => {
    const signed = consentMessage();
    const expiry = nowSec() + 600;
    const { client } = await connect({
      [ROUTE.line]: () =>
        lineRejected("INVITE_PENDING", "send_pending_transaction", {
          checks: [{ id: "C-11", status: "fail" }],
          invite: { basis: "agent_id", amount: U5, amount_usd: "5", bonded: false, expiry },
          transaction: firstLineTx(signed, expiry),
        }),
      [ROUTE.loans]: () => noLoans(),
    });
    const out = payload(await requestLine(client, signed));
    expect(out).toMatchObject({ ok: false, reason: "INVITE_PENDING", next_step: "send_pending_transaction" });
    expect(out.message).toContain("attached in transaction");
    expect(out.transaction).toMatchObject({ chain_id: "56", to: ADDR.treasury, value: "0", gas: 600000 });
    expect(out.invite).toMatchObject({ amount_u: "5", bonded: false, expiry });
    expect(out.instructions.join("\n")).toContain("earlier invitation, which has not expired yet");
  });

  it("INVITE_PENDING without a transaction explains why nothing can be sent", async () => {
    const { client } = await connect({
      [ROUTE.line]: () => lineRejected("INVITE_PENDING", "send_pending_transaction"),
      [ROUTE.loans]: () => noLoans(),
    });
    const out = payload(await requestLine(client));
    expect(out).not.toHaveProperty("transaction");
    expect(out.message).toContain("no sendable transaction can be attached");
  });

  it("NEED_BOND on line, as the backend serves it (code 1, status rejected, no tier), returns the bond transactions", async () => {
    const { client } = await connect({
      [ROUTE.line]: () => lineRejected("NEED_BOND", "deposit_bond", { bond_transactions: bondTransactions() }),
      [ROUTE.loans]: () => noLoans(),
    });
    const res = await requestLine(client);
    expect(isError(res), allText(res)).toBe(false);
    const out = payload(res);
    expect(out).toMatchObject({ ok: false, reason: "NEED_BOND", next_step: "deposit_bond" });
    expect(out).not.toHaveProperty("tier");
    expect(out.bond_transactions.map((t: { gas: number }) => t.gas)).toEqual([100000, 350000]);
    expect(out.instructions.join("\n")).toContain("lets the bond contract take 5 USDC");
  });

  describe("missing (same structure as credit_eligibility) is passed through", () => {
    it("on a NEED_BOND rejection with bond transactions, in the backend's order", async () => {
      const missing = ["AGENT_ID_TOO_NEW", "AGENT_TOO_NEW", "ENDPOINT_SILENT"];
      const { client } = await connect({
        [ROUTE.line]: () => lineRejected("NEED_BOND", "deposit_bond", { bond_transactions: bondTransactions(), missing }),
        [ROUTE.loans]: () => noLoans(),
      });
      expect(payload(await requestLine(client)).missing).toEqual(missing);
    });

    it("on a plain rejection and on the ready answer; [] when absent or not an array; non-codes dropped", async () => {
      const signed = consentMessage();
      const cases: Array<[() => unknown, string[]]> = [
        [() => lineRejected("EPOCH_FULL", "retry_at", { missing: ["AGENT_ID_USED"] }), ["AGENT_ID_USED"]],
        [() => lineRejected("EPOCH_FULL", "retry_at", { missing: undefined }), []],
        [() => lineRejected("BAD_SIGNATURE", "sign_consent", { missing: "NO_AGENT_ID" }), []],
        [() => lineReady(signed, nowSec() + 900, { missing: ["NO_AGENT_ID", "free text", 3] }), ["NO_AGENT_ID"]],
        [() => lineReady(signed, nowSec() + 900, { missing: null }), []],
      ];
      for (const [answer, want] of cases) {
        const { client } = await connect({ [ROUTE.line]: answer, [ROUTE.loans]: () => noLoans() });
        expect(payload(await requestLine(client, signed)).missing).toEqual(want);
      }
    });
  });

  it("NEED_BOND on line: refuses an approve that is not for the configured bond amount", async () => {
    const [, deposit] = bondTransactions();
    for (const amount of ["25000000000000000000", "4999999999999999999", (2n ** 256n - 1n).toString()]) {
      const { client } = await connect({
        [ROUTE.line]: () =>
          lineRejected("NEED_BOND", "deposit_bond", {
            bond_transactions: [tx(ADDR.token, encodeCall(SEL.approve, [ADDR.bond, amount]), 100000), deposit],
          }),
        [ROUTE.loans]: () => noLoans(),
      });
      expect(isError(await requestLine(client)), amount).toBe(true);
    }
  });

  it("NEED_BOND without bond transactions does not point at a field that is not there (L5)", async () => {
    const { client } = await connect({
      [ROUTE.line]: () => lineRejected("NEED_BOND", "deposit_bond"),
      [ROUTE.loans]: () => noLoans(),
    });
    const out = payload(await requestLine(client));
    expect(out).toMatchObject({ ok: false, reason: "NEED_BOND" });
    expect(out).not.toHaveProperty("bond_transactions");
    expect(out.message).not.toContain("bond_transactions");
    expect(out.message).toContain("credit_eligibility");
  });

  it("NEED_BOND with bond transactions points at them", async () => {
    const { client } = await connect({
      [ROUTE.line]: () => lineRejected("NEED_BOND", "deposit_bond", { bond_transactions: bondTransactions() }),
      [ROUTE.loans]: () => noLoans(),
    });
    expect(payload(await requestLine(client)).message).toContain("bond_transactions");
  });

  it("drops a transaction attached to any other rejection", async () => {
    const signed = consentMessage();
    const { client } = await connect({
      [ROUTE.line]: () =>
        lineRejected("EPOCH_FULL", "retry_at", { retry_at: nowSec() + 3600, transaction: firstLineTx(signed, nowSec()) }),
      [ROUTE.loans]: () => noLoans(),
    });
    const out = payload(await requestLine(client, signed));
    expect(out.reason).toBe("EPOCH_FULL");
    expect(out).not.toHaveProperty("transaction");
  });

  it("LINE_OPENED_THIS_EPOCH passes retry_at through and says when to apply again", async () => {
    const signed = consentMessage();
    const next = 1767225600; // 2026-01-01 00:00 UTC
    const { client } = await connect({
      [ROUTE.line]: () => lineRejected("LINE_OPENED_THIS_EPOCH", "retry_at", { retry_at: next }),
      [ROUTE.loans]: () => noLoans(),
    });
    const out = payload(await requestLine(client, signed));
    expect(out.reason).toBe("LINE_OPENED_THIS_EPOCH");
    expect(out.retry_at).toBe(next);
    expect(out).not.toHaveProperty("transaction");
    expect(out.message).toContain("next period");
    expect(out.message).toContain("2026-01-01 00:00 UTC");
  });

  it("refuses anything that looks like a private key and never calls the backend", async () => {
    const { client, calls } = await connect({ [ROUTE.line]: () => ok({}) });
    const key = "0x" + "1f".repeat(32);
    const res = await requestLine(client, consentMessage(), key);
    expect(isError(res)).toBe(true);
    const text = allText(res);
    expect(text).toContain("private key");
    expect(text).not.toContain(key); // never echo it back
    expect(calls).toHaveLength(0);
  });

  it("refuses a seed phrase in the signature field", async () => {
    const { client, calls } = await connect({ [ROUTE.line]: () => ok({}) });
    const words = Array.from({ length: 12 }, () => "abandon").join(" ");
    const res = await requestLine(client, consentMessage(), words);
    expect(isError(res)).toBe(true);
    expect(allText(res)).not.toContain("abandon");
    expect(calls).toHaveLength(0);
  });

  describe("refuses more secret shapes, without echoing or logging them (L5)", () => {
    const words = (sep: string, n = 12) => Array.from({ length: n }, () => "abandon").join(sep);
    const secrets: Array<[string, string]> = [
      ["64-byte hex (BIP-39 seed)", "0x" + "1f".repeat(64)],
      ["64-byte hex without 0x (ed25519 keypair)", "2e".repeat(64)],
      ["32-byte key with upper-case 0X", "0X" + "3d".repeat(32)],
      ["64-byte hex with upper-case 0X", "0X" + "4c".repeat(64)],
      ["comma-separated mnemonic", words(",")],
      ["comma-and-space mnemonic", words(", ")],
      ["newline-separated mnemonic", words("\n")],
      ["upper-case mnemonic", words(" ").toUpperCase()],
      ["24-word mnemonic with Chinese commas", words("，", 24)],
      ["quoted 32-byte key", `"0x${"5b".repeat(32)}"`],
    ];
    it.each(secrets)("%s", async (_name, secret) => {
      const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) =>
        vi.spyOn(console, m).mockImplementation(() => {}),
      );
      try {
        const { client, calls } = await connect({ [ROUTE.line]: () => ok({}) });
        const res = await requestLine(client, consentMessage(), secret);
        expect(isError(res)).toBe(true);
        const text = allText(res);
        expect(text).toContain("private key");
        expect(text).not.toContain(secret);
        expect(text.toLowerCase()).not.toContain("abandon");
        expect(calls).toHaveLength(0);
        const logged = spies.flatMap((s) => s.mock.calls.flat().map(String)).join("\n").toLowerCase();
        expect(logged).not.toContain(secret.toLowerCase().replace(/^"|"$/g, "").slice(2, 40));
        expect(logged).not.toContain("abandon");
      } finally {
        for (const s of spies) s.mockRestore();
      }
    });

    it("still accepts a real 65-byte signature", async () => {
      const signed = consentMessage();
      const { client } = await connect({
        [ROUTE.line]: () => lineReady(signed, nowSec() + 900),
        [ROUTE.loans]: () => noLoans(),
      });
      expect(isError(await requestLine(client, signed, "0x" + "ab".repeat(65)))).toBe(false);
    });
  });

  it("checks the consent locally (agent mismatch, premium, expired) before calling the backend", async () => {
    const { client, calls } = await connect({ [ROUTE.line]: () => ok({}) });
    const cases = [
      consentMessage({ agentId: "999" }),
      consentMessage({ maxPremiumBps: "1" }),
      consentMessage({ deadline: String(nowSec() - 10) }),
    ];
    for (const c of cases) expect(isError(await requestLine(client, c))).toBe(true);
    expect(calls).toHaveLength(0);
  });

  it("refuses consent addresses with a wrong EIP-55 checksum before calling the backend (L5)", async () => {
    const { client, calls } = await connect({ [ROUTE.line]: () => ok({}) });
    const badOwner = "0x5aaeb6053F3E94C9b9A09f33669435E7Ef1BeAed";
    await expect(requestLine(client, consentMessage({ owner: badOwner }))).rejects.toThrow();
    const typed = consentTypedData();
    await expect(
      requestLine(client, { ...typed, domain: { ...typed.domain, verifyingContract: "0xaBCDefaBCDefabcdefabcdefabcdefabcdefabcd" } }),
    ).rejects.toThrow();
    expect(calls).toHaveLength(0);
  });

  it("does not accept unknown fields inside consent (e.g. a key)", async () => {
    const { client, calls } = await connect({ [ROUTE.line]: () => ok({}) });
    await expect(requestLine(client, { ...consentMessage(), privateKey: "0x01" })).rejects.toThrow();
    await expect(
      requestLine(client, { ...consentTypedData(), privateKey: "0x01" }),
    ).rejects.toThrow();
    expect(calls).toHaveLength(0);
  });

  it("refuses a malformed transaction from the backend rather than passing it on", async () => {
    const signed = consentMessage();
    const expiry = nowSec() + 900;
    const bad = [
      { ...firstLineTx(signed, expiry), to: "0xnope" },
      { ...firstLineTx(signed, expiry), value: "1" },
      { ...firstLineTx(signed, expiry), chain_id: "1" },
      { ...firstLineTx(signed, expiry), gas: undefined },
    ];
    for (const transaction of bad) {
      const { client } = await connect({
        [ROUTE.line]: () => lineReady(signed, expiry, { transaction }),
        [ROUTE.loans]: () => noLoans(),
      });
      const res = await requestLine(client, signed);
      expect(isError(res)).toBe(true);
      expect(allText(res)).not.toContain("0xnope");
    }
  });
});
