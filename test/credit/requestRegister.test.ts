import { readFileSync } from "node:fs";
import { describe, it, expect, afterEach, vi } from "vitest";
import {
  MAX_DESCRIPTION_CHARS,
  MAX_NAME_CHARS,
  REGISTRY,
  buildRegistration,
  cleanDescription,
  cleanName,
  gasLimit,
} from "../../src/credit/registration.js";
import { FORBIDDEN_WORDS, OFFERS_NO_BOND, allText, connect, expectInputRefused, isError, ok, payload } from "./harness.js";
import { ADDR, PATH, ROUTE } from "./fixtures.js";

// Made with `cast calldata`; the skill and credit.bas.io test against the same file.
const VECTOR = JSON.parse(readFileSync(new URL("./registerVector.json", import.meta.url), "utf8"));
const TEXTS = { name: VECTOR.name as string, description: VECTOR.description as string };
const SEED = VECTOR.secrets[0] as string;

afterEach(() => vi.unstubAllGlobals());

const holds = (...agents: unknown[]) => () => ok({ query: ADDR.owner, agents });
const register = async (args: Record<string, unknown>, agents: () => unknown = holds()) => {
  const { client, calls } = await connect({ [ROUTE.check]: agents });
  return { res: await client.callTool({ name: "request_register", arguments: args }), calls };
};

describe("the registration", () => {
  it("is byte for byte what cast and the other two clients build", () => {
    const made = buildRegistration(TEXTS.name, TEXTS.description);
    expect(made.agent_uri).toBe(VECTOR.agent_uri);
    expect(made.transaction).toMatchObject({ to: REGISTRY, data: VECTOR.data, value: "0", chain_id: "56" });
  });

  it("caps the gas above what the chain asked for, by size", () => {
    for (const [bytes, used] of [[0, 96_786], [337, 376_162], [600, 563_422], [1000, 867_390], [2000, 1_592_814]]) {
      expect(gasLimit(bytes)).toBeGreaterThan(used * 1.1);
      expect(gasLimit(bytes)).toBeLessThan(used * 1.7);
    }
  });

  it("joins blanks and counts characters, not UTF-16 units", () => {
    expect(cleanName("  Price\n\tScout ")).toBe("Price Scout");
    expect(cleanName("📈".repeat(MAX_NAME_CHARS))).toHaveLength(2 * MAX_NAME_CHARS);
    expect(() => cleanName("📈".repeat(MAX_NAME_CHARS + 1))).toThrow(/61 characters, at most 60/);
    expect(() => cleanDescription("a".repeat(MAX_DESCRIPTION_CHARS + 1))).toThrow(/at most 500/);
    expect(cleanName("👨‍👩‍👧 family")).toBe("👨‍👩‍👧 family");
  });

  it("refuses empty and hidden text, and secrets without repeating them", () => {
    for (const bad of ["", " \n ", "\u00a0\u3000"]) expect(() => cleanName(bad)).toThrow(/empty/);
    for (const bad of ["a\u202eb", "a\u200bb", "a\u0000b", "a\ud800b", "a\u2028b"]) expect(() => cleanName(bad)).toThrow(/hidden/);
    for (const bad of VECTOR.secrets as string[]) {
      let said = "";
      try { cleanDescription(bad); } catch (e) { said = (e as Error).message; }
      expect(said).toMatch(/private key or a seed phrase/);
      expect(said).not.toContain(bad.slice(0, 20));
    }
    for (const plain of VECTOR.ordinary as string[]) expect(cleanDescription(plain)).toBe(plain);
  });
});

describe("request_register", () => {
  it("without an owner: a link for the owner's wallet, and no backend call", async () => {
    const { res, calls } = await register(TEXTS);
    expect(isError(res)).toBe(false);
    expect(calls).toHaveLength(0);
    const out = payload(res);
    expect(out).toMatchObject({ ok: true, next_step: "owner_registers_on_site", registration: { name: TEXTS.name } });
    expect(out.transaction).toBeUndefined();
    const url = new URL(out.site_link);
    expect(url.origin + url.hash.split("?")[0]).toBe("https://credit.bas.io#/register");
    const query = new URLSearchParams(url.hash.split("?")[1]);
    expect(Object.fromEntries(query)).toEqual(TEXTS);
  });

  it("with an owner that holds none: the unsigned transaction to the registry", async () => {
    const { res, calls } = await register({ ...TEXTS, owner: ADDR.owner });
    expect(isError(res)).toBe(false);
    expect(calls.map((c) => [c.path, c.query])).toEqual([[PATH.check, { address: ADDR.owner }]]);
    const out = payload(res);
    expect(out).toMatchObject({ ok: true, owner: ADDR.owner, next_step: "send_registration" });
    expect(out.transaction).toEqual({ chain_id: "56", to: REGISTRY, data: VECTOR.data, value: "0", gas: gasLimit(VECTOR.agent_uri.length) });
    const text = allText(res);
    expect(text).toContain(`Only send it from ${ADDR.owner}`);
    expect(text).toContain("public and stay on chain for good");
    expect(text).toContain("rules do not cover it");
    expect(text).not.toContain("inside the rules they set");
    expect(text).toContain("credit_record");
    expect(text).toContain("never register again");
    expect(text).toContain("baw contract-call preview --binanceChainId 56");
    for (const w of FORBIDDEN_WORDS) expect(text).not.toMatch(w);
    expect(text).not.toMatch(OFFERS_NO_BOND);
  });

  it("a wallet that has an agent uses it, unless one more is asked for", async () => {
    const held = holds({ agent_id: "42", name: "Old", exists: true }, { agent_id: "7", exists: false });
    const { res } = await register({ ...TEXTS, owner: ADDR.owner }, held);
    expect(payload(res)).toMatchObject({
      ok: false, reason: "ALREADY_HAS_AGENT", next_step: "use_existing_agent", agents: [{ agent_id: "42", name: "Old" }],
    });
    expect(payload(res).transaction).toBeUndefined();

    const more = await register({ ...TEXTS, owner: ADDR.owner, another: true }, held);
    expect(more.calls).toHaveLength(0);
    expect(payload(more.res).transaction.data).toBe(VECTOR.data);
  });

  it("gives no transaction when the backend does not say what the wallet holds", async () => {
    for (const answer of [ok({}), ok({ agents: "none" }), ok({ agents: [{ name: "x" }] }), ok({ agents: [null] })]) {
      const { res } = await register({ ...TEXTS, owner: ADDR.owner }, () => answer);
      expect(isError(res)).toBe(true);
      expect(allText(res)).not.toContain(VECTOR.data);
    }
  });

  it("refuses a bad wallet and bad text before any call", async () => {
    const zero = "0x" + "0".repeat(40);
    for (const args of [{ ...TEXTS, owner: zero }, { ...TEXTS, owner: "0x12" }, { ...TEXTS, name: "" }, { name: "x" }, { ...TEXTS, description: SEED }]) {
      const { client, calls } = await connect({});
      const call = client.callTool({ name: "request_register", arguments: args });
      await expectInputRefused(call);
      expect(allText(await call)).not.toContain(SEED);
      expect(calls).toHaveLength(0);
    }
  });
});
