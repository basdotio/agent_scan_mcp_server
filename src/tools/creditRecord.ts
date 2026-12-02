import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { BackendClient, Query } from "../backend/client.js";
import { Endpoints } from "../backend/endpoints.js";
import { AgentId, EvmAddress } from "../schemas.js";
import { DotAiName } from "../credit/schemas.js";
import { requireDeployment } from "../credit/deployment.js";
import { CreditInputError } from "../credit/errors.js";
import { nowSeconds } from "../credit/format.js";
import { LOAN_DETAIL_UNKNOWN, type RecordLoans, recordLoans } from "../credit/loans.js";
import { buildReminders } from "../credit/reminders.js";
import { creditResult, rejectionPayload } from "../credit/result.js";
import { describe } from "../credit/wording.js";
import { recordsFrom, toCreditRecord } from "../mappers/creditRecord.js";
import { optUintId } from "../credit/assessment.js";
import type { Raw } from "../mappers/coerce.js";

const inputShape = {
  agent_id: AgentId.optional(),
  address: EvmAddress.optional().describe("Owner, agent wallet or line holder; returns every linked agent"),
  name: DotAiName.optional().describe("Binance Agent ID .ai name; returns every linked agent"),
};

const DESCRIPTION = describe(
  "BAS Credit record of an agent on BSC: its credit line, repayment record (repaid, on time, late, " +
    "outstanding, next due date), each active borrowing with its loan_id (needed by request_repay), " +
    "progress toward a higher line, and whether it was ever not repaid on time. " +
    "Look up by exactly one of agent_id, address or name (.ai). Use it to check a counterparty or your own line. " +
    "Read-only.",
  false,
);

const MALFORMED_NOTE = "后端返回的记录格式不符合预期，未能列出结果。请稍后重试。";

type Selector = { agent_id?: string; address?: string; name?: string };

function pickSelector(args: Selector): Query {
  const given = Object.entries(args).filter(([, v]) => v !== undefined);
  if (given.length !== 1) {
    throw new CreditInputError("请只提供 agent_id、address、name 三者之一。");
  }
  return Object.fromEntries(given);
}

/** Reminders per agent; prefixed with the agent id when several agents are shown. */
function recordReminders(records: Raw[], loans: RecordLoans[]): string[] {
  const now = nowSeconds();
  const lines = records.flatMap((r, i) => {
    const own = buildReminders(loans[i].status, now);
    const id = optUintId(r.agent_id);
    return records.length > 1 && id ? own.map((l) => `agent_id ${id}：${l}`) : own;
  });
  const undetailed = loans.some((l) => l.status.count > 0 && !l.loans);
  return undetailed ? [...lines, LOAN_DETAIL_UNKNOWN] : lines;
}

export function registerCreditRecord(server: McpServer, client: BackendClient): void {
  server.registerTool(
    "credit_record",
    {
      description: DESCRIPTION,
      inputSchema: inputShape,
      annotations: { title: "BAS Credit record", readOnlyHint: true, openWorldHint: true },
    },
    async (args) => {
      requireDeployment(client.credit.deployment);
      const selector = pickSelector(args);
      const res = await client.getOutcome(Endpoints.creditCheck, selector);
      if (!res.ok) return creditResult(rejectionPayload(res.reason, res.data), []);

      const { records, query, malformed } = recordsFrom(res.data, selector.agent_id !== undefined);
      const loans = await Promise.all(records.map((r) => recordLoans(client, r, optUintId(r.agent_id))));
      const body = {
        ok: true,
        ...(query !== undefined ? { query } : {}),
        records: records.map((r, i) => toCreditRecord(r, loans[i].loans?.loans)),
        ...(malformed ? { note: MALFORMED_NOTE } : {}),
      };
      return creditResult(body, recordReminders(records, loans));
    },
  );
}
