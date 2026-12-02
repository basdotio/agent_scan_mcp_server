import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { BackendClient, Query } from "../backend/client.js";
import { Endpoints } from "../backend/endpoints.js";
import { AgentId, EvmAddress } from "../schemas.js";
import { DotAiName } from "../credit/schemas.js";
import { CreditInputError } from "../credit/errors.js";
import { nowSeconds } from "../credit/format.js";
import { loanStatusFromRecord, recordsFrom } from "../credit/loanStatus.js";
import { buildReminders } from "../credit/reminders.js";
import { creditResult, rejectionPayload } from "../credit/result.js";
import { describe } from "../credit/wording.js";
import { toCreditRecord } from "../mappers/creditRecord.js";
import { type Raw, str } from "../mappers/coerce.js";

const inputShape = {
  agent_id: AgentId.optional(),
  address: EvmAddress.optional().describe("Owner or agent wallet; returns every linked agent"),
  name: DotAiName.optional().describe("Binance Agent ID .ai name; returns every linked agent"),
};

const DESCRIPTION = describe(
  "BAS Credit record of an agent on BSC: its credit line, repayment record (repaid, on time, late, " +
    "outstanding, next due date), progress toward a higher line, and whether it was ever not repaid on time. " +
    "Look up by exactly one of agent_id, address or name (.ai). Use it to check a counterparty or your own line. " +
    "Read-only.",
  false,
);

type Selector = { agent_id?: string; address?: string; name?: string };

function pickSelector(args: Selector): Query {
  const given = Object.entries(args).filter(([, v]) => v !== undefined);
  if (given.length !== 1) {
    throw new CreditInputError("请只提供 agent_id、address、name 三者之一。");
  }
  return Object.fromEntries(given);
}

/** Reminders per agent; prefixed with the agent id when several agents are shown. */
function recordReminders(records: Raw[]): string[] {
  const now = nowSeconds();
  return records.flatMap((r) => {
    const lines = buildReminders(loanStatusFromRecord(r), now);
    const id = str(r.agent_id);
    return records.length > 1 && /^\d{1,78}$/.test(id) ? lines.map((l) => `agent_id ${id}：${l}`) : lines;
  });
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
      const res = await client.getOutcome(Endpoints.creditCheck, pickSelector(args));
      if (!res.ok) return creditResult(rejectionPayload(res.reason, res.data), []);

      const raws = recordsFrom(res.data);
      return creditResult({ ok: true, records: raws.map(toCreditRecord) }, recordReminders(raws));
    },
  );
}
