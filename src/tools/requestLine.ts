import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { BackendClient } from "../backend/client.js";
import { Endpoints } from "../backend/endpoints.js";
import { AgentId } from "../schemas.js";
import { agentReminders } from "../credit/agentReminders.js";
import { CreditInputError } from "../credit/errors.js";
import { nowSeconds } from "../credit/format.js";
import { creditResult, rejectionPayload } from "../credit/result.js";
import { ConsentMessage, type ConsentMessageInput } from "../credit/schemas.js";
import { validateSignature } from "../credit/secrets.js";
import { describe } from "../credit/wording.js";
import { isRaw } from "../credit/loanStatus.js";
import { toLineOffer } from "../mappers/creditTx.js";

const inputShape = {
  agent_id: AgentId,
  consent: ConsentMessage.describe(
    "The `message` object of the consent returned by credit_eligibility, unchanged " +
      "(agentId, sponsorId, owner, maxPremiumBps, nonce, deadline)",
  ),
  // Permissive here on purpose: format is checked in the handler so that a
  // pasted key or seed phrase gets a clear refusal instead of a schema error.
  consent_sig: z
    .string()
    .min(1)
    .max(8200)
    .describe("The owner's EIP-712 signature over the consent (0x-prefixed hex). Never a private key."),
};

const DESCRIPTION = describe(
  "Step 2 of opening a BAS Credit line: submit the consent the owner signed (from credit_eligibility) and get " +
    "back the unsigned transaction that opens the line, for the owner to send and pay gas for. " +
    "The returned transaction expires after a short time; if it does, start again from credit_eligibility.",
  true,
);

const DEADLINE_SAFETY_SEC = 60;

/** Fail fast on what the backend would reject anyway (spec C-9), and refuse any premium. */
function checkConsent(consent: ConsentMessageInput, agentId: string): void {
  if (consent.agentId !== agentId) {
    throw new CreditInputError("同意书里的 agentId 与 agent_id 不一致，请用 credit_eligibility 为这个 agent 重新获取同意书。");
  }
  if (consent.maxPremiumBps !== "0") {
    throw new CreditInputError("同意书的 maxPremiumBps 必须为 0。请不要签署要求溢价的同意书，用 credit_eligibility 重新获取。");
  }
  if (BigInt(consent.deadline) <= BigInt(nowSeconds() + DEADLINE_SAFETY_SEC)) {
    throw new CreditInputError("同意书已过期或即将过期，请重新调用 credit_eligibility 获取新的同意书，由 owner 重新签名。");
  }
}

export function registerRequestLine(server: McpServer, client: BackendClient): void {
  server.registerTool(
    "request_line",
    {
      description: DESCRIPTION,
      inputSchema: inputShape,
      annotations: {
        title: "Request BAS Credit line transaction",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async ({ agent_id, consent, consent_sig }) => {
      const signature = validateSignature(consent_sig);
      checkConsent(consent, agent_id);

      const res = await client.postOutcome(Endpoints.creditLine, {
        agent_id,
        consent,
        consent_sig: signature,
      });
      const body = res.ok
        ? toLineOffer(isRaw(res.data) ? res.data : {}, agent_id)
        : rejectionPayload(res.reason, res.data);
      return creditResult(body, await agentReminders(client, agent_id));
    },
  );
}
