/** What the startup log says about who can reach the tools. */
import type { Config } from "../config.js";
import { isLoopbackHost } from "./loopback.js";

export interface ExposureNote {
  level: "log" | "warn";
  text: string;
}

type ExposureConfig = Pick<Config, "host" | "authToken" | "allowedHosts" | "allowedOrigins">;

export function exposureNotes(cfg: ExposureConfig): ExposureNote[] {
  const listensLocally = isLoopbackHost(cfg.host);
  const local = listensLocally && cfg.allowedHosts.every(isLoopbackHost);
  return [
    ...(listensLocally
      ? [{ level: "log" as const, text: "listening on this machine only; set HOST=0.0.0.0 (and AGENT_SCAN_AUTH_TOKEN) to accept connections from other hosts" }]
      : []),
    ...(cfg.authToken === null
      ? [{
          level: "warn" as const,
          text: local
            ? "⚠️  AGENT_SCAN_AUTH_TOKEN not set — any program on this machine can call the tools"
            : "⚠️  AGENT_SCAN_ALLOW_UNAUTHENTICATED is set — anyone who can reach this address can call the tools",
        }]
      : []),
    ...(cfg.allowedOrigins.length === 0
      ? [{ level: "log" as const, text: "AGENT_SCAN_ALLOWED_ORIGINS not set — browser pages may call only from this machine" }]
      : []),
  ];
}
