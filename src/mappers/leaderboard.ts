/**
 * Map leaderboard responses.
 *
 * - ScoreLeaderboardEntry has snake_case json tags (rank/score/agent/...).
 * - LeaderboardInfo (ecosystem) has NO json tags → PascalCase keys
 *   (spec §0.2.1). The mapper normalizes them to snake_case output.
 */
import type { AgentSummary } from "../types.js";
import { toAgentSummary } from "./agent.js";
import { type Raw, num, optNum } from "./coerce.js";

export interface LeaderboardEntry {
  rank: number;
  score: number;
  agent: AgentSummary;
  confidence?: number;
  lifetime_jobs?: number;
  lifetime_volume_usd?: number;
}

export function toLeaderboardEntries(raw: unknown): LeaderboardEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((r) => {
    const e = (r ?? {}) as Raw;
    return {
      rank: num(e.rank),
      score: num(e.score),
      agent: toAgentSummary((e.agent ?? {}) as Raw),
      confidence: optNum(e.confidence),
      lifetime_jobs: optNum(e.lifetime_jobs),
      lifetime_volume_usd: optNum(e.lifetime_volume_usd),
    };
  });
}

export interface Ecosystem {
  agent_amount: number;
  network_amount: number;
  feedback_amount: number;
  agent_amount_within_7days: number;
  job_created_amount: number;
  job_completed_amount: number;
  client_amount: number;
  payment_volume_usd: number;
}

/** Reads PascalCase source keys from LeaderboardInfo (no json tags). */
export function toEcosystem(raw: unknown): Ecosystem {
  const r = (raw ?? {}) as Raw;
  return {
    agent_amount: num(r.AgentAmount),
    network_amount: num(r.NetworkAmount),
    feedback_amount: num(r.FeedbackAmount),
    agent_amount_within_7days: num(r.AgentAmountWithIn7Days),
    job_created_amount: num(r.JobCreatedAmount),
    job_completed_amount: num(r.JobCompletedAmount),
    client_amount: num(r.ClientAmount),
    payment_volume_usd: num(r.PaymentVolumeUSD),
  };
}
