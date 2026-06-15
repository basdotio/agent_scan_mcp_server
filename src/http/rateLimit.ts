import rateLimit from "express-rate-limit";
import type { RequestHandler } from "express";

/** Per-IP rate limit: `perMin` requests per minute. */
export function rateLimiter(perMin: number): RequestHandler {
  return rateLimit({
    windowMs: 60_000,
    limit: perMin,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "rate limit exceeded" },
  });
}
