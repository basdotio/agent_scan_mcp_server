import type { RequestHandler } from "express";
import { hostnameOf, isLoopbackHost, isLoopbackOrigin } from "./loopback.js";

/**
 * Cross-origin guard: a web page may call this server only from an allowed
 * Origin. With no list configured, only pages served from this machine are
 * allowed. Requests without an Origin header (MCP clients, curl) pass: browsers
 * always send one on the POST every MCP call is.
 */
export function originGuard(allowedOrigins: readonly string[]): RequestHandler {
  const allowed = new Set(allowedOrigins);
  return (req, res, next) => {
    const origin = req.header("origin");
    if (origin === undefined || origin === "") {
      next(); // non-browser caller
      return;
    }
    if (allowed.size > 0 ? allowed.has(origin) : isLoopbackOrigin(origin)) {
      next();
      return;
    }
    res.status(403).json({ error: "origin not allowed (see AGENT_SCAN_ALLOWED_ORIGINS)" });
  };
}

/**
 * DNS-rebinding guard: a page whose name was re-pointed at this machine still
 * sends its own name in Host. A server that listens on loopback only answers to
 * loopback names, plus `allowedHosts` (e.g. the public name a reverse proxy on
 * the same machine passes on). Listening on other addresses, any name is
 * accepted unless `allowedHosts` is set.
 */
export function hostGuard(listenHost: string, allowedHosts: readonly string[]): RequestHandler {
  const allowed = new Set(allowedHosts.map((h) => h.toLowerCase()));
  const anyHost = allowed.size === 0 && !isLoopbackHost(listenHost);
  return (req, res, next) => {
    const name = hostnameOf(req.header("host") ?? "");
    if (anyHost || (name !== undefined && (isLoopbackHost(name) || allowed.has(name)))) {
      next();
      return;
    }
    res.status(403).json({ error: "host not allowed (see AGENT_SCAN_ALLOWED_HOSTS)" });
  };
}
