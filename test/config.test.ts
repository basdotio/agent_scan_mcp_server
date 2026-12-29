/** loadConfig: the BAS Credit deployment the credit tools are pinned to (AGENT_SCAN_CREDIT_*). */
import { describe, it, expect, afterEach, vi } from "vitest";
import { loadConfig } from "../src/config.js";

/** USDC on BSC mainnet (18 decimals). */
const BSC_USDC = "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d";

/** The six deployment settings; the chain is fixed to BSC mainnet (56). */
const CREDIT_ENV = {
  AGENT_SCAN_CREDIT_POOL: "0x2222222222222222222222222222222222222222",
  AGENT_SCAN_CREDIT_TREASURY: "0x3333333333333333333333333333333333333333",
  AGENT_SCAN_CREDIT_BOND: "0x5555555555555555555555555555555555555555",
  AGENT_SCAN_CREDIT_ASSET: BSC_USDC,
  AGENT_SCAN_CREDIT_ROOT_ID: "1",
  AGENT_SCAN_CREDIT_BOND_AMOUNT: "5000000000000000000",
};

const LEGACY_CHAIN_ID = "AGENT_SCAN_CREDIT_CHAIN_ID";

function env(vars: Record<string, string | undefined>): void {
  vi.stubEnv("AGENT_SCAN_API_BASE", "http://backend.test");
  const optional = [
    LEGACY_CHAIN_ID,
    "AGENT_SCAN_CREDIT_RECORD_LOAN_LOOKUPS",
    "AGENT_SCAN_CREDIT_MAX_PRINCIPAL",
    "AGENT_SCAN_CREDIT_MAX_FEE_BPS",
    "HOST",
    "AGENT_SCAN_AUTH_TOKEN",
    "AGENT_SCAN_ALLOW_UNAUTHENTICATED",
    "AGENT_SCAN_ALLOWED_HOSTS",
  ];
  for (const name of [...Object.keys(CREDIT_ENV), ...optional]) vi.stubEnv(name, "");
  for (const [name, value] of Object.entries(vars)) vi.stubEnv(name, value ?? "");
}

afterEach(() => vi.unstubAllEnvs());

describe("loadConfig: BAS Credit deployment", () => {
  it("none set → credit tools not configured (null), the server still starts", () => {
    env({});
    expect(loadConfig().credit.deployment).toBeNull();
  });

  it("all set → pinned deployment on BSC mainnet (56), addresses lower-cased (checksummed input accepted)", () => {
    env({
      ...CREDIT_ENV,
      AGENT_SCAN_CREDIT_POOL: "0xABCDEFABCDEFABCDEFABCDEFABCDEFABCDEFABCD",
      AGENT_SCAN_CREDIT_TREASURY: "0x5FC8d32690cc91D4c39d9d3abcBD16989F875707",
    });
    expect(loadConfig().credit.deployment).toEqual({
      chainId: "56",
      pool: "0xabcdefabcdefabcdefabcdefabcdefabcdefabcd",
      treasury: "0x5fc8d32690cc91d4c39d9d3abcbd16989f875707",
      bond: CREDIT_ENV.AGENT_SCAN_CREDIT_BOND,
      asset: BSC_USDC.toLowerCase(),
      rootId: "1",
      bondAmount: "5000000000000000000",
    });
  });

  it("the chain is fixed: no chain setting is needed, and a leftover AGENT_SCAN_CREDIT_CHAIN_ID must be 56", () => {
    env(CREDIT_ENV);
    expect(loadConfig().credit.deployment?.chainId).toBe("56");
    env({ ...CREDIT_ENV, [LEGACY_CHAIN_ID]: " 56 " });
    expect(loadConfig().credit.deployment?.chainId).toBe("56");
    for (const bad of ["1", "204", "bsc", "0x38"]) {
      env({ ...CREDIT_ENV, [LEGACY_CHAIN_ID]: bad });
      expect(() => loadConfig(), bad).toThrow(/invalid AGENT_SCAN_CREDIT_CHAIN_ID: BAS Credit runs on BSC mainnet \(chain 56\) only/);
      env({ [LEGACY_CHAIN_ID]: bad }); // even with the credit tools off: a wrong chain is never ignored
      expect(() => loadConfig(), bad).toThrow(/AGENT_SCAN_CREDIT_CHAIN_ID/);
    }
  });

  it("a leftover AGENT_SCAN_CREDIT_CHAIN_ID=56 alone does not turn the credit tools on", () => {
    env({ [LEGACY_CHAIN_ID]: "56" });
    expect(loadConfig().credit.deployment).toBeNull();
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

  it("the bond amount is the sixth required setting", () => {
    env({ ...CREDIT_ENV, AGENT_SCAN_CREDIT_BOND_AMOUNT: undefined });
    expect(() => loadConfig()).toThrow(/missing AGENT_SCAN_CREDIT_BOND_AMOUNT/);
    env({ AGENT_SCAN_CREDIT_BOND_AMOUNT: "5000000000000000000" });
    expect(() => loadConfig()).toThrow(/incomplete/);
  });

  it("the asset must be BSC USDC (any letter case), anything else fails fast naming it", () => {
    for (const asset of [BSC_USDC, BSC_USDC.toLowerCase(), BSC_USDC.toUpperCase().replace("0X", "0x")]) {
      env({ ...CREDIT_ENV, AGENT_SCAN_CREDIT_ASSET: asset });
      expect(loadConfig().credit.deployment).toMatchObject({ chainId: "56", asset: BSC_USDC.toLowerCase() });
    }
    env({ ...CREDIT_ENV, AGENT_SCAN_CREDIT_ASSET: "0x4444444444444444444444444444444444444444" });
    expect(() => loadConfig()).toThrow(/invalid AGENT_SCAN_CREDIT_ASSET.*chain 56.*0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d/);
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
    env({ HOST: raw, AGENT_SCAN_AUTH_TOKEN: "t" });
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

describe("loadConfig: a token is required once other machines can connect", () => {
  it.each(["0.0.0.0", "::", "10.0.0.5", "mcp.internal"])("HOST=%s without a token → fails fast", (host) => {
    env({ HOST: host });
    expect(() => loadConfig()).toThrow(/AGENT_SCAN_AUTH_TOKEN is required/);
    env({ HOST: host, AGENT_SCAN_AUTH_TOKEN: "secret" });
    expect(loadConfig().authToken).toBe("secret");
  });

  it.each(["127.0.0.1", "127.0.0.2", "::1", "localhost"])("HOST=%s needs none", (host) => {
    env({ HOST: host });
    expect(loadConfig().authToken).toBeNull();
  });

  it("an open server has to be asked for by name", () => {
    env({ HOST: "0.0.0.0", AGENT_SCAN_ALLOW_UNAUTHENTICATED: "true" });
    expect(loadConfig().authToken).toBeNull();
    env({ HOST: "0.0.0.0", AGENT_SCAN_ALLOW_UNAUTHENTICATED: "false" });
    expect(() => loadConfig()).toThrow(/AGENT_SCAN_AUTH_TOKEN is required/);
    env({ HOST: "0.0.0.0", AGENT_SCAN_ALLOW_UNAUTHENTICATED: "maybe" });
    expect(() => loadConfig()).toThrow(/invalid AGENT_SCAN_ALLOW_UNAUTHENTICATED/);
  });
});

describe("loadConfig: AGENT_SCAN_ALLOWED_HOSTS", () => {
  const token = { AGENT_SCAN_AUTH_TOKEN: "secret" };

  it("host names and addresses, lower-cased; IPv6 in brackets as in a Host header", () => {
    env({ ...token, AGENT_SCAN_ALLOWED_HOSTS: "MCP.example.com, 10.0.0.5, fd00:0:0:0:0:0:0:1, [fd00::2], mcp_backend, 10.1" });
    const hosts = ["mcp.example.com", "10.0.0.5", "[fd00::1]", "[fd00::2]", "mcp_backend", "10.0.0.1"];
    expect(loadConfig().allowedHosts).toEqual(hosts);
    env({});
    expect(loadConfig().allowedHosts).toEqual([]);
  });

  it("a public name means a proxy in front: a token is required, unless an open server is asked for", () => {
    env({ AGENT_SCAN_ALLOWED_HOSTS: "localhost, mcp.example.com" });
    expect(() => loadConfig()).toThrow(/AUTH_TOKEN is required when AGENT_SCAN_ALLOWED_HOSTS names "mcp.example.com"/);
    env({ AGENT_SCAN_ALLOWED_HOSTS: "mcp.example.com", AGENT_SCAN_ALLOW_UNAUTHENTICATED: "true" });
    expect(loadConfig().authToken).toBeNull();
    env({ AGENT_SCAN_ALLOWED_HOSTS: "localhost, mcp.localhost, 0:0:0:0:0:0:0:1" });
    expect(loadConfig().authToken).toBeNull();
  });

  it.each(["https://mcp.example.com", "mcp.example.com:443", "mcp.example.com:80", "[fd00::1]:80", "*", "a..b", "-a", "svc.1", "a/b", "u@h"])("rejects %j", (raw) => {
    env({ ...token, AGENT_SCAN_ALLOWED_HOSTS: raw });
    expect(() => loadConfig()).toThrow(/invalid AGENT_SCAN_ALLOWED_HOSTS/);
  });
});
