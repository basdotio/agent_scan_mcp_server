/**
 * Test harness for the credit tools: a fake erc8004 backend behind a stubbed
 * global `fetch`, plus an MCP client wired to our server over an in-memory
 * transport. The full path (zod → handler → BackendClient → mapper) runs.
 */
import { expect, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { BackendClient } from "../../src/backend/client.js";
import type { Config, CreditDeployment, CreditSettings } from "../../src/config.js";
import { buildServer } from "../../src/server.js";

export const API_BASE = "http://backend.test";

/** The BAS Credit contracts the test server is pinned to (AGENT_SCAN_CREDIT_*). */
export const CONTRACTS = {
  pool: "0x2222222222222222222222222222222222222222",
  treasury: "0x3333333333333333333333333333333333333333",
  token: "0x4444444444444444444444444444444444444444",
  bond: "0x5555555555555555555555555555555555555555",
};

export const ROOT_ID = "1";

export const TEST_DEPLOYMENT: CreditDeployment = {
  chainId: "56",
  pool: CONTRACTS.pool,
  treasury: CONTRACTS.treasury,
  bond: CONTRACTS.bond,
  asset: CONTRACTS.token,
  rootId: ROOT_ID,
  /** InviteBond.amount(): the first tier, 5 USDC. */
  bondAmount: "5000000000000000000",
};

export const TEST_CREDIT: CreditSettings = {
  deployment: TEST_DEPLOYMENT,
  recordLoanLookups: 5,
  maxPrincipal: "25000000000000000000",
  maxFeeBps: 500,
};

export interface RecordedCall {
  method: string;
  path: string;
  query: Record<string, string>;
  body: unknown;
}

export interface FakeRequest {
  method: string;
  query: Record<string, string>;
  body: unknown;
}

/** A route returns the JSON envelope the backend would send (HTTP 200). */
export type Route = (req: FakeRequest) => unknown;

/** Envelopes as served by server/api/utils/resp.go (SuccessData, ErrRespWithData). */
export const ok = (data: unknown) => ({ code: 0, status: "success", msg: "", data });
export const reject = (reason: string, extra: Record<string, unknown> = {}) => ({
  code: 1,
  status: "failed",
  msg: `internal detail for ${reason}`,
  data: { reason, ...extra },
});

export const testConfig = (credit: CreditSettings = TEST_CREDIT): Config => ({
  apiBase: API_BASE,
  authToken: null,
  rateLimitPerMin: 60,
  timeoutMs: 2_000,
  port: 0,
  host: "127.0.0.1",
  allowedOrigins: [],
  allowedHosts: [],
  trustProxyHops: 0,
  sessionTtlMs: 60_000,
  credit,
});

function fakeFetch(routes: Record<string, Route>, calls: RecordedCall[]) {
  return async (input: string | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    const query = Object.fromEntries(url.searchParams.entries());
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ method, path: url.pathname, query, body });

    const route = routes[`${method} ${url.pathname}`];
    if (!route) {
      return new Response(JSON.stringify({ code: 1, msg: "no route" }), { status: 200 });
    }
    return new Response(JSON.stringify(route({ method, query, body })), { status: 200 });
  };
}

/** `credit` overrides the pinned deployment (e.g. `{ deployment: null }` = not configured). */
export async function connect(routes: Record<string, Route>, credit: Partial<CreditSettings> = {}) {
  const calls: RecordedCall[] = [];
  vi.stubGlobal("fetch", fakeFetch(routes, calls));

  const server = buildServer(new BackendClient(testConfig({ ...TEST_CREDIT, ...credit })));
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "credit-test", version: "0" });
  await Promise.all([client.connect(clientSide), server.connect(serverSide)]);
  return { client, calls };
}

type ToolResult = { content: Array<{ type: string; text: string }>; isError?: boolean };

/** Parse the first content block (the JSON payload). */
export function payload(result: unknown): any {
  return JSON.parse((result as ToolResult).content[0].text);
}

/** All text blocks joined: what the agent (and the owner) will read. */
export function allText(result: unknown): string {
  return (result as ToolResult).content.map((c) => c.text).join("\n");
}

/** The last content block (where reminders are appended). */
export function lastBlock(result: unknown): string {
  const content = (result as ToolResult).content;
  return content[content.length - 1].text;
}

export function isError(result: unknown): boolean {
  return (result as ToolResult).isError === true;
}

/** The arguments failed the tool's input schema (the SDK reports that as an error result). */
export async function expectInputRefused(call: Promise<unknown>, reason = /./): Promise<void> {
  const result = await call;
  expect(isError(result)).toBe(true);
  expect(allText(result)).toMatch(/Input validation error/);
  expect(allText(result)).toMatch(reason);
}

export const DAY = 86_400;
export const nowSec = () => Math.floor(Date.now() / 1000);

/** §10.3: owner-facing wording must avoid these. */
/**
 * Credit spec §10.3 in English: owner-facing text says "credit line", "repayment record",
 * "not repaid on time", never these words. Word-bounded and case-sensitive so technical
 * names (loan_id, defaultable_at, AGENT_DEFAULTED) and JSON keys ("defaulted":) don't count.
 */
export const FORBIDDEN_WORDS: RegExp[] = [
  /\b[Ll]oans?\b(?!")/,
  /\b[Ll]ending\b/,
  /\b[Yy]ield\b/,
  /\b[Cc]redit score\b/,
  /\b[Dd]efault(?:s|ed|ing)?\b(?!")/,
];

/** Every line needs a bond: no tool text may offer one without. */
export const OFFERS_NO_BOND = /bond-free|no bond|without a bond|免押/i;
