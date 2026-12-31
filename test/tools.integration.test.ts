/**
 * Integration smoke test against a REAL erc8004 backend.
 *
 * Gated on AGENT_SCAN_API_BASE — skipped by default so unit runs stay offline.
 * Run with either form of base (backend root or public gateway):
 *   AGENT_SCAN_API_BASE=http://<host>:<port> npm test
 *   AGENT_SCAN_API_BASE=https://www.agent.bas.io/agent/api npm test
 *
 * Connects an MCP client to our server over an in-memory transport, so the
 * full path (tool registration → zod → handler → BackendClient → mapper) runs.
 */
import { describe, it, expect, beforeAll } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { loadConfig } from "../src/config.js";
import { BackendClient } from "../src/backend/client.js";
import { buildServer } from "../src/server.js";

const live = !!process.env.AGENT_SCAN_API_BASE;
const d = live ? describe : describe.skip;

function text(result: unknown): any {
  const r = result as { content: Array<{ type: string; text: string }> };
  return JSON.parse(r.content[0].text);
}

d("tools (live backend)", () => {
  let client: Client;

  beforeAll(async () => {
    const cfg = loadConfig();
    const server = buildServer(new BackendClient(cfg));
    const [c, s] = InMemoryTransport.createLinkedPair();
    client = new Client({ name: "test", version: "0" });
    await Promise.all([client.connect(c), server.connect(s)]);
  });

  it("lists all 15 tools (7 query + 8 BAS Credit)", async () => {
    const { tools } = await client.listTools();
    const names = tools.map((t) => t.name).sort();
    expect(names).toEqual(
      [
        "credit_eligibility",
        "credit_record",
        "get_agent",
        "get_agent_commerce",
        "get_agent_feedback",
        "get_job",
        "get_leaderboard",
        "list_jobs",
        "request_borrow",
        "request_delegate",
        "request_leave",
        "request_line",
        "request_register",
        "request_repay",
        "search_agents",
      ].sort(),
    );
  });

  it("get_leaderboard returns ranked entries + ecosystem", async () => {
    const out = text(
      await client.callTool({
        name: "get_leaderboard",
        arguments: { board: "commerce", page_size: 3, include_ecosystem: true },
      }),
    );
    expect(out.board).toBe("commerce");
    expect(Array.isArray(out.entries)).toBe(true);
    if (out.entries.length) {
      expect(out.entries[0].agent.uid).toBeGreaterThan(0);
      expect(out.entries[0].agent.chain_id).not.toBe("");
    }
    expect(out.ecosystem.agent_amount).toBeGreaterThan(0);
  });

  it("get_agent returns the mapped contract shape (no raw passthrough)", async () => {
    // uid 86512 = "Crypto Price Agent" on BSC (stable fixture on this backend)
    const out = text(
      await client.callTool({ name: "get_agent", arguments: { uid: 86512 } }),
    );
    expect(out).toHaveProperty("identity");
    expect(out).toHaveProperty("commerce");
    expect(out).toHaveProperty("feedback");
    if (out.identity) {
      // snake_case contract fields only — PascalCase leak would fail this
      expect(out.identity).toHaveProperty("agent_wallet");
      expect(out.identity).toHaveProperty("chain_id");
      expect(out.identity).not.toHaveProperty("UID");
      expect(out.identity).not.toHaveProperty("walletAddress");
    }
  });

  it("search_agents (filter mode) returns summaries", async () => {
    const out = text(
      await client.callTool({
        name: "search_agents",
        arguments: { name: "agent", page: 1, page_size: 2 },
      }),
    );
    expect(out.mode).toBe("filter");
    expect(Array.isArray(out.agents)).toBe(true);
  });

  it("list_jobs returns jobs with usd amounts", async () => {
    const out = text(
      await client.callTool({
        name: "list_jobs",
        arguments: { chain_id: "56", status: "completed", page_size: 2 },
      }),
    );
    expect(Array.isArray(out.jobs)).toBe(true);
    if (out.jobs.length) {
      expect(typeof out.jobs[0].budget).toBe("string");
      expect(typeof out.jobs[0].budget_usd).toBe("number");
    }
  });

  it("get_job finds the job list_jobs returned, whatever the size of its id", async () => {
    const { jobs } = text(await client.callTool({ name: "list_jobs", arguments: { page_size: 5 } }));
    for (const { chain_id, commerce_contract, job_id } of jobs) {
      const out = text(await client.callTool({ name: "get_job", arguments: { chain_id, commerce_contract, job_id } }));
      expect(out.job?.job_id).toBe(job_id);
    }
  });

  it("rejects invalid input (uid=0)", async () => {
    const res = await client.callTool({ name: "get_agent", arguments: { uid: 0 } });
    expect(res.isError).toBe(true);
  });
});
