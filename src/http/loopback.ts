/**
 * "Is this name this machine?" — for the listen address, the Host header and
 * the Origin header. Names are compared as text; nothing is resolved.
 */

const LOOPBACK_V4 = /^127(?:\.\d{1,3}){3}$/;

/** A bare host name or IP address (IPv6 with or without brackets), without port. */
export function isLoopbackHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[(.*)\]$/, "$1");
  return h === "localhost" || h.endsWith(".localhost") || h === "::1" || LOOPBACK_V4.test(h);
}

/** The host name in a Host header ("localhost:8787" → "localhost"), or undefined if malformed. */
export function hostnameOf(hostHeader: string): string | undefined {
  // Only a host and an optional port: "a@b", "a/b" and "a?b" would parse as something else.
  if (!/^(?:\[[0-9a-fA-F:.]+\]|[A-Za-z0-9._-]+)(?::\d{1,5})?$/.test(hostHeader)) return undefined;
  try {
    return new URL(`http://${hostHeader}`).hostname;
  } catch {
    return undefined;
  }
}

/** True for a page served from this machine, on any port ("null" and other schemes are not). */
export function isLoopbackOrigin(origin: string): boolean {
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  return (url.protocol === "http:" || url.protocol === "https:") && isLoopbackHost(url.hostname);
}
