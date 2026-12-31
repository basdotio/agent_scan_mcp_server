import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { BackendClient } from "../backend/client.js";
import { Endpoints } from "../backend/endpoints.js";
import { isZeroAddress } from "../credit/address.js";
import { optUintId } from "../credit/assessment.js";
import { requireChain, requireDeployment } from "../credit/deployment.js";
import { CreditUpstreamError, UPSTREAM_DATA_REFUSED } from "../credit/errors.js";
import {
  MAX_DESCRIPTION_CHARS,
  MAX_NAME_CHARS,
  REGISTRY_CHAIN_ID,
  type Registration,
  buildRegistration,
  cleanDescription,
  cleanName,
  siteLink,
} from "../credit/registration.js";
import { creditResult, rejectionPayload } from "../credit/result.js";
import { ChecksummedAddress } from "../credit/schemas.js";
import { cleanName as cleanBackendName } from "../credit/text.js";
import { HOSTED_NOTICE, bawTxHint, describe } from "../credit/wording.js";
import { type Raw, isRaw } from "../mappers/coerce.js";

/** A text that goes on chain, cleaned; a refusal says why and never repeats the text. */
const onChainText = (clean: (value: string) => string) =>
  z.string().transform((value, ctx) => {
    try {
      return clean(value);
    } catch (err) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: err instanceof Error ? err.message : "not usable" });
      return z.NEVER;
    }
  });

const inputShape = {
  owner: ChecksummedAddress.refine((a) => !isZeroAddress(a), "the zero address is not a wallet")
    .optional()
    .describe(
      "The agent's own wallet, which will send the transaction and so own the new agent and its line. " +
        "Leave it out to get a link for the owner's wallet.",
    ),
  name: onChainText(cleanName).describe(`Public name of the agent, at most ${MAX_NAME_CHARS} characters`),
  description: onChainText(cleanDescription).describe(
    `What the agent does; public, at most ${MAX_DESCRIPTION_CHARS} characters`,
  ),
  another: z.boolean().optional().describe("true: register one even if the wallet owns or is linked to an agent already"),
};

const DESCRIPTION = describe(
  "Prepare registering an ERC-8004 agent on BSC, for an owner who has none: a BAS Credit line needs one. " +
    "The wallet that sends the registration owns the agent, and the bond, the consent and the repayment record " +
    "go with it, so use the wallet that will hold the line. Without owner it returns site_link, a page where the " +
    "owner registers from their own wallet: the usual choice, and the only one for an agent with no wallet (never " +
    "make a wallet or a key for this). With owner it returns the unsigned transaction to send from that wallet; it " +
    "moves no USDC and costs only gas. The name and description are public and stay on chain for good: agree on both " +
    "texts with the owner first, and get their explicit yes every time; rules do not cover it. This service never " +
    "holds keys, never signs and never broadcasts. Never pass a private key or seed phrase to any tool. " +
    "ALREADY_HAS_AGENT means the wallet owns or is linked to an agent: use one it owns. A newly registered agent can apply right away.",
  false,
);

interface HeldAgent {
  agent_id: string;
  name?: string;
}

/** The agents the wallet has already; an answer that does not say is refused, not read as none. */
function heldAgents(data: Raw): HeldAgent[] {
  const rows: unknown = data.agents;
  if (!Array.isArray(rows)) throw new CreditUpstreamError(UPSTREAM_DATA_REFUSED, "check: no agents list");
  return rows.flatMap((row): HeldAgent[] => {
    const id = isRaw(row) ? optUintId(row.agent_id) : undefined;
    if (!isRaw(row) || id === undefined) throw new CreditUpstreamError(UPSTREAM_DATA_REFUSED, "check: agent without an id");
    const name = cleanBackendName(row.name);
    return row.exists === false ? [] : [{ agent_id: id, ...(name === undefined ? {} : { name }) }];
  });
}

const PUBLIC_FOR_GOOD =
  "The name and the description are public and stay on chain for good. Show both to the owner and get an explicit " +
  "yes before anything is sent; rules do not cover it.";
const NEXT =
  "Once the transaction has succeeded the agent exists. About a minute later, look the wallet up with credit_record by " +
  "address: the newest agent comes first. Check that its number is new, tell the owner, then go on with " +
  "credit_eligibility. If it is not listed yet, the list is behind: wait and look again, and never register again for " +
  "that. A receipt has the number too: topics[3] of the registry's Transfer log, in hex.";

function linkBody(made: Registration): object {
  return {
    ok: true,
    next_step: "owner_registers_on_site",
    registration: made.registration,
    site_link: siteLink(made.registration),
    instructions: [
      "Give the owner site_link as it stands: the page has both texts filled in, and their own wallet confirms and pays the gas.",
      PUBLIC_FOR_GOOD,
      "When the owner has registered, ask for the agent ID the page shows, then go on with credit_eligibility.",
    ],
  };
}

function transactionBody(made: Registration, owner: string): object {
  const { chain_id, gas } = made.transaction;
  return {
    ok: true,
    owner,
    next_step: "send_registration",
    ...made,
    instructions: [
      PUBLIC_FOR_GOOD,
      `Only send it from ${owner}: whichever wallet sends it owns the agent. Suggested gas: ${gas}.`,
      "Send it once. If it is unclear whether it went through, look at the wallet's transactions before trying again: a second one registers a second agent.",
      bawTxHint(chain_id, "With the owner's yes to this registration"),
      NEXT,
      HOSTED_NOTICE,
    ],
  };
}

const alreadyHas = (agents: HeldAgent[]): object => ({
  ok: false,
  reason: "ALREADY_HAS_AGENT",
  message:
    "This wallet owns, or is linked to, the agents listed here: use one that it owns (credit_eligibility). An agent can " +
    "also be listed because this is its agent wallet or it holds its line; ownerOf(agent_id) on the ERC-8004 registry says who " +
    "owns it. Pass another = true only if the wallet owns none of them, or the owner wants one more; a wallet has one " +
    "credit line at a time, whatever it owns.",
  next_step: "use_existing_agent",
  agents,
});

export function registerRequestRegister(server: McpServer, client: BackendClient): void {
  server.registerTool(
    "request_register",
    {
      description: DESCRIPTION,
      inputSchema: inputShape,
      annotations: {
        title: "Request ERC-8004 agent registration",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ owner, name, description, another }): Promise<CallToolResult> => {
      const dep = requireDeployment(client.credit.deployment);
      requireChain("registry", REGISTRY_CHAIN_ID, dep.chainId);
      const made = buildRegistration(name, description);
      if (owner === undefined) return creditResult(linkBody(made), []);
      if (another !== true) {
        const res = await client.getOutcome(Endpoints.creditCheck, { address: owner });
        if (!res.ok) return creditResult(rejectionPayload(res.reason, res.data), []);
        const agents = heldAgents(isRaw(res.data) ? res.data : {});
        if (agents.length > 0) return creditResult(alreadyHas(agents), []);
      }
      return creditResult(transactionBody(made, owner), []);
    },
  );
}
