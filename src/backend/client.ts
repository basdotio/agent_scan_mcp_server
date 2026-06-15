/**
 * Thin HTTP client for the erc8004 backend.
 *
 * Backend envelope (note: errors are still HTTP 200, distinguished by `code`):
 *   success: { code: 0, status: "success", msg: "",     data: {...} }
 *   error:   { code: 1, status: "failed",  msg: "<why>"            }   // no data
 */
import { McpError, ErrorCode } from "@modelcontextprotocol/sdk/types.js";
import type { Config } from "../config.js";

interface Envelope {
  code: number;
  status?: string;
  msg?: string;
  data?: unknown;
}

export type Query = Record<string, string | number | boolean | undefined>;

export class BackendClient {
  constructor(private readonly cfg: Config) {}

  /** GET <apiBase><path>?<query>, unwrap envelope, return `data`. */
  async get(path: string, query?: Query): Promise<unknown> {
    return this.call("GET", path, { query });
  }

  /** POST <apiBase><path> with JSON body, unwrap envelope, return `data`. */
  async post(path: string, body?: unknown): Promise<unknown> {
    return this.call("POST", path, { body });
  }

  private async call(
    method: "GET" | "POST",
    path: string,
    opts: { query?: Query; body?: unknown },
  ): Promise<unknown> {
    const url = new URL(this.cfg.apiBase + path);
    if (opts.query) {
      for (const [k, v] of Object.entries(opts.query)) {
        if (v !== undefined) url.searchParams.set(k, String(v));
      }
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.cfg.timeoutMs);

    let res: Response;
    try {
      res = await fetch(url, {
        method,
        signal: controller.signal,
        headers:
          method === "POST" ? { "content-type": "application/json" } : undefined,
        body: method === "POST" ? JSON.stringify(opts.body ?? {}) : undefined,
      });
    } catch (err) {
      const timedOut = err instanceof Error && err.name === "AbortError";
      // Log internal detail server-side; return a generic message to the caller.
      console.error(
        `[backend] ${method} ${path} ${timedOut ? "timeout" : "network error"}:`,
        err,
      );
      throw new McpError(
        ErrorCode.InternalError,
        timedOut ? "upstream request timed out" : "upstream unavailable",
      );
    } finally {
      clearTimeout(timer);
    }

    // True infra failure (the backend wraps app errors in HTTP 200 envelopes).
    if (res.status >= 500) {
      console.error(`[backend] ${method} ${path} returned HTTP ${res.status}`);
      throw new McpError(ErrorCode.InternalError, "upstream error");
    }

    let env: Envelope;
    try {
      env = (await res.json()) as Envelope;
    } catch {
      console.error(`[backend] ${method} ${path} returned non-JSON`);
      throw new McpError(ErrorCode.InternalError, "upstream returned an unexpected response");
    }

    if (env.code !== 0) {
      // App-level rejection (bad params, not found, ...). The backend `msg` is
      // for internal eyes (may contain SQL/paths) — log it, don't echo it.
      console.error(`[backend] ${method} ${path} app error: ${env.msg ?? "(no msg)"}`);
      throw new McpError(ErrorCode.InvalidParams, "the backend rejected the request");
    }

    return env.data ?? {};
  }
}
