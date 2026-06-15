import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { BackendClient } from "../backend/client.js";
import { registerSearchAgents } from "./searchAgents.js";
import { registerGetAgent } from "./getAgent.js";
import { registerGetAgentFeedback } from "./getAgentFeedback.js";
import { registerGetAgentCommerce } from "./getAgentCommerce.js";
import { registerListJobs } from "./listJobs.js";
import { registerGetJob } from "./getJob.js";
import { registerGetLeaderboard } from "./getLeaderboard.js";

/** Register all v1 query tools on the MCP server. */
export function registerAllTools(server: McpServer, client: BackendClient): void {
  registerSearchAgents(server, client);
  registerGetAgent(server, client);
  registerGetAgentFeedback(server, client);
  registerGetAgentCommerce(server, client);
  registerListJobs(server, client);
  registerGetJob(server, client);
  registerGetLeaderboard(server, client);
}
