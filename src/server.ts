import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { BackendClient } from "./backend/client.js";
import { registerAllTools } from "./tools/index.js";

/** Build a fresh MCP server instance with all v1 tools registered. */
export function buildServer(client: BackendClient): McpServer {
  const server = new McpServer({ name: "agent-scan", version: "0.1.0" });
  registerAllTools(server, client);
  return server;
}
