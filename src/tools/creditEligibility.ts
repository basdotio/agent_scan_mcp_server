import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { BackendClient } from "../backend/client.js";
import { Endpoints } from "../backend/endpoints.js";
import { AgentId } from "../schemas.js";
import { agentReminders } from "../credit/agentReminders.js";
import { isRaw } from "../credit/loanStatus.js";
import { creditResult, rejectionPayload } from "../credit/result.js";
import { describe } from "../credit/wording.js";
import { toEligibility } from "../mappers/creditEligibility.js";

const inputShape = { agent_id: AgentId };

const DESCRIPTION = describe(
  "Step 1 of opening a BAS Credit line for an ERC-8004 agent on BSC. The backend picks the best tier the agent " +
    "qualifies for and returns: tier and amount, pass/fail per check, the next step, the EIP-712 consent the " +
    "owner must sign, and, when a bond is required, the unsigned bond transactions. " +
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
      const res = await client.getOutcome(Endpoints.creditEligibility, { agent_id });
      const body = res.ok
        ? toEligibility(isRaw(res.data) ? res.data : {}, agent_id)
        : rejectionPayload(res.reason, res.data);
      return creditResult(body, await agentReminders(client, agent_id));
    },
  );
}
