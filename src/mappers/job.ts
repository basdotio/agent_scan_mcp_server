/**
 * Map backend types.CommerceJobDTO → CommerceJob.
 * The DTO already uses snake_case json tags, so this is a straight pick.
 */
import type { CommerceJob } from "../types.js";
import { type Raw, str, num, optNum } from "./coerce.js";

export function toCommerceJob(raw: Raw): CommerceJob {
  return {
    job_uid: num(raw.job_uid),
    chain_id: str(raw.chain_id),
    chain_name: raw.chain_name ? str(raw.chain_name) : undefined,
    commerce_contract: str(raw.commerce_contract),
    job_id: str(raw.job_id), // large ids arrive as strings (backend/json.ts)
    status: str(raw.status),
    updated_at: num(raw.updated_at),
    client: str(raw.client),
    provider: str(raw.provider),
    evaluator: str(raw.evaluator),
    description: raw.description ? str(raw.description) : undefined,
    payment_token: str(raw.payment_token),
    token_symbol: str(raw.token_symbol),
    payment_decimals: num(raw.payment_decimals),
    budget: str(raw.budget),
    budget_usd: num(raw.budget_usd),
    paid_amount: str(raw.paid_amount),
    paid_amount_usd: num(raw.paid_amount_usd),
    expired_at: optNum(raw.expired_at),
    submitted_at: optNum(raw.submitted_at),
    completed_at: optNum(raw.completed_at),
    latest_tx_hash: raw.latest_tx_hash ? str(raw.latest_tx_hash) : undefined,
  };
}

export function toCommerceJobs(raw: unknown): CommerceJob[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((r) => toCommerceJob((r ?? {}) as Raw));
}
