/**
 * consent_sig normalization (request_line). Binance Agentic Wallet's
 * `baw sign-message execute --json` returns `signature` as hex without 0x and the
 * recovery id apart, in `signatureRecovery` (binance-skills-hub
 * binance-agentic-wallet/references/external-sign.md, example "01"); the docs elide
 * whether `signature` is 64 (r‖s) or 65 (r‖s‖v) bytes. The pool (OZ ECDSA) takes
 * 65 bytes with v 27/28. Not yet verified with a real Agentic Wallet.
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { SECRET_REFUSED, validateSignature } from "../../src/credit/secrets.js";
import { CreditInputError } from "../../src/credit/errors.js";
import { connect, isError, nowSec } from "./harness.js";
import { AGENT, ROUTE, consentMessage, lineReady, loansPage } from "./fixtures.js";

const R = "11".repeat(32);
const S = "22".repeat(32); // low s
const RS = R + S; // 64 bytes

afterEach(() => vi.unstubAllGlobals());

describe("validateSignature without a recovery id: only the 0x prefix is added", () => {
  it.each([
    ["0x-prefixed 65 bytes", `0x${RS}1b`, `0x${RS}1b`],
    ["65 bytes without 0x", `${RS}1c`, `0x${RS}1c`],
    ["0X prefix", `0X${RS}1b`, `0x${RS}1b`],
    ["v 0 is left alone (a contract wallet's signature may end in 0 or 1)", `${RS}00`, `0x${RS}00`],
    ["a longer ERC-1271 signature", "ab".repeat(100), `0x${"ab".repeat(100)}`],
  ])("%s", (_name, input, want) => {
    expect(validateSignature(input)).toBe(want);
  });

  it("64 bytes without a recovery id is refused as secret-shaped (BIP-39 seed / ed25519 key)", () => {
    expect(() => validateSignature(RS)).toThrow(SECRET_REFUSED);
    expect(() => validateSignature(`0x${RS}`)).toThrow(SECRET_REFUSED);
  });

  it("not hex, or too short, is refused", () => {
    expect(() => validateSignature("0x1234")).toThrow(CreditInputError);
    expect(() => validateSignature(`${RS}1`)).toThrow(CreditInputError); // odd length
    expect(() => validateSignature(`zz${RS}`)).toThrow(CreditInputError);
  });
});

describe("validateSignature with baw's signatureRecovery", () => {
  it.each([
    ["64 bytes + 01", RS, "01", `0x${RS}1c`],
    ["64 bytes + 00", RS, "00", `0x${RS}1b`],
    ["64 bytes + 1c", RS, "1c", `0x${RS}1c`],
    ["64 bytes + 0x1B", RS, "0x1B", `0x${RS}1b`],
    ["64 bytes + decimal 1", RS, "1", `0x${RS}1c`],
    ["64 bytes + decimal 27", RS, "27", `0x${RS}1b`],
    ["0x-prefixed 64 bytes + 01", `0x${RS}`, "01", `0x${RS}1c`],
    ["65 bytes ending 01 + 01", `${RS}01`, "01", `0x${RS}1c`],
    ["65 bytes ending 00 + 00", `${RS}00`, "00", `0x${RS}1b`],
    ["65 bytes ending 1b + 00", `0x${RS}1b`, "00", `0x${RS}1b`],
  ])("%s → 65 bytes, v 27/28", (_name, sig, rec, want) => {
    expect(validateSignature(sig, rec)).toBe(want);
  });

  it("refuses a recovery id that disagrees with the signature's own v", () => {
    expect(() => validateSignature(`${RS}1b`, "01")).toThrow(/disagree/);
    expect(() => validateSignature(`${RS}00`, "1c")).toThrow(/disagree/);
  });

  it.each(["02", "29", "1d", "abc", "", "0x"])("refuses recovery %j", (rec) => {
    expect(() => validateSignature(RS, rec)).toThrow(CreditInputError);
  });

  it("refuses a 65-byte signature whose v is not 0, 1, 27 or 28", () => {
    expect(() => validateSignature(`${RS}05`, "00")).toThrow(CreditInputError);
  });

  it("refuses other lengths: a recovery id only applies to a 64- or 65-byte ECDSA signature", () => {
    expect(() => validateSignature("ab".repeat(100), "01")).toThrow(/64 or 65 bytes/);
  });

  it("still refuses a 32-byte key and a mnemonic, recovery id or not", () => {
    expect(() => validateSignature("aa".repeat(32), "01")).toThrow(SECRET_REFUSED);
    const words = "abandon ".repeat(11) + "about";
    expect(() => validateSignature(words, "01")).toThrow(SECRET_REFUSED);
  });

  it("never changes s", () => {
    const highS = R + "ff".repeat(32); // the backend refuses high s; we do not "fix" it
    expect(validateSignature(highS, "01")).toBe(`0x${highS}1c`);
  });
});

describe("request_line forwards the normalized signature", () => {
  it("baw's 64-byte signature without 0x + signatureRecovery reaches the backend as 65 bytes, v 28", async () => {
    const signed = consentMessage();
    const { client, calls } = await connect({
      [ROUTE.line]: () => lineReady(signed, nowSec() + 900),
      [ROUTE.loans]: () => loansPage([]),
    });
    const res = await client.callTool({
      name: "request_line",
      arguments: { agent_id: AGENT, consent: signed, consent_sig: RS, consent_sig_recovery: "01" },
    });
    expect(isError(res)).toBe(false);
    const post = calls.find((c) => c.method === "POST")!;
    expect((post.body as { consent_sig: string }).consent_sig).toBe(`0x${RS}1c`);
  });
});
