import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { BackendClient } from "../backend/client.js";
import { Endpoints } from "../backend/endpoints.js";
import { remindersFromLoans } from "../credit/agentReminders.js";
import { requireDeployment } from "../credit/deployment.js";
import { nowSeconds } from "../credit/format.js";
import { repayReleases } from "../credit/lineState.js";
import { fetchActiveLoans } from "../credit/loans.js";
import { creditResult, rejectionPayload, withReminders } from "../credit/result.js";
import { LoanId } from "../credit/schemas.js";
import { describe } from "../credit/wording.js";
import { asRaw } from "../mappers/coerce.js";
import { repayAgentId, toRepayQuote } from "../mappers/creditRepay.js";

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
      // A rejection (or a quote without agent_id) names no agent, so there is no list to remind from.
      if (!res.ok) return creditResult(rejectionPayload(res.reason, res.data), []);

      const data = asRaw(res.data);
      const agentId = repayAgentId(data);
      // The active list is both the reminder source and the independent bound on the amount due;
      // check says whether this repay ends a frozen line / settles a marked agent (gas floor).
      const [loans, releases] = await Promise.all([fetchActiveLoans(client, agentId), repayReleases(client, agentId)]);
      const { maxPrincipal, maxFeeBps } = client.credit;
      return withReminders(
        () => toRepayQuote(data, loan_id, { now: nowSeconds(), dep, loans, releases, caps: { maxPrincipal, maxFeeBps } }),
        async () => remindersFromLoans(loans),
      );
    },
  );
}
