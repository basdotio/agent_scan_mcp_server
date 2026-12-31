import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { BackendClient } from "../backend/client.js";
import { registerSearchAgents } from "./searchAgents.js";
import { registerGetAgent } from "./getAgent.js";
import { registerGetAgentFeedback } from "./getAgentFeedback.js";
import { registerGetAgentCommerce } from "./getAgentCommerce.js";
import { registerListJobs } from "./listJobs.js";
import { registerGetJob } from "./getJob.js";
import { registerGetLeaderboard } from "./getLeaderboard.js";
import { registerCreditRecord } from "./creditRecord.js";
import { registerCreditEligibility } from "./creditEligibility.js";
import { registerRequestRegister } from "./requestRegister.js";
import { registerRequestLine } from "./requestLine.js";
import { registerRequestBorrow } from "./requestBorrow.js";
import { registerRequestRepay } from "./requestRepay.js";
import { registerRequestDelegate } from "./requestDelegate.js";
import { registerRequestLeave } from "./requestLeave.js";

/** Register the v1 query tools and the BAS Credit tools on the MCP server. */
export function registerAllTools(server: McpServer, client: BackendClient): void {
  registerSearchAgents(server, client);
  registerGetAgent(server, client);
  registerGetAgentFeedback(server, client);
  registerGetAgentCommerce(server, client);
  registerListJobs(server, client);
  registerGetJob(server, client);
  registerGetLeaderboard(server, client);

  // BAS Credit (credit line spec §9.4). The request_* tools only return
  // unsigned transactions; nothing here holds keys, signs or broadcasts.
  registerCreditRecord(server, client);
  registerCreditEligibility(server, client);
  registerRequestRegister(server, client);
  registerRequestLine(server, client);
  registerRequestBorrow(server, client);
  registerRequestRepay(server, client);
  registerRequestDelegate(server, client);
  registerRequestLeave(server, client);
}
