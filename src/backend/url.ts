/**
 * Where a backend route (`Endpoints`, always `/agent/...`) is requested, given
 * AGENT_SCAN_API_BASE. Two kinds of base are accepted:
 *
 *   - the backend root (self-hosted, e.g. `http://localhost:8080`): the
 *     backend serves its own routes, so `/agent/<rest>` → `<base>/agent/<rest>`;
 *   - the public gateway (e.g. `https://www.agent.bas.io/agent/api`): it only
 *     serves `/agent/api/<rest>` and rewrites that to the backend's
 *     `/agent/<rest>`, so `/agent/<rest>` → `<base>/<rest>`.
 *
 * A base is the gateway form when its URL path ends with `/agent/api`
 * (trailing slashes ignored); `agent/api` anywhere else in the path is not.
 * Query strings and bodies are the caller's business and are not touched here.
 */

/** Path suffix that marks the public gateway's API root. */
const GATEWAY_PATH_SUFFIX = "/agent/api";
/** The backend's route prefix, which the gateway's API root stands in for. */
const BACKEND_ROUTE_PREFIX = "/agent";

/** Trim surrounding whitespace and trailing slashes so path joins are predictable. */
export function normaliseApiBase(raw: string): string {
  return raw.trim().replace(/\/+$/, "");
}

/** True when the base is the public gateway's API root (path ends with `/agent/api`). */
export function isGatewayBase(apiBase: string): boolean {
  const path = new URL(normaliseApiBase(apiBase)).pathname.replace(/\/+$/, "");
  return path.endsWith(GATEWAY_PATH_SUFFIX);
}

/**
 * The URL for backend route `route` under `apiBase`. Routes outside `/agent/`
 * are appended as-is under either kind of base.
 */
export function backendUrl(apiBase: string, route: string): URL {
  const base = normaliseApiBase(apiBase);
  const viaGateway = isGatewayBase(base) && route.startsWith(`${BACKEND_ROUTE_PREFIX}/`);
  return new URL(base + (viaGateway ? route.slice(BACKEND_ROUTE_PREFIX.length) : route));
}
