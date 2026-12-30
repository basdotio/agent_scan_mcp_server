import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { BackendClient } from "../backend/client.js";
import { Endpoints } from "../backend/endpoints.js";
import { AgentId } from "../schemas.js";
import { agentReminders } from "../credit/agentReminders.js";
import { parseUAmount } from "../credit/amount.js";
import { capsOf, overPrincipalCap, principalCapText } from "../credit/caps.js";
import { requireDeployment } from "../credit/deployment.js";
import { CreditInputError } from "../credit/errors.js";
import { rejectionPayload, withReminders } from "../credit/result.js";
import { Recipient, TermDays, UAmountInput } from "../credit/schemas.js";
import { describe } from "../credit/wording.js";
import { asRaw } from "../mappers/coerce.js";
import { toBorrowQuote } from "../mappers/creditBorrow.js";

const inputShape = {
  agent_id: AgentId,
  amount: UAmountInput.describe(
    'Amount to borrow in USDC, as a decimal string (e.g. "5"); JSON numbers are refused. Sent to the backend in smallest units.',
  ),
  term_days: TermDays.describe(
    "Term in whole days. The quote returns the recommended minimum term and the time after which repaying counts toward a higher line.",
  ),
  to: Recipient.describe(
    "Address that receives the borrowed USDC; any non-zero address except the pool contract itself (the pool " +
      "rejects a borrow to itself). Mixed case must be a valid EIP-55 checksum. It must be an address the owner named or confirms.",
  ),
};

const DESCRIPTION = describe(
  "Prepare a borrow against an agent's BAS Credit line: returns the quote (fee, due date, grace end, whether it " +
    "counts toward a higher line) and the unsigned borrow transaction for the owner or its delegate to send. " +
    "The fee is charged in full even if repaid early; repaying after the due date lowers the line.",
  true,
);

export function registerRequestBorrow(server: McpServer, client: BackendClient): void {
  server.registerTool(
    "request_borrow",
    {
      description: DESCRIPTION,
      inputSchema: inputShape,
      annotations: {
        title: "Request BAS Credit borrow transaction",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ agent_id, amount, term_days, to }) => {
      const dep = requireDeployment(client.credit.deployment);
      if (to.toLowerCase() === dep.pool.toLowerCase()) {
        throw new CreditInputError(
          "The pool contract cannot receive the borrowed USDC: the pool rejects a borrow to itself (InvalidParams), " +
            "so no transaction was prepared. Use the agent's or the owner's own wallet.",
        );
      }
      const caps = capsOf(client.credit);
      const units = parseUAmount(amount);
      if (units <= 0n) throw new CreditInputError("The amount to draw must be more than 0.");
      if (overPrincipalCap(units, caps)) {
        throw new CreditInputError(
          `A single draw is at most ${principalCapText(caps)} (this service's own cap, independent of the backend); no quote was requested. Lower the amount.`,
        );
      }
      const request = { agentId: agent_id, amount: units.toString(), termDays: term_days, to };

      return withReminders(
        async () => {
          const res = await client.getOutcome(Endpoints.creditTxBorrow, {
            agent_id,
            amount: request.amount,
            term_days,
            to,
          });
          return res.ok ? toBorrowQuote(asRaw(res.data), request, dep, caps) : rejectionPayload(res.reason, res.data);
        },
        () => agentReminders(client, agent_id),
      );
    },
  );
}
