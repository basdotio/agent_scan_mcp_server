import { timingSafeEqual } from "node:crypto";
import type { RequestHandler } from "express";

/** Constant-time string compare to avoid timing side channels. */
function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  // length check is not secret; timingSafeEqual requires equal-length buffers
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

/**
 * Bearer token middleware. If no token is configured, auth is disabled
 * (handy for local dev) and a warning is logged once at startup by the caller.
 */
export function bearerAuth(token: string | null): RequestHandler {
  return (req, res, next) => {
    if (token === null) {
      next();
      return;
    }
    const header = req.header("authorization") ?? "";
    if (!safeEqual(header, `Bearer ${token}`)) {
      res.status(401).json({ error: "unauthorized" });
      return;
    }
    next();
  };
}
