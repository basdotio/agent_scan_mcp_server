/** The files a new user copies: following the README must give a working, unexposed server. */
import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { describe, it, expect, afterEach, vi } from "vitest";
import { loadConfig } from "../src/config.js";

const read = (name: string) => readFileSync(new URL(`../${name}`, import.meta.url), "utf8");

/** bas-credit-contracts deployments/56.json, plus InviteBond.amount() read on chain. */
const MAINNET = {
  pool: "0x1DE1b539c6503113F5DdAB5E25F80DED9E77D4B5",
  treasury: "0x5b9535D343DD2EaAFc904e8b025358aaCc951Ccb",
  bond: "0x8b2564522561c24B754d963C080dA18fff3E067a",
  asset: "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d",
  rootId: "425229",
  bondAmount: "5000000000000000000",
};

afterEach(() => vi.unstubAllEnvs());

describe(".env.example", () => {
  it("as copied, turns the credit tools on for the mainnet deployment, on this machine only", () => {
    for (const [name, value] of Object.entries(parseEnv(read(".env.example")))) vi.stubEnv(name, value);
    const cfg = loadConfig();
    const lower = Object.fromEntries(Object.entries(MAINNET).map(([k, v]) => [k, v.toLowerCase()]));
    expect(cfg.credit.deployment).toEqual({ chainId: "56", ...lower });
    expect(cfg.apiBase).toBe("https://www.agent.bas.io/agent/api");
    expect(cfg.host).toBe("127.0.0.1");
    expect(cfg.authToken).toBeNull();
  });

  it("both READMEs list the same values", () => {
    for (const readme of ["README.md", "README.zh-CN.md"]) {
      for (const value of Object.values(MAINNET)) expect(read(readme), readme).toContain(`| \`${value}\` |`);
    }
  });
});

describe("docker-compose.yml", () => {
  const compose = read("docker-compose.yml");

  it("publishes the port on this machine unless told otherwise", () => {
    expect(compose).toContain('- "${AGENT_SCAN_PUBLISH_ADDR:-127.0.0.1}:${PORT:-8787}:${PORT:-8787}"');
  });

  it("passes every setting .env.example documents, except the ones it fixes or uses itself", () => {
    const names = Object.keys(parseEnv(read(".env.example"))).filter((n) => n !== "HOST" && n !== "AGENT_SCAN_PUBLISH_ADDR");
    for (const name of names) expect(compose, name).toMatch(new RegExp(`^      ${name}: \\$\\{${name}`, "m"));
  });
});
