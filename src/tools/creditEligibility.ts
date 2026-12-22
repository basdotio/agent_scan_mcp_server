import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { BackendClient } from "../backend/client.js";
import { Endpoints } from "../backend/endpoints.js";
import { AgentId } from "../schemas.js";
import { agentReminders } from "../credit/agentReminders.js";
import { requireDeployment } from "../credit/deployment.js";
import { rejectionPayload, withReminders } from "../credit/result.js";
import { describe, MISSING_HELP } from "../credit/wording.js";
import { asRaw } from "../mappers/coerce.js";
import { toEligibility } from "../mappers/creditEligibility.js";

const inputShape = { agent_id: AgentId };

const DESCRIPTION = describe(
  "Step 1 of opening a BAS Credit line for an ERC-8004 agent on BSC. The backend picks the tier in a fixed order, " +
    "not the highest one the agent could reach, and returns: status (ready / need_bond), tier and amount, " +
    "pass / fail / skipped for each common check (the C group only), missing, the next step, the EIP-712 consent " +
    "the owner must sign, and, when a bond is required, the two unsigned bond transactions (approve, then deposit). " +
    `${MISSING_HELP} ` +
    "The call can take up to about a minute while the backend re-tests the agent. " +
    "Then the owner signs the consent and you call request_line.",
  true,
);

export function registerCreditEligibility(server: McpServer, client: BackendClient): void {
  server.registerTool(
    "credit_eligibility",
    {
      description: DESCRIPTION,
      inputSchema: inputShape,
      annotations: { title: "BAS Credit eligibility", readOnlyHint: true, openWorldHint: true },
    },
    async ({ agent_id }) => {
      const dep = requireDeployment(client.credit.deployment);
      return withReminders(
        async () => {
          const res = await client.getOutcome(Endpoints.creditEligibility, { agent_id });
          return res.ok
            ? toEligibility(asRaw(res.data), agent_id, dep)
            : rejectionPayload(res.reason, res.data, { assessment: true });
        },
        () => agentReminders(client, agent_id),
      );
    },
  );
}
