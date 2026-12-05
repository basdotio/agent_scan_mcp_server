import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { BackendClient, Query } from "../backend/client.js";
import { Endpoints } from "../backend/endpoints.js";
import { AgentId } from "../schemas.js";
import { ChecksummedAddress, DotAiName } from "../credit/schemas.js";
import { requireDeployment } from "../credit/deployment.js";
import { CreditInputError } from "../credit/errors.js";
import { nowSeconds } from "../credit/format.js";
import { LOAN_DETAIL_UNKNOWN, type RecordLoans, aggregateFromRecord, recordLoans } from "../credit/loans.js";
import { buildReminders } from "../credit/reminders.js";
import { creditResult, rejectionPayload } from "../credit/result.js";
import { describe } from "../credit/wording.js";
import { recordsFrom, toCreditRecord } from "../mappers/creditRecord.js";
import { optUintId } from "../credit/assessment.js";
import type { Raw } from "../mappers/coerce.js";

const inputShape = {
  agent_id: AgentId.optional(),
  address: ChecksummedAddress.optional().describe("Owner, agent wallet or line holder; returns every linked agent"),
  name: DotAiName.optional().describe("Binance Agent ID .ai name; returns every linked agent"),
};

const DESCRIPTION = describe(
  "BAS Credit record of an agent on BSC: its credit line, repayment record (repaid, on time, late, " +
    "outstanding, next due date), each active borrowing with its loan_id (needed by request_repay), " +
    "progress toward a higher line, and whether it was ever not repaid on time. " +
    "Look up by exactly one of agent_id, address or name (.ai). Use it to check a counterparty or your own line. " +
    "Each record says whether the agent ID exists on the registry (exists) and who holds the line (line.owner); " +
    "an address or name lookup also returns that address's own facts (wallet: draws repaid on time, late, and not " +
    "repaid on time while it was the owner), to screen an owner across all its agents. " +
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

/** One record's active borrowings: the per-loan list when within the lookup cap, else check's aggregate. */
interface RecordLoanState extends RecordLoans {
  /** Not looked up because the per-call cap was reached. */
  capped: boolean;
}

/**
 * Fetch the active list only for the first `cap` records that check says have
 * active borrowings (address / name lookups return up to 20 agents; without a
 * cap one call would fan out to 21 backend requests).
 */
async function loansFor(client: BackendClient, records: Raw[], cap: number): Promise<RecordLoanState[]> {
  const active = records.flatMap((r, i) =>
    aggregateFromRecord(r).count > 0 && optUintId(r.agent_id) !== undefined ? [i] : [],
  );
  const lookedUp = new Set(active.slice(0, cap));
  return Promise.all(
    records.map(async (r, i) =>
      lookedUp.has(i)
        ? { ...(await recordLoans(client, r, optUintId(r.agent_id))), capped: false }
        : { status: aggregateFromRecord(r), capped: active.includes(i) },
    ),
  );
}

const cappedNote = (skipped: number, cap: number): string =>
  `本次最多逐笔查询 ${cap} 个 agent 的在借，另有 ${skipped} 个 agent 有在借，只列出汇总（没有 loan_id 和宽限期截止时间）。` +
  "请用 credit_record 按 agent_id 单独查询它们。";

/** Reminders per agent; prefixed with the agent id when several agents are shown. */
function recordReminders(records: Raw[], loans: RecordLoanState[], note: string | undefined): string[] {
  const now = nowSeconds();
  const lines = records.flatMap((r, i) => {
    const own = buildReminders(loans[i].status, now);
    const id = optUintId(r.agent_id);
    return records.length > 1 && id ? own.map((l) => `agent_id ${id}：${l}`) : own;
  });
  const failed = loans.some((l) => l.status.count > 0 && !l.loans && !l.capped);
  return [...lines, ...(failed ? [LOAN_DETAIL_UNKNOWN] : []), ...(note ? [note] : [])];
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

      const { records, query, wallet, malformed } = recordsFrom(res.data, args.agent_id);
      const cap = client.credit.recordLoanLookups;
      const loans = await loansFor(client, records, cap);
      const skipped = loans.filter((l) => l.capped).length;
      const loansNote = skipped > 0 ? cappedNote(skipped, cap) : undefined;
      const body = {
        ok: true,
        ...(query !== undefined ? { query } : {}),
        ...(wallet !== undefined ? { wallet } : {}),
        records: records.map((r, i) => toCreditRecord(r, loans[i].loans?.loans)),
        ...(malformed ? { note: MALFORMED_NOTE } : {}),
        ...(loansNote ? { loans_detail_note: loansNote } : {}),
      };
      return creditResult(body, recordReminders(records, loans, loansNote));
    },
  );
}
