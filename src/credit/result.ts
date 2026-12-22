/** Build MCP results for the credit tools. */
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { Raw } from "../mappers/coerce.js";
import { type PublicCheck, optNextStep, toChecks, toMissing, toNotes } from "./assessment.js";
import { optTimestamp } from "./format.js";
import { reasonMessage } from "./reasons.js";
import { reminderBlock } from "./reminders.js";

const text = (t: string) => ({ type: "text" as const, text: t });

/**
 * JSON payload first; reminders (spec §9.4) as a trailing text block so they
 * are literally the last thing in the result.
 */
export function creditResult(body: object, reminders: readonly string[]): CallToolResult {
  const json = text(JSON.stringify(body, null, 2));
  return reminders.length === 0 ? { content: [json] } : { content: [json, text(reminderBlock(reminders))] };
}

/**
 * A thrown refusal as the error result the MCP SDK would build (same message),
 * plus the reminders block, since spec §9.4 asks for reminders on every result
 * about an agent with active borrowings, errors included.
 */
export function refusalResult(err: unknown, reminders: readonly string[]): CallToolResult {
  const message = text(err instanceof Error ? err.message : String(err));
  return {
    isError: true,
    content: reminders.length === 0 ? [message] : [message, text(reminderBlock(reminders))],
  };
}

/**
 * Run the part of a tool that talks to the backend; success, business
 * rejection or refusal alike end with `reminders()` (fetched after `body`).
 */
export async function withReminders(
  body: () => object | Promise<object>,
  reminders: () => Promise<readonly string[]>,
): Promise<CallToolResult> {
  let payload: object;
  try {
    payload = await body();
  } catch (err) {
    return refusalResult(err, await reminders());
  }
  return creditResult(payload, await reminders());
}

export interface Rejection {
  ok: false;
  reason: string;
  message: string;
  next_step?: string;
  checks?: PublicCheck[];
  /** Eligibility and line only (always there): bond-free conditions the owner can still fix. */
  missing?: string[];
  retry_at?: number;
  notes?: string[];
}

export interface RejectionExtras {
  hasTransaction?: boolean;
  /** An eligibility or line answer (the public assessment): `missing` is always output. */
  assessment?: boolean;
}

/**
 * A business rejection (`code 1` + `data.reason`, credit_line_api.md
 * response envelope). Only these extras survive: next step, per-check
 * pass / fail / skipped, `missing` (eligibility and line), `retry_at` and
 * notes. Transactions attached to a rejection are handled by the line mapper
 * only (INVITE_PENDING, NEED_BOND); here they are dropped.
 */
export function rejectionPayload(reason: string, data: Raw, extras: RejectionExtras = {}): Rejection {
  const retryAt = optTimestamp(data.retry_at);
  const nextStep = optNextStep(data.next_step);
  const checks = toChecks(data.checks);
  const notes = toNotes(data.notes);
  return {
    ok: false,
    reason,
    message: reasonMessage(reason, { retryAt, hasTransaction: extras.hasTransaction }),
    ...(nextStep ? { next_step: nextStep } : {}),
    ...(checks.length > 0 ? { checks } : {}),
    ...(extras.assessment ? { missing: toMissing(data.missing) } : {}),
    ...(retryAt !== undefined ? { retry_at: retryAt } : {}),
    ...(notes.length > 0 ? { notes } : {}),
  };
}
