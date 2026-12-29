/**
 * Thin HTTP client for the erc8004 backend.
 *
 * Backend envelope (note: errors are still HTTP 200, distinguished by `code`):
 *   success: { code: 0, status: "success", msg: "",     data: {...} }
 *   error:   { code: 1, status: "failed",  msg: "<why>"            }   // no data
 *   credit business rejection (credit spec §9.3):
 *            { code: !0, status: "failed", msg: "<why>", data: { reason: "OWNER_HAS_LINE", ... } }
 */
import { McpError, ErrorCode } from "@modelcontextprotocol/sdk/types.js";
import type { Config, CreditSettings } from "../config.js";
import { BodyTooLargeError, readBody } from "./body.js";
import { Endpoints } from "./endpoints.js";
import { parseJsonExact } from "./json.js";
import { backendUrl } from "./url.js";

/**
 * Least time an eligibility or line request may take: the backend can have
 * Agent Doctor re-test the agent's endpoint on the spot while it answers
 * (about 45 s at most), far beyond the usual AGENT_SCAN_TIMEOUT.
 */
export const ASSESSMENT_TIMEOUT_MS = 60_000;

/** Largest backend response accepted; the biggest page (500 leaderboard entries) is far smaller. */
export const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;

const ASSESSMENT_PATHS: ReadonlySet<string> = new Set([Endpoints.creditEligibility, Endpoints.creditLine]);

/**
 * Request timeout for a backend route: the configured one (AGENT_SCAN_TIMEOUT),
 * raised to at least ASSESSMENT_TIMEOUT_MS for eligibility and line, which
 * serve credit_eligibility and request_line.
 */
export function timeoutFor(path: string, configuredMs: number): number {
  return ASSESSMENT_PATHS.has(path) ? Math.max(configuredMs, ASSESSMENT_TIMEOUT_MS) : configuredMs;
}

interface Envelope {
  code: number;
  status?: string;
  msg?: string;
  data?: unknown;
}

export type Query = Record<string, string | number | boolean | undefined>;

/**
 * Result of a call whose business rejections are an expected outcome.
 * `reason` is a machine code (e.g. `EPOCH_FULL`); `data` carries the extras the
 * backend attached to the rejection (still untrusted — map before exposing).
 */
export type BackendOutcome =
  | { ok: true; data: unknown }
  | { ok: false; reason: string; data: Record<string, unknown> };

/** Reason codes are SCREAMING_SNAKE; anything else is treated as no reason. */
const REASON_CODE = /^[A-Z][A-Z0-9_]{1,63}$/;

type Method = "GET" | "POST";
interface CallOpts {
  query?: Query;
  body?: unknown;
}

export class BackendClient {
  constructor(private readonly cfg: Config) {}

  /**
   * The BAS Credit settings from the same Config, so `buildServer(client)` is
   * all the credit tools need to know which deployment they are pinned to.
   */
  get credit(): CreditSettings {
    return this.cfg.credit;
  }

  /** GET backendUrl(apiBase, path)?<query>, unwrap envelope, return `data`. */
  async get(path: string, query?: Query): Promise<unknown> {
    return this.call("GET", path, { query });
  }

  /** POST backendUrl(apiBase, path) with JSON body, unwrap envelope, return `data`. */
  async post(path: string, body?: unknown): Promise<unknown> {
    return this.call("POST", path, { body });
  }

  /** Like get(), but a business rejection with `data.reason` is returned, not thrown. */
  async getOutcome(path: string, query?: Query): Promise<BackendOutcome> {
    return this.outcome("GET", path, { query });
  }

  /** Like post(), but a business rejection with `data.reason` is returned, not thrown. */
  async postOutcome(path: string, body?: unknown): Promise<BackendOutcome> {
    return this.outcome("POST", path, { body });
  }

  private async call(method: Method, path: string, opts: CallOpts): Promise<unknown> {
    const env = await this.fetchEnvelope(method, path, opts);
    if (env.code !== 0) throw appRejected(method, path, env);
    return env.data ?? {};
  }

  private async outcome(method: Method, path: string, opts: CallOpts): Promise<BackendOutcome> {
    const env = await this.fetchEnvelope(method, path, opts);
    if (env.code === 0) return { ok: true, data: env.data ?? {} };

    const data = isRecord(env.data) ? env.data : undefined;
    const reason = data?.reason;
    if (data && typeof reason === "string" && REASON_CODE.test(reason)) {
      // msg stays server-side (may contain internals); the reason code is public.
      console.error(`[backend] ${method} ${path} rejected: ${reason} ${env.msg ?? ""}`);
      return { ok: false, reason, data };
    }
    throw appRejected(method, path, env);
  }

  private async fetchEnvelope(method: Method, path: string, opts: CallOpts): Promise<Envelope> {
    // One place for every tool: maps the backend route under either kind of base (./url.ts).
    const url = backendUrl(this.cfg.apiBase, path);
    if (opts.query) {
      for (const [k, v] of Object.entries(opts.query)) {
        if (v !== undefined) url.searchParams.set(k, String(v));
      }
    }

    const { status, text } = await this.request(method, path, url, opts.body);

    // True infra failure (the backend wraps app errors in HTTP 200 envelopes).
    if (status >= 500) {
      console.error(`[backend] ${method} ${path} returned HTTP ${status}`);
      throw new McpError(ErrorCode.InternalError, "upstream error");
    }
    const env = parseEnvelope(text);
    if (env === undefined) {
      console.error(`[backend] ${method} ${path} returned something other than a JSON envelope`);
      throw new McpError(ErrorCode.InternalError, "upstream returned an unexpected response");
    }
    return env;
  }

  /** One HTTP exchange. The timeout covers it to the last byte of the body, not just the headers. */
  private async request(method: Method, path: string, url: URL, body: unknown): Promise<{ status: number; text: string }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutFor(path, this.cfg.timeoutMs));
    const post = method === "POST";
    try {
      const res = await fetch(url, {
        method,
        signal: controller.signal,
        headers: post ? { "content-type": "application/json" } : undefined,
        body: post ? JSON.stringify(body ?? {}) : undefined,
      });
      return { status: res.status, text: await readBody(res, MAX_RESPONSE_BYTES) };
    } catch (err) {
      const timedOut = err instanceof Error && err.name === "AbortError";
      // Log internal detail server-side; return a generic message to the caller.
      console.error(`[backend] ${method} ${path} ${timedOut ? "timeout" : "failed"}:`, err);
      throw new McpError(ErrorCode.InternalError, timedOut ? "upstream request timed out" : upstreamFailure(err));
    } finally {
      clearTimeout(timer);
    }
  }
}

function upstreamFailure(err: unknown): string {
  return err instanceof BodyTooLargeError ? "upstream response too large" : "upstream unavailable";
}

/** The backend's envelope, or undefined when the body is not one. */
function parseEnvelope(text: string): Envelope | undefined {
  try {
    const parsed = parseJsonExact(text);
    return isRecord(parsed) ? (parsed as unknown as Envelope) : undefined;
  } catch {
    return undefined;
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/**
 * App-level rejection (bad params, not found, ...). The backend `msg` is for
 * internal eyes (may contain SQL/paths) — log it, don't echo it.
 */
function appRejected(method: Method, path: string, env: Envelope): McpError {
  console.error(`[backend] ${method} ${path} app error: ${env.msg ?? "(no msg)"}`);
  return new McpError(ErrorCode.InvalidParams, "the backend rejected the request");
}
