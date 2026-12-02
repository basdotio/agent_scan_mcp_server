/** Build MCP results for the credit tools. */
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { type Raw, optStr } from "../mappers/coerce.js";
import { toChecks } from "../mappers/creditEligibility.js";
import { optTimestamp } from "./format.js";
import { toPendingTx, toPendingTxList, type PendingTx } from "./pendingTx.js";
import { reasonMessage } from "./reasons.js";
import { reminderBlock } from "./reminders.js";

/**
 * JSON payload first; reminders (spec §9.4) as a trailing text block so they
 * are literally the last thing in the result.
 */
export function creditResult(body: object, reminders: readonly string[]): CallToolResult {
  const json = { type: "text" as const, text: JSON.stringify(body, null, 2) };
  return reminders.length === 0
    ? { content: [json] }
    : { content: [json, { type: "text" as const, text: reminderBlock(reminders) }] };
}

export interface Rejection {
  ok: false;
  reason: string;
  message: string;
  checks?: Array<{ id: string; passed: boolean }>;
  next_epoch_at?: number;
  bond_txs?: PendingTx[];
  tx?: PendingTx;
  expiry?: number;
}

/**
 * A business rejection (`code != 0` + `data.reason`). Only whitelisted extras
 * survive: per-check pass/fail, next period start, and pending txs (validated).
 */
export function rejectionPayload(reason: string, data: Raw): Rejection {
  const nextEpochAt = optTimestamp(data.next_epoch_at);
  const checks = toChecks(data.checks);
  const expiry = optTimestamp(data.expiry);
  return {
    ok: false,
    reason,
    message: reasonMessage(reason, { nextEpochAt }),
    ...(checks.length > 0 ? { checks } : {}),
    ...(nextEpochAt !== undefined ? { next_epoch_at: nextEpochAt } : {}),
    ...(data.bond_txs !== undefined ? { bond_txs: toPendingTxList(data.bond_txs) } : {}),
    ...(data.tx !== undefined ? { tx: toPendingTx(data.tx) } : {}),
    ...(expiry !== undefined ? { expiry } : {}),
  };
}

/** Agent id echoed back by the backend, if it is a well-formed uint. */
export function optAgentId(v: unknown): string | undefined {
  const s = optStr(v);
  return s !== undefined && /^\d{1,78}$/.test(s) ? s : undefined;
}
