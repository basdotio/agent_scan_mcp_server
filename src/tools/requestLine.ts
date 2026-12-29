import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { BackendClient } from "../backend/client.js";
import { Endpoints } from "../backend/endpoints.js";
import { AgentId } from "../schemas.js";
import { agentReminders } from "../credit/agentReminders.js";
import { envelopeMismatch } from "../credit/consent.js";
import { type CreditDeployment, requireDeployment } from "../credit/deployment.js";
import { CreditInputError } from "../credit/errors.js";
import { nowSeconds } from "../credit/format.js";
import { withReminders } from "../credit/result.js";
import { ConsentInput, type ConsentInputValue, type ConsentMessageInput, consentMessageOf } from "../credit/schemas.js";
import { MAX_SIGNATURE_BYTES, validateSignature } from "../credit/secrets.js";
import { describe } from "../credit/wording.js";
import { asRaw } from "../mappers/coerce.js";
import { toLineOffer, toLineRejection } from "../mappers/creditLine.js";

const inputShape = {
  agent_id: AgentId,
  consent: ConsentInput.describe(
    "The consent returned by credit_eligibility, unchanged: either the whole EIP-712 object or just its " +
      "`message` (agentId, sponsorId, owner, maxPremiumBps, nonce, deadline)",
  ),
  // Permissive here on purpose: format is checked in the handler so that a
  // pasted key or seed phrase gets a clear refusal instead of a schema error.
  consent_sig: z
    .string()
    .min(1)
    .max(2 + 2 * MAX_SIGNATURE_BYTES + 64)
    .describe(
      "The owner's EIP-712 signature over the consent, hex with or without 0x. With Binance Agentic Wallet, " +
        "the `signature` field of `baw sign-message execute --json`. Never a private key.",
    ),
  consent_sig_recovery: z
    .string()
    .max(8)
    .optional()
    .describe(
      "Only when the wallet returns the recovery id apart from the signature, as Binance Agentic Wallet does: " +
        "the `signatureRecovery` field (e.g. \"01\"). The service then builds the 65-byte signature the pool expects " +
        "(v 27/28). Leave it out for an ordinary 65-byte signature and for contract wallets.",
    ),
};

const DESCRIPTION = describe(
  "Step 2 of opening a BAS Credit line: submit the consent the owner signed (from credit_eligibility) and get " +
    "back the unsigned transaction that opens the line, for the owner to send and pay gas for. " +
    "Submit the consent within 30 minutes of getting it from credit_eligibility. The returned transaction also " +
    "expires, 30 minutes after it is issued. If either runs out, start again from credit_eligibility. " +
    "Like credit_eligibility, the answer lists the common checks (the C group only) and missing, and the call " +
    "can take up to about a minute while the backend re-tests the agent.",
  true,
);

const DEADLINE_SAFETY_SEC = 60;

/**
 * Fail fast on what the backend would reject anyway (spec C-9): a consent for
 * this agent, sponsored by the configured treasury root, with no premium, not
 * expired; and, when the whole EIP-712 object is given, exactly the configured
 * pool's domain and Consent types.
 */
function checkConsent(input: ConsentInputValue, agentId: string, dep: CreditDeployment): ConsentMessageInput {
  const consent = consentMessageOf(input);
  if (BigInt(consent.agentId).toString() !== agentId) {
    throw new CreditInputError(
      "The consent's agentId does not match agent_id; get a new consent for this agent with credit_eligibility.",
    );
  }
  if (BigInt(consent.maxPremiumBps) !== 0n) {
    throw new CreditInputError(
      "The consent's maxPremiumBps must be 0. Do not sign a consent that asks for a premium; get a new one with credit_eligibility.",
    );
  }
  if (BigInt(consent.sponsorId).toString() !== dep.rootId) {
    throw new CreditInputError(
      "The consent's sponsorId is not the BAS Credit treasury's sponsor identity. Do not sign this consent; get a new one with credit_eligibility.",
    );
  }
  if ("message" in input && envelopeMismatch(input, dep) !== undefined) {
    throw new CreditInputError(
      "The consent's signing domain or types do not match the BAS Credit pool this service is configured for " +
        "(name, version, chain ID, contract address or fields). Do not sign this consent; get a new one with credit_eligibility.",
    );
  }
  if (BigInt(consent.deadline) <= BigInt(nowSeconds() + DEADLINE_SAFETY_SEC)) {
    throw new CreditInputError(
      "The consent has expired or is about to; call credit_eligibility again for a new consent and have the owner sign it again.",
    );
  }
  return consent;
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
    async ({ agent_id, consent, consent_sig, consent_sig_recovery }) => {
      const dep = requireDeployment(client.credit.deployment);
      const signature = validateSignature(consent_sig, consent_sig_recovery);
      const message = checkConsent(consent, agent_id, dep);

      return withReminders(
        async () => {
          // Only the message is forwarded; the backend uses nothing else (creditLineRequest.go).
          const res = await client.postOutcome(Endpoints.creditLine, {
            agent_id,
            consent: message,
            consent_sig: signature,
          });
          return res.ok
            ? toLineOffer(asRaw(res.data), agent_id, message, dep)
            : toLineRejection(res.reason, res.data, agent_id, message, dep);
        },
        () => agentReminders(client, agent_id),
      );
    },
  );
}
