/**
 * The HTTP side of the MCP server: guards, then Streamable HTTP sessions, the
 * standard pattern for remote MCP clients that reuse one session across
 * initialize → tools/list → tools/call. Nothing listens here (see index.ts).
 */
import { randomUUID } from "node:crypto";
import express, { type ErrorRequestHandler, type Express, type Request, type Response } from "express";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";

import type { BackendClient } from "./backend/client.js";
import type { Config } from "./config.js";
import { bearerAuth } from "./http/auth.js";
import { hostGuard, originGuard } from "./http/originCheck.js";
import { batchGuard, rateLimiter } from "./http/rateLimit.js";
import { rpcError } from "./http/rpcError.js";
import { buildServer } from "./server.js";

const SESSION_HEADER = "mcp-session-id";
const REAP_INTERVAL_MS = 60_000;
const MAX_REQUEST_BODY = "1mb";

interface Session {
  transport: StreamableHTTPServerTransport;
  lastSeen: number;
}

type Sessions = Map<string, Session>;

/** The session the request names, marked as just used. */
function sessionOf(sessions: Sessions, req: Request): Session | undefined {
  const id = req.header(SESSION_HEADER);
  const session = id === undefined ? undefined : sessions.get(id);
  if (id === undefined || session === undefined) return undefined;
  const touched = { ...session, lastSeen: Date.now() };
  sessions.set(id, touched);
  return touched;
}

/**
 * No usable session. 404 for an id we don't know (expired, or the server was
 * restarted) is what tells an MCP client to initialize again; 400 when there is
 * no id at all.
 */
function refuseSession(req: Request, res: Response): void {
  if (req.header(SESSION_HEADER)) {
    rpcError(res, 404, -32001, "Session not found: it expired or the server restarted; initialize again");
  } else {
    rpcError(res, 400, -32000, "Bad Request: Mcp-Session-Id header is required");
  }
}

async function openSession(sessions: Sessions, client: BackendClient, req: Request, res: Response): Promise<void> {
  const transport: StreamableHTTPServerTransport = new StreamableHTTPServerTransport({
    sessionIdGenerator: () => randomUUID(),
    onsessioninitialized: (id): void => {
      sessions.set(id, { transport, lastSeen: Date.now() });
    },
  });
  transport.onclose = () => {
    if (transport.sessionId) sessions.delete(transport.sessionId);
  };
  await buildServer(client).connect(transport);
  try {
    await transport.handleRequest(req, res, req.body);
  } catch (err) {
    // initialize failed before the session was registered → release it.
    await transport.close().catch(() => {});
    throw err;
  }
}

/** Close sessions idle longer than `ttlMs`, so abandoned connections don't accumulate. */
function reapIdle(sessions: Sessions, ttlMs: number): void {
  const cutoff = Date.now() - ttlMs;
  for (const [id, s] of sessions) {
    if (s.lastSeen >= cutoff) continue;
    sessions.delete(id);
    void s.transport.close().catch(() => {});
  }
}

/** Last stop for errors: unreadable bodies are the caller's fault, the rest is ours. */
const onError: ErrorRequestHandler = (err, _req, res, _next) => {
  const status = typeof err?.status === "number" && err.status >= 400 && err.status < 500 ? err.status : 500;
  if (status === 500) console.error("MCP request error:", err);
  if (res.headersSent) {
    res.end();
    return;
  }
  rpcError(res, status, status === 500 ? -32603 : -32700, status === 500 ? "Internal error" : "Unreadable request body");
};

export function createApp(cfg: Config, client: BackendClient): Express {
  const sessions: Sessions = new Map();
  setInterval(() => reapIdle(sessions, cfg.sessionTtlMs), REAP_INTERVAL_MS).unref();

  const app = express();
  if (cfg.trustProxyHops > 0) app.set("trust proxy", cfg.trustProxyHops);

  app.get("/healthz", (_req, res) => {
    res.json({ status: "ok", sessions: sessions.size });
  });

  // Order matters: host / origin → auth → rate limit (so anonymous traffic is
  // rejected before it consumes the limiter budget). Body parsing is POST-only
  // and runs after auth so unauthenticated callers can't force 1MB parses.
  const limiter = rateLimiter(cfg.rateLimitPerMin);
  app.use(
    "/mcp",
    hostGuard(cfg.host, cfg.allowedHosts),
    originGuard(cfg.allowedOrigins),
    bearerAuth(cfg.authToken),
    limiter,
  );

  app.post("/mcp", express.json({ limit: MAX_REQUEST_BODY }), batchGuard(limiter), (req, res, next) => {
    const session = sessionOf(sessions, req);
    if (session) {
      session.transport.handleRequest(req, res, req.body).catch(next);
    } else if (isInitializeRequest(req.body)) {
      openSession(sessions, client, req, res).catch(next);
    } else {
      refuseSession(req, res);
    }
  });

  // GET (SSE stream) and DELETE (terminate) reuse the session transport.
  const replaySession: express.RequestHandler = (req, res, next) => {
    const session = sessionOf(sessions, req);
    if (session) session.transport.handleRequest(req, res).catch(next);
    else refuseSession(req, res);
  };
  app.get("/mcp", replaySession);
  app.delete("/mcp", replaySession);

  app.use(onError);
  return app;
}
