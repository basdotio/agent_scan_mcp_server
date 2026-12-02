/** loadConfig: the BAS Credit deployment the credit tools are pinned to (AGENT_SCAN_CREDIT_*). */
import { describe, it, expect, afterEach, vi } from "vitest";
import { loadConfig } from "../src/config.js";

const CREDIT_ENV = {
  AGENT_SCAN_CREDIT_CHAIN_ID: "97",
  AGENT_SCAN_CREDIT_POOL: "0x2222222222222222222222222222222222222222",
  AGENT_SCAN_CREDIT_TREASURY: "0x3333333333333333333333333333333333333333",
  AGENT_SCAN_CREDIT_BOND: "0x5555555555555555555555555555555555555555",
  AGENT_SCAN_CREDIT_ASSET: "0x4444444444444444444444444444444444444444",
  AGENT_SCAN_CREDIT_ROOT_ID: "1",
};

function env(vars: Record<string, string | undefined>): void {
  vi.stubEnv("AGENT_SCAN_API_BASE", "http://backend.test");
  for (const name of [...Object.keys(CREDIT_ENV), "AGENT_SCAN_CREDIT_RECORD_LOAN_LOOKUPS"]) vi.stubEnv(name, "");
  for (const [name, value] of Object.entries(vars)) vi.stubEnv(name, value ?? "");
}

afterEach(() => vi.unstubAllEnvs());

describe("loadConfig: BAS Credit deployment", () => {
  it("none set → credit tools not configured (null), the server still starts", () => {
    env({});
    expect(loadConfig().credit.deployment).toBeNull();
  });

  it("all set → pinned deployment, addresses lower-cased", () => {
    env({ ...CREDIT_ENV, AGENT_SCAN_CREDIT_POOL: "0xABCDEFABCDEFABCDEFABCDEFABCDEFABCDEFABCD" });
    expect(loadConfig().credit.deployment).toEqual({
      chainId: "97",
      pool: "0xabcdefabcdefabcdefabcdefabcdefabcdefabcd",
      treasury: CREDIT_ENV.AGENT_SCAN_CREDIT_TREASURY,
      bond: CREDIT_ENV.AGENT_SCAN_CREDIT_BOND,
      asset: CREDIT_ENV.AGENT_SCAN_CREDIT_ASSET,
      rootId: "1",
    });
  });

  it("partly set → fails fast naming what is missing", () => {
    env({ ...CREDIT_ENV, AGENT_SCAN_CREDIT_BOND: undefined, AGENT_SCAN_CREDIT_ROOT_ID: undefined });
    expect(() => loadConfig()).toThrow(/AGENT_SCAN_CREDIT_BOND.*AGENT_SCAN_CREDIT_ROOT_ID/);
  });

  it("credit_record loans lookups per call: default 5, configurable 0..20", () => {
    env(CREDIT_ENV);
    expect(loadConfig().credit.recordLoanLookups).toBe(5);
    vi.stubEnv("AGENT_SCAN_CREDIT_RECORD_LOAN_LOOKUPS", "2");
    expect(loadConfig().credit.recordLoanLookups).toBe(2);
    for (const bad of ["21", "-1", "many"]) {
      vi.stubEnv("AGENT_SCAN_CREDIT_RECORD_LOAN_LOOKUPS", bad);
      expect(() => loadConfig()).toThrow(/AGENT_SCAN_CREDIT_RECORD_LOAN_LOOKUPS/);
    }
  });

  it.each([
    ["chain id not BSC", { AGENT_SCAN_CREDIT_CHAIN_ID: "1" }],
    ["chain id not a number", { AGENT_SCAN_CREDIT_CHAIN_ID: "bsc" }],
    ["pool not an address", { AGENT_SCAN_CREDIT_POOL: "0x1234" }],
    ["treasury is the zero address", { AGENT_SCAN_CREDIT_TREASURY: `0x${"0".repeat(40)}` }],
    ["bond equals the pool", { AGENT_SCAN_CREDIT_BOND: CREDIT_ENV.AGENT_SCAN_CREDIT_POOL }],
    ["root id zero", { AGENT_SCAN_CREDIT_ROOT_ID: "0" }],
    ["root id not an integer", { AGENT_SCAN_CREDIT_ROOT_ID: "1.5" }],
  ])("invalid value fails fast: %s", (_name, patch) => {
    env({ ...CREDIT_ENV, ...patch });
    expect(() => loadConfig()).toThrow(/AGENT_SCAN_CREDIT_/);
  });
});
