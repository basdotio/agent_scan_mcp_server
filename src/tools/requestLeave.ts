import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { BackendClient } from "../backend/client.js";
import { Endpoints } from "../backend/endpoints.js";
import { AgentId } from "../schemas.js";
import { agentReminders } from "../credit/agentReminders.js";
import { requireDeployment } from "../credit/deployment.js";
import { nowSeconds } from "../credit/format.js";
import { rejectionPayload, withReminders } from "../credit/result.js";
import { describe } from "../credit/wording.js";
import { asRaw } from "../mappers/coerce.js";
import { toLeaveQuote } from "../mappers/creditController.js";

const inputShape = { agent_id: AgentId };

const DESCRIPTION = describe(
  "Prepare leaving an agent's BAS Credit line: returns the unsigned pool.leave transaction for the owner or " +
    "its delegate to send, what happens to the line (handed back whole to the sponsor; the repayment record " +
    "stays) and to the bond. Only possible with nothing outstanding, and it cannot be undone: using BAS Credit " +
    "again needs a new application, and that line starts at 5 USDC with a 5 USDC bond, for the same owner too.",
  true,
);

export function registerRequestLeave(server: McpServer, client: BackendClient): void {
  server.registerTool(
    "request_leave",
    {
      description: DESCRIPTION,
      inputSchema: inputShape,
      annotations: {
        title: "Request BAS Credit leave transaction",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ agent_id }) => {
      const dep = requireDeployment(client.credit.deployment);
      return withReminders(
        async () => {
          const res = await client.getOutcome(Endpoints.creditTxLeave, { agent_id });
          return res.ok ? toLeaveQuote(asRaw(res.data), agent_id, dep, nowSeconds()) : rejectionPayload(res.reason, res.data);
        },
        () => agentReminders(client, agent_id),
      );
    },
  );
}
