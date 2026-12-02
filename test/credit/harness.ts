/**
 * Test harness for the credit tools: a fake erc8004 backend behind a stubbed
 * global `fetch`, plus an MCP client wired to our server over an in-memory
 * transport. The full path (zod → handler → BackendClient → mapper) runs.
 */
import { vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { BackendClient } from "../../src/backend/client.js";
import type { Config } from "../../src/config.js";
import { buildServer } from "../../src/server.js";

export const API_BASE = "http://backend.test";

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

export const ok = (data: unknown) => ({ code: 0, status: "success", msg: "", data });
export const reject = (reason: string, extra: Record<string, unknown> = {}) => ({
  code: 1,
  status: "failed",
  msg: `internal detail for ${reason}`,
  data: { reason, ...extra },
});

const testConfig: Config = {
  apiBase: API_BASE,
  authToken: null,
  rateLimitPerMin: 60,
  timeoutMs: 2_000,
  port: 0,
  allowedOrigins: [],
  trustProxyHops: 0,
  sessionTtlMs: 60_000,
};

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

export async function connect(routes: Record<string, Route>) {
  const calls: RecordedCall[] = [];
  vi.stubGlobal("fetch", fakeFetch(routes, calls));

  const server = buildServer(new BackendClient(testConfig));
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

export const DAY = 86_400;
export const nowSec = () => Math.floor(Date.now() / 1000);

/** §10.3: owner-facing wording must avoid these. */
export const FORBIDDEN_WORDS = ["贷款", "借贷", "收益", "信用分", "违约"];

export const ADDR = {
  owner: "0x1111111111111111111111111111111111111111",
  pool: "0x2222222222222222222222222222222222222222",
  treasury: "0x3333333333333333333333333333333333333333",
  token: "0x4444444444444444444444444444444444444444",
  bond: "0x5555555555555555555555555555555555555555",
  recipient: "0x6666666666666666666666666666666666666666",
};

export const tx = (to: string, gas: number | string = 600000) => ({
  to,
  data: "0xabcdef01",
  value: "0",
  gas,
});

/** A `check` response with no record (fresh agent). */
export const noRecord = (agentId = "12345") =>
  ok({ agent_id: agentId, name: "example.ai", has_record: false });

/** A `check` response with one active borrowing due at `dueAt`. */
export const recordWithActive = (dueAt: number, extra: Record<string, unknown> = {}) =>
  ok({
    agent_id: "12345",
    name: "example.ai",
    has_record: true,
    line: {
      amount: "5000000000000000000",
      amount_usd: "5",
      available_usd: "0",
      backer: "treasury",
      bonded: false,
      basis: "agent_id",
      opened_at: 1764500000,
      frozen: false,
    },
    repayment: {
      loans_repaid: 3,
      qualified: 2,
      on_time: 3,
      late: 0,
      repaid_by_other: 0,
      paid_to_other: 1,
      volume_repaid_usd: "15",
      fees_paid_usd: "0.07",
      active_loans: 1,
      principal_out_usd: "5",
      next_due_at: dueAt,
      past_due: false,
    },
    raise_progress: {
      next_line_usd: "25",
      qualified_needed: 1,
      days_needed: 0,
      blocked_by_late: false,
    },
    defaulted: false,
    owner_defaulted: false,
    score_onchain: 113,
    enrolled_at: 1764500000,
    evidence: { pool: ADDR.pool, treasury: ADDR.treasury, first_tx: "0xaa", last_tx: "0xbb" },
    ...extra,
  });
