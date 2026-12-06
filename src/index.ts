/**
 * Agent Scan MCP Server — entry point.
 *
 * Exposes 7 read-only query tools plus 7 BAS Credit tools (which only return
 * unsigned transactions — no keys, no signing, no broadcasting) over
 * Streamable HTTP with session management,
 * the standard pattern for remote MCP clients that reuse one session across
 * initialize → tools/list → tools/call.
 */
import { randomUUID } from "node:crypto";
import express from "express";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";

import { loadConfig } from "./config.js";
import { loadDotEnv } from "./env.js";
import { BackendClient } from "./backend/client.js";
import { isGatewayBase } from "./backend/url.js";
import { buildServer } from "./server.js";
import { bearerAuth } from "./http/auth.js";
import { rateLimiter } from "./http/rateLimit.js";
import { originGuard } from "./http/originCheck.js";

// Before loadConfig: ./.env fills in only what the environment doesn't already set.
const dotEnv = loadDotEnv();
if (!dotEnv.loaded && dotEnv.reason === "unsupported") {
  console.warn(`⚠️  ${dotEnv.path} not loaded: Node ${process.version} lacks process.loadEnvFile (needs >= 20.12)`);
}
const cfg = loadConfig();
const client = new BackendClient(cfg);

interface Session {
  transport: StreamableHTTPServerTransport;
  lastSeen: number;
}

/** Active sessions keyed by MCP session id. */
const sessions = new Map<string, Session>();

function touch(id: string): void {
  const s = sessions.get(id);
  if (s) s.lastSeen = Date.now();
}

// Reap idle sessions so abandoned/half-open connections don't accumulate.
const reaper = setInterval(() => {
  const cutoff = Date.now() - cfg.sessionTtlMs;
  for (const [id, s] of sessions) {
    if (s.lastSeen < cutoff) {
      sessions.delete(id);
      void s.transport.close().catch(() => {});
    }
  }
}, 60_000);
reaper.unref();

const app = express();
if (cfg.trustProxyHops > 0) app.set("trust proxy", cfg.trustProxyHops);

app.get("/healthz", (_req, res) => {
  res.json({ status: "ok", sessions: sessions.size });
});

// Order matters: origin guard → auth → rate limit (so anonymous traffic is
// rejected before it consumes the limiter budget). Body parsing is POST-only
// and runs after auth so unauthenticated callers can't force 1MB parses.
app.use("/mcp", originGuard(cfg.allowedOrigins), bearerAuth(cfg.authToken), rateLimiter(cfg.rateLimitPerMin));

app.post("/mcp", express.json({ limit: "1mb" }), async (req, res) => {
  try {
    const sid = req.header("mcp-session-id");
    if (sid && sessions.has(sid)) {
      touch(sid);
      await sessions.get(sid)!.transport.handleRequest(req, res, req.body);
      return;
    }

    if (!isInitializeRequest(req.body)) {
      res.status(400).json({ error: "missing or unknown mcp-session-id" });
      return;
    }

    // New session.
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
      onsessioninitialized: (id) => sessions.set(id, { transport, lastSeen: Date.now() }),
    });
    transport.onclose = () => {
      if (transport.sessionId) sessions.delete(transport.sessionId);
    };

    const server = buildServer(client);
    await server.connect(transport);
    try {
      await transport.handleRequest(req, res, req.body);
    } catch (err) {
      // initialize failed before the session was registered → release it.
      await transport.close().catch(() => {});
      throw err;
    }
  } catch (err) {
    console.error("MCP POST error:", err);
    if (!res.headersSent) res.status(500).json({ error: "internal error" });
  }
});

// GET (SSE stream) and DELETE (terminate) reuse the session transport.
async function replaySession(req: express.Request, res: express.Response): Promise<void> {
  const sid = req.header("mcp-session-id");
  const session = sid ? sessions.get(sid) : undefined;
  if (!session) {
    res.status(400).json({ error: "missing or unknown mcp-session-id" });
    return;
  }
  touch(sid!);
  await session.transport.handleRequest(req, res);
}

app.get("/mcp", (req, res) => void replaySession(req, res));
app.delete("/mcp", (req, res) => void replaySession(req, res));

app.listen(cfg.port, cfg.host, () => {
  const baseKind = isGatewayBase(cfg.apiBase) ? "public gateway, /agent/<route> → <base>/<route>" : "backend root";
  console.log(`agent-scan MCP server on ${cfg.host}:${cfg.port}/mcp → backend ${cfg.apiBase} (${baseKind})`);
  if (cfg.host === "127.0.0.1" || cfg.host === "::1" || cfg.host === "localhost") {
    console.log("listening on this machine only; set HOST=0.0.0.0 to accept connections from other hosts");
  }
  if (dotEnv.loaded) console.log(`loaded ${dotEnv.path} (variables already set in the environment take precedence)`);
  if (cfg.authToken === null) {
    console.warn("⚠️  AGENT_SCAN_AUTH_TOKEN not set — auth disabled (dev mode)");
  }
  if (cfg.allowedOrigins.length === 0) {
    console.warn("⚠️  AGENT_SCAN_ALLOWED_ORIGINS not set — any Origin accepted (dev mode)");
  }
  const credit = cfg.credit.deployment;
  if (credit === null) {
    console.warn("⚠️  AGENT_SCAN_CREDIT_* not set — the 7 BAS Credit tools refuse every call");
  } else {
    console.log(
      `BAS Credit pinned to chain ${credit.chainId}: pool ${credit.pool} treasury ${credit.treasury} ` +
        `bond ${credit.bond} (amount ${credit.bondAmount}) asset ${credit.asset} root ${credit.rootId}`,
    );
  }
});
