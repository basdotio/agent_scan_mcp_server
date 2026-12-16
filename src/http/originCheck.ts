import type { RequestHandler } from "express";

/**
 * DNS-rebinding / cross-origin guard.
 *
 * SDK 1.12.1 has no built-in `allowedHosts`/`enableDnsRebindingProtection`,
 * so we check the Origin against the allowed origins at the express layer. When
 * that list is empty (dev), any Origin is accepted; requests without an Origin header
 * (server-to-server, curl) are always allowed since they aren't browser CSRF.
 */
export function originGuard(allowedOrigins: string[]): RequestHandler {
  const allowed = new Set(allowedOrigins);
  return (req, res, next) => {
    const origin = req.header("origin");
    if (origin === undefined || origin === "") {
      next(); // non-browser caller
      return;
    }
    if (allowed.size === 0 || allowed.has(origin)) {
      next();
      return;
    }
    res.status(403).json({ error: "origin not allowed" });
  };
}
