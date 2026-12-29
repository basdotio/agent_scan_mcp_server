/**
 * The HTTP side, over a real socket: who may connect (Host / Origin / token),
 * the per-message rate limit, session errors and unreadable bodies.
 */
import { request, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it, expect, afterEach, vi } from "vitest";
import { createApp } from "../src/app.js";
import { BackendClient } from "../src/backend/client.js";
import type { Config } from "../src/config.js";
import { MAX_BATCH_MESSAGES } from "../src/http/rateLimit.js";
import { testConfig } from "./credit/harness.js";

interface Reply {
  status: number;
  headers: IncomingHttpHeaders;
  body: string;
}

const servers: Server[] = [];
let backendHits = 0;

/** Start the app on a free port with a fake backend; returns a raw HTTP caller for /mcp. */
async function start(overrides: Partial<Config> = {}) {
  backendHits = 0;
  vi.stubGlobal("fetch", async () => {
    backendHits += 1;
    return new Response(JSON.stringify({ code: 0, data: { jobs: [], total: 0 } }), { status: 200 });
  });
  const cfg = { ...testConfig(), ...overrides };
  const server = createApp(cfg, new BackendClient(cfg)).listen(0, "127.0.0.1");
  servers.push(server);
  await new Promise((resolve) => server.once("listening", resolve));
  const { port } = server.address() as AddressInfo;

  return (method: string, body?: unknown, headers: Record<string, string> = {}): Promise<Reply> =>
    new Promise((resolve, reject) => {
      const req = request(
        {
          host: "127.0.0.1",
          port,
          path: "/mcp",
          method,
          agent: false,
          headers: {
            "content-type": "application/json",
            accept: "application/json, text/event-stream",
            ...headers,
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (c: Buffer) => chunks.push(c));
          res.on("end", () =>
            resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString() }),
          );
        },
      );
      req.on("error", reject);
      req.end(body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body));
    });
}

type Call = Awaited<ReturnType<typeof start>>;

const INIT = {
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "t", version: "0" } },
};
const listJobs = (id: number) => ({
  jsonrpc: "2.0",
  id,
  method: "tools/call",
  params: { name: "list_jobs", arguments: {} },
});

async function open(call: Call): Promise<Record<string, string>> {
  const res = await call("POST", INIT);
  expect(res.status).toBe(200);
  return { "mcp-session-id": String(res.headers["mcp-session-id"]) };
}

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await Promise.all(
    servers.splice(0).map(
      (s) =>
        new Promise((resolve) => {
          s.close(resolve);
          s.closeAllConnections();
        }),
    ),
  );
});

describe("who may connect", () => {
  it("with no list configured, only pages served from this machine pass the Origin check", async () => {
    const call = await start();
    for (const origin of ["http://localhost:3000", "https://127.0.0.1", "http://[::1]:5173", "http://app.localhost"]) {
      expect((await call("POST", INIT, { origin })).status, origin).toBe(200);
    }
    for (const origin of ["https://evil.example", "http://localhost.evil.example", "http://127.0.0.1.evil.example", "null", "file://"]) {
      expect((await call("POST", INIT, { origin })).status, origin).toBe(403);
    }
    expect((await call("POST", INIT)).status).toBe(200); // MCP clients send no Origin
  });

  it("a configured Origin list is matched exactly", async () => {
    const call = await start({ allowedOrigins: ["https://app.example.com"] });
    expect((await call("POST", INIT, { origin: "https://app.example.com" })).status).toBe(200);
    expect((await call("POST", INIT, { origin: "https://app.example.com.evil.example" })).status).toBe(403);
    expect((await call("POST", INIT, { origin: "http://localhost:3000" })).status).toBe(403);
  });

  it("listening on this machine, a re-pointed name (DNS rebinding) is refused", async () => {
    const call = await start();
    for (const host of ["localhost:8787", "127.0.0.1", "[::1]:8787"]) {
      expect((await call("POST", INIT, { host })).status, host).toBe(200);
    }
    for (const host of ["evil.example:8787", "localhost.evil.example", "127.0.0.1@evil.example", "evil.example/127.0.0.1"]) {
      expect((await call("POST", INIT, { host })).status, host).toBe(403);
    }
  });

  it("a reverse proxy's public name is accepted once listed", async () => {
    const call = await start({ allowedHosts: ["mcp.example.com"] });
    expect((await call("POST", INIT, { host: "MCP.example.com" })).status).toBe(200);
    expect((await call("POST", INIT, { host: "other.example.com" })).status).toBe(403);
  });

  it("listening on every address, any name is accepted unless names are listed", async () => {
    const open = await start({ host: "0.0.0.0", authToken: "t" });
    const auth = { authorization: "Bearer t" };
    expect((await open("POST", INIT, { ...auth, host: "mcp.internal" })).status).toBe(200);
    const listed = await start({ host: "0.0.0.0", authToken: "t", allowedHosts: ["mcp.internal"] });
    expect((await listed("POST", INIT, { ...auth, host: "mcp.internal" })).status).toBe(200);
    expect((await listed("POST", INIT, { ...auth, host: "evil.example" })).status).toBe(403);
  });

  it("a configured token is required", async () => {
    const call = await start({ authToken: "secret" });
    expect((await call("POST", INIT)).status).toBe(401);
    expect((await call("POST", INIT, { authorization: "Bearer nope" })).status).toBe(401);
    expect((await call("POST", INIT, { authorization: "Bearer secret" })).status).toBe(200);
  });
});

describe("rate limit counts messages, not requests", () => {
  it("a batch over the cap is refused before anything reaches the backend", async () => {
    const call = await start({ rateLimitPerMin: 1000 });
    const session = await open(call);
    const res = await call("POST", Array.from({ length: MAX_BATCH_MESSAGES + 1 }, (_, i) => listJobs(i + 2)), session);
    expect(res.status).toBe(400);
    expect(JSON.parse(res.body).error).toMatchObject({ code: -32600 });
    expect((await call("POST", [], session)).status).toBe(400);
    expect(backendHits).toBe(0);
  });

  it("each message in a batch uses up one unit; the batch that would exceed the limit does nothing", async () => {
    const call = await start({ rateLimitPerMin: 10 });
    const session = await open(call); // 1
    const batch = (n: number) => Array.from({ length: n }, (_, i) => listJobs(i + 2));
    expect((await call("POST", batch(6), session)).status).toBe(200); // 7
    expect(backendHits).toBe(6);
    expect((await call("POST", batch(6), session)).status).toBe(429);
    expect(backendHits).toBe(6);
    expect((await call("POST", listJobs(99), session)).status).toBe(429);
  });

  it("single messages up to the limit pass", async () => {
    const call = await start({ rateLimitPerMin: 4 });
    const session = await open(call);
    for (let i = 0; i < 3; i += 1) expect((await call("POST", listJobs(i + 2), session)).status).toBe(200);
    expect((await call("POST", listJobs(9), session)).status).toBe(429);
  });
});

describe("sessions", () => {
  const LIST = { jsonrpc: "2.0", id: 2, method: "tools/list" };

  it("an unknown or expired session id is 404 (tells the client to initialize again), no id is 400", async () => {
    const call = await start();
    for (const method of ["POST", "GET", "DELETE"]) {
      const gone = await call(method, method === "POST" ? LIST : undefined, { "mcp-session-id": "gone" });
      expect(gone.status, method).toBe(404);
      expect(JSON.parse(gone.body)).toMatchObject({ jsonrpc: "2.0", id: null, error: { code: -32001 } });
      expect((await call(method, method === "POST" ? LIST : undefined)).status, method).toBe(400);
    }
  });

  it("an open session keeps working, and is 404 once closed", async () => {
    const call = await start();
    const session = await open(call);
    const listed = await call("POST", LIST, session);
    expect(listed.status).toBe(200);
    expect(listed.body).toContain("credit_eligibility");
    expect((await call("DELETE", undefined, session)).status).toBe(200);
    expect((await call("POST", LIST, session)).status).toBe(404);
  });

  it("idle sessions are reaped after the TTL", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
    try {
      const call = await start({ sessionTtlMs: 90_000 });
      const session = await open(call);
      vi.advanceTimersByTime(60_000);
      expect((await call("POST", LIST, session)).status).toBe(200); // still there, and touched
      vi.advanceTimersByTime(180_000);
      expect((await call("POST", LIST, session)).status).toBe(404);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a body that is not JSON is a 400 without internals", async () => {
    const call = await start();
    const res = await call("POST", "{nope");
    expect(res.status).toBe(400);
    expect(JSON.parse(res.body).error.message).toBe("Unreadable request body");
    expect(res.body).not.toMatch(/node_modules|at /);
  });
});
