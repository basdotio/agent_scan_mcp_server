import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { BackendClient } from "../backend/client.js";
import { Endpoints } from "../backend/endpoints.js";
import { agentReminders } from "../credit/agentReminders.js";
import { requireDeployment } from "../credit/deployment.js";
import { nowSeconds } from "../credit/format.js";
import type { OpenLoan } from "../credit/reminders.js";
import { creditResult, rejectionPayload } from "../credit/result.js";
import { LoanId } from "../credit/schemas.js";
import { describe } from "../credit/wording.js";
import { asRaw } from "../mappers/coerce.js";
import { toRepayQuote } from "../mappers/creditRepay.js";

const inputShape = {
  loan_id: LoanId.describe("Id of the borrowing to repay (loan_id, as listed by credit_record or the reminders)"),
};

const DESCRIPTION = describe(
  "Prepare repayment of one BAS Credit borrowing: returns the amount due (principal plus the full fee; " +
    "repaid in one go, no partial repayment), whether it is past due, and the two unsigned transactions " +
    "(approve, then repay). Anyone may send them.",
  true,
);

export function registerRequestRepay(server: McpServer, client: BackendClient): void {
  server.registerTool(
    "request_repay",
    {
      description: DESCRIPTION,
      inputSchema: inputShape,
      annotations: {
        title: "Request BAS Credit repay transactions",
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ loan_id }) => {
      const dep = requireDeployment(client.credit.deployment);
      const res = await client.getOutcome(Endpoints.creditTxRepay, { loan_id });
      if (!res.ok) return creditResult(rejectionPayload(res.reason, res.data), []);

      const quote = toRepayQuote(asRaw(res.data), loan_id, nowSeconds(), dep);
      const thisLoan: OpenLoan | undefined =
        quote.due_at !== undefined
          ? {
              loanId: loan_id,
              dueU: quote.due_u,
              dueAt: quote.due_at,
              ...(quote.defaultable_at !== undefined ? { defaultableAt: quote.defaultable_at } : {}),
              ...(quote.qualifies_after !== undefined ? { qualifiesAfter: quote.qualifies_after } : {}),
            }
          : undefined;
      return creditResult(quote, await agentReminders(client, quote.agent_id, thisLoan));
    },
  );
}
