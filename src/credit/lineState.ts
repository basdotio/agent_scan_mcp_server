/**
 * Whether repaying this agent's loan will "release" (credit_line_api.md gas
 * table): the line is frozen, or the agent is already marked as not repaid on
 * time. Then pool.repay notifies the treasury hook and needs a much higher
 * gas limit (pendingTx.ts MIN_RELEASE_REPAY_GAS). Read from `check`
 * (`line.frozen`, `defaulted`).
 */
import type { BackendClient } from "../backend/client.js";
import { Endpoints } from "../backend/endpoints.js";
import { isRaw } from "../mappers/coerce.js";
import { optUintId } from "./assessment.js";

/** true / false from check; undefined when it could not be read (callers say so, never guess). */
export async function repayReleases(client: BackendClient, agentId: string): Promise<boolean | undefined> {
  try {
    const res = await client.getOutcome(Endpoints.creditCheck, { agent_id: agentId });
    if (!res.ok) {
      console.error(`[credit] line state lookup for agent ${agentId} rejected: ${res.reason}`);
      return undefined;
    }
    const record = res.data;
    if (!isRaw(record) || optUintId(record.agent_id) !== agentId || typeof record.defaulted !== "boolean") {
      console.error(`[credit] line state lookup for agent ${agentId}: not a check record for this agent`);
      return undefined;
    }
    const frozen = isRaw(record.line) && record.line.frozen === true;
    return frozen || record.defaulted;
  } catch (err) {
    console.error(`[credit] line state lookup failed for agent ${agentId}:`, err);
    return undefined;
  }
}
