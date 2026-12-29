/**
 * Agent Scan MCP Server — entry point.
 *
 * Exposes 7 read-only query tools plus 7 BAS Credit tools (which only return
 * unsigned transactions — no keys, no signing, no broadcasting) over
 * Streamable HTTP (app.ts).
 */
import { createApp } from "./app.js";
import { BackendClient } from "./backend/client.js";
import { isGatewayBase } from "./backend/url.js";
import { type Config, loadConfig } from "./config.js";
import { type DotEnvResult, loadDotEnv } from "./env.js";
import { isLoopbackHost } from "./http/loopback.js";

function logExposure(cfg: Config): void {
  const local = isLoopbackHost(cfg.host);
  if (local) {
    console.log("listening on this machine only; set HOST=0.0.0.0 (and AGENT_SCAN_AUTH_TOKEN) to accept connections from other hosts");
  }
  if (cfg.authToken === null) {
    console.warn(
      local && cfg.allowedHosts.every(isLoopbackHost)
        ? "⚠️  AGENT_SCAN_AUTH_TOKEN not set — any program on this machine can call the tools"
        : "⚠️  AGENT_SCAN_ALLOW_UNAUTHENTICATED is set — anyone who can reach this address can call the tools",
    );
  }
  if (cfg.allowedOrigins.length === 0) {
    console.log("AGENT_SCAN_ALLOWED_ORIGINS not set — browser pages may call only from this machine");
  }
}

function logStartup(cfg: Config, dotEnv: DotEnvResult): void {
  const baseKind = isGatewayBase(cfg.apiBase) ? "public gateway, /agent/<route> → <base>/<route>" : "backend root";
  console.log(`agent-scan MCP server on ${cfg.host}:${cfg.port}/mcp → backend ${cfg.apiBase} (${baseKind})`);
  if (dotEnv.loaded) console.log(`loaded ${dotEnv.path} (variables already set in the environment take precedence)`);
  logExposure(cfg);
  const credit = cfg.credit.deployment;
  if (credit === null) {
    console.warn("⚠️  AGENT_SCAN_CREDIT_* not set — the 7 BAS Credit tools refuse every call (values: .env.example)");
    return;
  }
  console.log(
    `BAS Credit pinned to chain ${credit.chainId}: pool ${credit.pool} treasury ${credit.treasury} ` +
      `bond ${credit.bond} (amount ${credit.bondAmount}) asset ${credit.asset} root ${credit.rootId}`,
  );
}

// Before loadConfig: ./.env fills in only what the environment doesn't already set.
const dotEnv = loadDotEnv();
if (!dotEnv.loaded && dotEnv.reason === "unsupported") {
  console.warn(`⚠️  ${dotEnv.path} not loaded: Node ${process.version} lacks process.loadEnvFile (needs >= 20.12)`);
}
const cfg = loadConfig();
createApp(cfg, new BackendClient(cfg)).listen(cfg.port, cfg.host, () => logStartup(cfg, dotEnv));
