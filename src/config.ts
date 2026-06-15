/**
 * Runtime configuration, read once from environment at startup.
 * Fails fast if a required value is missing.
 */

export interface Config {
  apiBase: string;
  authToken: string | null;
  rateLimitPerMin: number;
  timeoutMs: number;
  port: number;
  /** Allowed Origin header values; empty = allow any (dev). Exact match. */
  allowedOrigins: string[];
  /** express `trust proxy` setting (number of hops); 0 = disabled. */
  trustProxyHops: number;
  /** Idle session TTL in ms; sessions untouched longer are reaped. */
  sessionTtlMs: number;
}

function readInt(name: string, fallback: number, min = 1): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const n = Number.parseInt(raw, 10);
  if (Number.isNaN(n) || n < min) {
    throw new Error(`invalid ${name}: expected integer >= ${min}, got "${raw}"`);
  }
  return n;
}

function readList(name: string): string[] {
  const raw = (process.env[name] ?? "").trim();
  if (raw === "") return [];
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s !== "");
}

export function loadConfig(): Config {
  const apiBase = (process.env.AGENT_SCAN_API_BASE ?? "").trim();
  if (apiBase === "") {
    throw new Error(
      "AGENT_SCAN_API_BASE is required (the erc8004 backend base URL, e.g. http://localhost:8080)",
    );
  }

  const authTokenRaw = (process.env.AGENT_SCAN_AUTH_TOKEN ?? "").trim();

  return {
    // strip a single trailing slash so path joins are predictable
    apiBase: apiBase.replace(/\/+$/, ""),
    authToken: authTokenRaw === "" ? null : authTokenRaw,
    rateLimitPerMin: readInt("AGENT_SCAN_RATE_LIMIT", 60),
    timeoutMs: readInt("AGENT_SCAN_TIMEOUT", 10_000),
    port: readInt("PORT", 8787),
    allowedOrigins: readList("AGENT_SCAN_ALLOWED_ORIGINS"),
    trustProxyHops: readInt("AGENT_SCAN_TRUST_PROXY", 0, 0),
    sessionTtlMs: readInt("AGENT_SCAN_SESSION_TTL_MS", 30 * 60_000),
  };
}
