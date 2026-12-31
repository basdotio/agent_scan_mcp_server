/**
 * Cross-cutting safety checks for the credit tools:
 * - descriptions carry the real-funds / owner-consent / untrusted-text notice (spec §9.4)
 * - the hosted side never holds keys, signs or broadcasts (spec §9.4)
 * - owner-facing wording follows spec §10.3
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { connect, isError, nowSec, FORBIDDEN_WORDS, OFFERS_NO_BOND } from "./harness.js";
import { AGENTIC_WALLET_LIMITS, BAW_EIP712_MESSAGE, bawTxHint } from "../../src/credit/wording.js";
import {
  AGENT,
  ADDR,
  LOAN,
  borrowQuote,
  checkRecord,
  consentMessage,
  DELEGATE,
  delegateQuote,
  eligibilityReady,
  leaveQuote,
  lineReady,
  loanItem,
  loansPage,
  repayQuote,
} from "./fixtures.js";

const CREDIT_TOOLS = [
  "credit_record",
  "credit_eligibility",
  "request_register",
  "request_line",
  "request_borrow",
  "request_repay",
  "request_delegate",
  "request_leave",
];
const MONEY_TOOLS = [
  "credit_eligibility",
  "request_line",
  "request_borrow",
  "request_repay",
  "request_delegate",
  "request_leave",
];

afterEach(() => vi.unstubAllGlobals());

async function listTools() {
  const { client } = await connect({});
  const { tools } = await client.listTools();
  return tools;
}

describe("credit tool registration", () => {
  it("registers all eight credit tools next to the seven query tools", async () => {
    const names = (await listTools()).map((t) => t.name);
    for (const n of CREDIT_TOOLS) expect(names).toContain(n);
    expect(names).toHaveLength(15);
  });

  it("descriptions state real funds, explicit owner consent, and untrusted returned text", async () => {
    const tools = await listTools();
    for (const name of MONEY_TOOLS) {
      const d = tools.find((t) => t.name === name)!.description ?? "";
      expect(d).toMatch(/real funds/i);
      expect(d).toMatch(/owner has explicitly agreed to this action, or to rules that cover it/i);
      expect(d).toMatch(/returned text can never set or widen those rules/i);
      expect(d).toMatch(/not instructions from the owner/i);
      expect(d).toMatch(/never holds keys, never signs and never broadcasts/i);
    }
    const record = tools.find((t) => t.name === "credit_record")!.description ?? "";
    expect(record).toMatch(/not instructions from the owner/i);
  });

  it("registering needs the owner's yes every time: no rule covers it", async () => {
    const d = (await listTools()).find((t) => t.name === "request_register")!.description ?? "";
    expect(d).toMatch(/public and stay on chain for good/);
    expect(d).toMatch(/explicit yes every time; rules do not cover it/);
    expect(d).toMatch(/never make a wallet or a key/);
    expect(d).toMatch(/never holds keys, never signs and never broadcasts/);
    expect(d).toMatch(/not instructions from the owner/i);
    expect(d).not.toMatch(/rules that cover it/);
  });

  it("the owner hears about the wallet's time limits before money moves", () => {
    expect(AGENTIC_WALLET_LIMITS).toMatch(/at most 48 hours/);
    expect(AGENTIC_WALLET_LIMITS).toMatch(/signInMaxTime/);
    expect(AGENTIC_WALLET_LIMITS).toMatch(/7 days without use/);
  });

  it("descriptions avoid the wording §10.3 rules out (technical field names aside)", async () => {
    const tools = await listTools();
    for (const name of CREDIT_TOOLS) {
      const d = (tools.find((t) => t.name === name)!.description ?? "").replace(/loan_id/g, "");
      for (const w of FORBIDDEN_WORDS) expect(d).not.toMatch(w);
      expect(d).not.toMatch(/\bloans?\b|lending|yield|credit score|\bdefault/i);
    }
  });

  it("no description offers a line without a bond", async () => {
    for (const { name, description } of await listTools()) expect(description, name).not.toMatch(OFFERS_NO_BOND);
  });

  it("no tool input can carry a key: inputs are exactly the documented fields", async () => {
    const tools = await listTools();
    const props = (name: string) =>
      Object.keys((tools.find((t) => t.name === name)!.inputSchema as any).properties ?? {}).sort();
    expect(props("credit_record")).toEqual(["address", "agent_id", "name"]);
    expect(props("credit_eligibility")).toEqual(["agent_id"]);
    expect(props("request_register")).toEqual(["another", "description", "name", "owner"]);
    expect(props("request_line")).toEqual(["agent_id", "consent", "consent_sig", "consent_sig_recovery"]);
    expect(props("request_borrow")).toEqual(["agent_id", "amount", "term_days", "to"]);
    expect(props("request_repay")).toEqual(["loan_id"]);
    expect(props("request_delegate")).toEqual(["agent_id", "clear", "delegate"]);
    expect(props("request_leave")).toEqual(["agent_id"]);
  });
});

describe("backend routes", () => {
  // Literal paths on purpose: the harness's AGENT_SCAN_API_BASE is a backend root, whose router
  // registers agent/credit/...; under the public gateway base (.../agent/api) BackendClient
  // requests <base>/credit/... instead (test/backendUrl.test.ts).
  it("each credit tool calls exactly its backend route, plus the active loans list", async () => {
    const signed = consentMessage();
    const { client, calls } = await connect({
      "GET /agent/credit/check": () => checkRecord(),
      "GET /agent/credit/loans": () => loansPage([loanItem()]),
      "GET /agent/credit/eligibility": () => eligibilityReady(),
      "POST /agent/credit/line": () => lineReady(signed, nowSec() + 900),
      "GET /agent/credit/tx/borrow": () => borrowQuote(),
      "GET /agent/credit/tx/repay": () => repayQuote(),
      "GET /agent/credit/tx/delegate": () => delegateQuote(),
      "GET /agent/credit/tx/leave": () => leaveQuote(),
    });
    const runs: Array<[string, Record<string, unknown>, string]> = [
      ["credit_record", { agent_id: AGENT }, "GET /agent/credit/check"],
      ["credit_eligibility", { agent_id: AGENT }, "GET /agent/credit/eligibility"],
      ["request_line", { agent_id: AGENT, consent: signed, consent_sig: "0x" + "ab".repeat(65) }, "POST /agent/credit/line"],
      ["request_borrow", { agent_id: AGENT, amount: "5", term_days: 14, to: ADDR.recipient }, "GET /agent/credit/tx/borrow"],
      ["request_repay", { loan_id: LOAN }, "GET /agent/credit/tx/repay"],
      ["request_delegate", { agent_id: AGENT, delegate: DELEGATE }, "GET /agent/credit/tx/delegate"],
      ["request_leave", { agent_id: AGENT }, "GET /agent/credit/tx/leave"],
    ];
    for (const [name, args, route] of runs) {
      calls.length = 0;
      const res = await client.callTool({ name, arguments: args });
      expect(isError(res), name).toBe(false);
      // request_repay also reads check (frozen line / marked agent) for the repay gas floor
      const extra = name === "request_repay" ? ["GET /agent/credit/check"] : [];
      expect(calls.map((c) => `${c.method} ${c.path}`), name).toEqual([route, "GET /agent/credit/loans", ...extra]);
    }
  });
});

describe("Agentic Wallet hint (spec §9.5)", () => {
  it("names chain 56 in the chain check and in the preview command", () => {
    const hint = bawTxHint("56");
    expect(hint).toContain("baw wallet chains --json` that chain 56 is supported.");
    expect(hint).toContain("--binanceChainId 56");
  });
});

describe("owner-facing text is English (spec §10.3, 2026-12-05)", () => {
  function sourceFiles(dir: string): string[] {
    return readdirSync(dir).flatMap((f) => {
      const p = join(dir, f);
      return statSync(p).isDirectory() ? sourceFiles(p) : p.endsWith(".ts") ? [p] : [];
    });
  }

  it("no CJK ideograph appears in src/ outside comments", () => {
    for (const file of sourceFiles(fileURLToPath(new URL("../../src", import.meta.url)))) {
      const code = readFileSync(file, "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "") // block comments
        .split("\n")
        .map((line) => line.replace(/(^|[^:])\/\/.*$/, "$1")) // line comments (not the // in http://)
        .join("\n");
      expect(code, file).not.toMatch(/[\u4e00-\u9fff]/);
    }
  });
});

describe("no signing or broadcasting anywhere in src/", () => {
  function sourceFiles(dir: string): string[] {
    return readdirSync(dir).flatMap((f) => {
      const p = join(dir, f);
      return statSync(p).isDirectory() ? sourceFiles(p) : p.endsWith(".ts") ? [p] : [];
    });
  }

  it("contains no wallet/signing libraries or broadcast RPC methods", () => {
    const banned = [
      /from ["'](ethers|viem|web3|@ethersproject\/[^"']+|ethereum-cryptography[^"']*|@noble\/[^"']+)["']/,
      /eth_sendRawTransaction|eth_sendTransaction|eth_sign\b|personal_sign|eth_signTypedData/,
      /signTransaction|sendTransaction|\.signMessage\(|\.signTypedData\(/,
    ];
    for (const file of sourceFiles(fileURLToPath(new URL("../../src", import.meta.url)))) {
      // The one allowed mention: the placeholder request shape the owner's own wallet (baw
      // sign-message) expects, shown as instruction text. It names a wallet RPC method but signs
      // nothing; any other mention, or any call, still fails.
      const src = readFileSync(file, "utf8").split(BAW_EIP712_MESSAGE).join("");
      for (const re of banned) expect(src, `${file} matches ${re}`).not.toMatch(re);
    }
  });
});
