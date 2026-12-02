import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { BackendClient } from "../backend/client.js";
import { Endpoints } from "../backend/endpoints.js";
import { agentReminders } from "../credit/agentReminders.js";
import { isRaw } from "../credit/loanStatus.js";
import type { OpenLoan } from "../credit/reminders.js";
import { creditResult, rejectionPayload } from "../credit/result.js";
import { LoanId } from "../credit/schemas.js";
import { describe } from "../credit/wording.js";
import { toRepayQuote } from "../mappers/creditTx.js";

const inputShape = {
  loan_id: LoanId.describe("Id of the borrowing to repay (loan_id, as shown by credit_record)"),
};

const DESCRIPTION = describe(
  "Prepare repayment of one BAS Credit borrowing: returns the amount due (principal plus the full fee; " +
    "repaid in one go, no partial repayment) and the unsigned approve + repay transactions. Anyone may send them.",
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
      const res = await client.getOutcome(Endpoints.creditTxRepay, { loan_id });
      if (!res.ok) return creditResult(rejectionPayload(res.reason, res.data), []);

      const quote = toRepayQuote(isRaw(res.data) ? res.data : {}, loan_id);
      const thisLoan: OpenLoan | undefined =
        quote.due_at !== undefined
          ? { loanId: loan_id, amountU: quote.principal_u, dueAt: quote.due_at, defaultableAt: quote.defaultable_at }
          : undefined;
      return creditResult(quote, await agentReminders(client, quote.agent_id, thisLoan));
    },
  );
}
