import { rateLimit } from "express-rate-limit";
import type { Request, RequestHandler, Response } from "express";
import { rpcError } from "./rpcError.js";

/** Most JSON-RPC messages one POST may carry. */
export const MAX_BATCH_MESSAGES = 10;

/** Per-IP rate limit: `perMin` requests per minute. */
export function rateLimiter(perMin: number): RequestHandler {
  return rateLimit({
    windowMs: 60_000,
    limit: perMin,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: "rate limit exceeded" },
    // batchGuard counts one request once per message, on purpose.
    validate: { singleCount: false },
  });
}

/** Count `times` more against the caller's limit; false when that used it up (a 429 has been sent). */
async function charge(limiter: RequestHandler, req: Request, res: Response, times: number): Promise<boolean> {
  for (let i = 0; i < times; i += 1) {
    await new Promise<void>((resolve, reject) => {
      const done = () => {
        res.off("close", done);
        resolve();
      };
      res.once("close", done); // over the limit: the limiter answers and never calls next
      limiter(req, res, (err?: unknown) => (err ? reject(err) : done()));
    });
    if (res.headersSent) return false;
  }
  return true;
}

/**
 * A POST body may be an array of JSON-RPC messages, each of which can call a
 * tool. Cap its length, and count every message after the first against the
 * same limit (`limiter` counted the request itself when it arrived).
 */
export function batchGuard(limiter: RequestHandler): RequestHandler {
  return (req, res, next) => {
    const body: unknown = req.body;
    if (!Array.isArray(body)) {
      next();
      return;
    }
    if (body.length === 0 || body.length > MAX_BATCH_MESSAGES) {
      rpcError(res, 400, -32600, `Invalid Request: a batch must hold 1 to ${MAX_BATCH_MESSAGES} messages`);
      return;
    }
    charge(limiter, req, res, body.length - 1).then((allowed) => {
      if (allowed) next();
    }, next);
  };
}
