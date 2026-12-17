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
  AGENT_SCAN_CREDIT_BOND_AMOUNT: "5000000000000000000",
};

/** USDC on BSC mainnet (18 decimals). */
const BSC_USDC = "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d";

function env(vars: Record<string, string | undefined>): void {
  vi.stubEnv("AGENT_SCAN_API_BASE", "http://backend.test");
  const optional = ["AGENT_SCAN_CREDIT_RECORD_LOAN_LOOKUPS", "AGENT_SCAN_CREDIT_MAX_PRINCIPAL", "AGENT_SCAN_CREDIT_MAX_FEE_BPS", "HOST"];
  for (const name of [...Object.keys(CREDIT_ENV), ...optional]) vi.stubEnv(name, "");
  for (const [name, value] of Object.entries(vars)) vi.stubEnv(name, value ?? "");
}

afterEach(() => vi.unstubAllEnvs());

describe("loadConfig: BAS Credit deployment", () => {
  it("none set → credit tools not configured (null), the server still starts", () => {
    env({});
    expect(loadConfig().credit.deployment).toBeNull();
  });

  it("all set → pinned deployment, addresses lower-cased (checksummed input accepted)", () => {
    env({
      ...CREDIT_ENV,
      AGENT_SCAN_CREDIT_POOL: "0xABCDEFABCDEFABCDEFABCDEFABCDEFABCDEFABCD",
      AGENT_SCAN_CREDIT_TREASURY: "0x5FC8d32690cc91D4c39d9d3abcBD16989F875707",
    });
    expect(loadConfig().credit.deployment).toEqual({
      chainId: "97",
      pool: "0xabcdefabcdefabcdefabcdefabcdefabcdefabcd",
      treasury: "0x5fc8d32690cc91d4c39d9d3abcbd16989f875707",
      bond: CREDIT_ENV.AGENT_SCAN_CREDIT_BOND,
      asset: CREDIT_ENV.AGENT_SCAN_CREDIT_ASSET,
      rootId: "1",
      bondAmount: "5000000000000000000",
    });
  });

  it("repay caps: max principal default 25 USDC, max fee default 500 bps (5%), both configurable", () => {
    env(CREDIT_ENV);
    expect(loadConfig().credit).toMatchObject({ maxPrincipal: "25000000000000000000", maxFeeBps: 500 });
    vi.stubEnv("AGENT_SCAN_CREDIT_MAX_PRINCIPAL", "100000000000000000000");
    vi.stubEnv("AGENT_SCAN_CREDIT_MAX_FEE_BPS", "200");
    expect(loadConfig().credit).toMatchObject({ maxPrincipal: "100000000000000000000", maxFeeBps: 200 });
    for (const bad of ["0", "25.5", "25e18", "many"]) {
      vi.stubEnv("AGENT_SCAN_CREDIT_MAX_PRINCIPAL", bad);
      expect(() => loadConfig(), bad).toThrow(/AGENT_SCAN_CREDIT_MAX_PRINCIPAL/);
    }
    vi.stubEnv("AGENT_SCAN_CREDIT_MAX_PRINCIPAL", "");
    for (const bad of ["10001", "-1", "five"]) {
      vi.stubEnv("AGENT_SCAN_CREDIT_MAX_FEE_BPS", bad);
      expect(() => loadConfig(), bad).toThrow(/AGENT_SCAN_CREDIT_MAX_FEE_BPS/);
    }
  });

  it("the bond amount is the seventh required setting", () => {
    env({ ...CREDIT_ENV, AGENT_SCAN_CREDIT_BOND_AMOUNT: undefined });
    expect(() => loadConfig()).toThrow(/missing AGENT_SCAN_CREDIT_BOND_AMOUNT/);
    env({ AGENT_SCAN_CREDIT_BOND_AMOUNT: "5000000000000000000" });
    expect(() => loadConfig()).toThrow(/incomplete/);
  });

  it("chain 56: the asset must be BSC USDC (any letter case), anything else fails fast naming it", () => {
    for (const asset of [BSC_USDC, BSC_USDC.toLowerCase(), BSC_USDC.toUpperCase().replace("0X", "0x")]) {
      env({ ...CREDIT_ENV, AGENT_SCAN_CREDIT_CHAIN_ID: "56", AGENT_SCAN_CREDIT_ASSET: asset });
      expect(loadConfig().credit.deployment).toMatchObject({ chainId: "56", asset: BSC_USDC.toLowerCase() });
    }
    env({ ...CREDIT_ENV, AGENT_SCAN_CREDIT_CHAIN_ID: "56" });
    expect(() => loadConfig()).toThrow(/invalid AGENT_SCAN_CREDIT_ASSET.*chain 56.*0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d/);
  });

  it("chain 97: BSC mainnet USDC is refused as the asset (testnet uses its own token)", () => {
    for (const asset of [BSC_USDC, BSC_USDC.toLowerCase()]) {
      env({ ...CREDIT_ENV, AGENT_SCAN_CREDIT_CHAIN_ID: "97", AGENT_SCAN_CREDIT_ASSET: asset });
      expect(() => loadConfig(), asset).toThrow(/invalid AGENT_SCAN_CREDIT_ASSET.*chain 97/);
    }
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
    ["mixed-case address with a wrong EIP-55 checksum", { AGENT_SCAN_CREDIT_POOL: "0x5fC8d32690cc91D4c39d9d3abcBD16989F875707" }],
    ["root id not an integer", { AGENT_SCAN_CREDIT_ROOT_ID: "1.5" }],
    ["bond amount zero", { AGENT_SCAN_CREDIT_BOND_AMOUNT: "0" }],
    ["bond amount in USDC instead of smallest units", { AGENT_SCAN_CREDIT_BOND_AMOUNT: "5.0" }],
    ["bond amount in exponent form", { AGENT_SCAN_CREDIT_BOND_AMOUNT: "5e18" }],
  ])("invalid value fails fast: %s", (_name, patch) => {
    env({ ...CREDIT_ENV, ...patch });
    expect(() => loadConfig()).toThrow(/AGENT_SCAN_CREDIT_/);
  });
});

describe("loadConfig: AGENT_SCAN_API_BASE", () => {
  it.each([
    ["https://www.agent.bas.io/agent/api", "https://www.agent.bas.io/agent/api"],
    ["https://www.agent.bas.io/agent/api/", "https://www.agent.bas.io/agent/api"],
    [" http://localhost:8080// ", "http://localhost:8080"],
  ])("accepts the gateway or the backend root, trailing slashes trimmed: %j", (raw, apiBase) => {
    env({ AGENT_SCAN_API_BASE: raw });
    expect(loadConfig().apiBase).toBe(apiBase);
  });

  it("missing → names both forms and ./.env", () => {
    env({ AGENT_SCAN_API_BASE: " / " });
    expect(() => loadConfig()).toThrow(/AGENT_SCAN_API_BASE is required.*agent\.bas\.io\/agent\/api.*\.\/\.env/);
  });

  it.each(["localhost:8080/agent", "not a url", "ftp://host/agent/api", "https://host/agent/api?x=1", "https://host/?", "https://host/#a"])(
    "not an http(s) URL without query or fragment → fails fast: %j",
    (raw) => {
      env({ AGENT_SCAN_API_BASE: raw });
      expect(() => loadConfig()).toThrow(/invalid AGENT_SCAN_API_BASE/);
    },
  );
});

describe("loadConfig: HOST (listen address)", () => {
  it("defaults to 127.0.0.1: only this machine can reach the server unless HOST says otherwise", () => {
    env({ HOST: undefined });
    expect(loadConfig().host).toBe("127.0.0.1");
  });

  it.each(["0.0.0.0", "127.0.0.1", "::", "::1", "localhost", "mcp.internal", " 10.0.0.5 "])("accepts %j", (raw) => {
    env({ HOST: raw });
    expect(loadConfig().host).toBe(raw.trim());
  });

  it.each(["http://0.0.0.0", "0.0.0.0:8787", "host name", "a/b", "-bad", "999.1.1.1"])(
    "not an IP address or host name → fails fast: %j",
    (raw) => {
      env({ HOST: raw });
      expect(() => loadConfig()).toThrow(/invalid HOST/);
    },
  );
});
