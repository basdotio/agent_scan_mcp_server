import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { BackendClient } from "../backend/client.js";
import { Endpoints } from "../backend/endpoints.js";
import { AgentId } from "../schemas.js";
import { agentReminders } from "../credit/agentReminders.js";
import { isZeroAddress } from "../credit/address.js";
import { requireDeployment } from "../credit/deployment.js";
import { CreditInputError } from "../credit/errors.js";
import { rejectionPayload, withReminders } from "../credit/result.js";
import { ChecksummedAddress } from "../credit/schemas.js";
import { describe } from "../credit/wording.js";
import { asRaw } from "../mappers/coerce.js";
import { toDelegateQuote } from "../mappers/creditController.js";

const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

const inputShape = {
  agent_id: AgentId,
  delegate: ChecksummedAddress.optional().describe(
    "The hot wallet to name as the agent's delegate (mixed case must be a valid EIP-55 checksum). " +
      "Give either this or clear: true.",
  ),
  clear: z.literal(true).optional().describe("true removes the current delegate instead of naming one."),
};

const DESCRIPTION = describe(
  "Prepare setting or removing the delegate of an agent's BAS Credit line: returns the unsigned " +
    "pool.setDelegate transaction, which only the agent's current NFT owner can send. A delegate can draw on " +
    "the line and leave it but cannot sign the consent; one per agent, and it lapses when the NFT changes hands.",
  true,
);

/** delegate or clear, exactly one; the zero address only through clear. */
function delegateOf(delegate: string | undefined, clear: true | undefined): string {
  if ((delegate === undefined) === (clear === undefined)) {
    throw new CreditInputError("Give exactly one: delegate with the address to set, or clear: true to remove the current delegate.");
  }
  if (clear) return ZERO_ADDRESS;
  if (isZeroAddress(delegate!)) throw new CreditInputError("The zero address cannot be a delegate; to remove the delegate, pass clear: true.");
  return delegate!;
}

export function registerRequestDelegate(server: McpServer, client: BackendClient): void {
  server.registerTool(
    "request_delegate",
    {
      description: DESCRIPTION,
      inputSchema: inputShape,
      annotations: {
        title: "Request BAS Credit setDelegate transaction",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ agent_id, delegate, clear }) => {
      const dep = requireDeployment(client.credit.deployment);
      const target = delegateOf(delegate, clear);
      return withReminders(
        async () => {
          const res = await client.getOutcome(Endpoints.creditTxDelegate, { agent_id, delegate: target });
          return res.ok
            ? toDelegateQuote(asRaw(res.data), { agentId: agent_id, delegate: target }, dep)
            : rejectionPayload(res.reason, res.data);
        },
        () => agentReminders(client, agent_id),
      );
    },
  );
}
