/**
 * Map backend AgentCreditsResp → GetAgentOutput (spec §2).
 *
 * The credits endpoint already uses snake_case json tags, but we still map
 * explicitly to (a) enforce the documented contract shape and (b) avoid leaking
 * any extra backend fields to callers.
 */
import { type Raw, str, num, numOrNull } from "./coerce.js";

export interface AgentProfile {
  identity: {
    uid: string;
    agent_id: string;
    name: string;
    description: string;
    avatar: string;
    agent_wallet: string;
    owner: string;
    chain_id: string;
    chain_name: string;
    chain_logo: string;
    identity_registry: string;
    registered_at: number;
    verification_level: string;
    skills: string[];
    no_activity: boolean;
  } | null;
  commerce: {
    score: number | null;
    confidence: number;
    total_jobs: number;
    total_volume_usd: number;
    roles: unknown[];
  } | null;
  feedback: {
    credit_score: number | null;
    confidence: number;
    total_feedbacks: number;
    revoked_count: number;
    last_updated: number;
  } | null;
}

export function toAgentProfile(data: Raw): AgentProfile {
  const id = (data.identity ?? null) as Raw | null;
  const co = (data.commerce ?? null) as Raw | null;
  const fb = (data.feedback ?? null) as Raw | null;

  return {
    identity: id
      ? {
          uid: str(id.uid),
          agent_id: str(id.agent_id),
          name: str(id.name),
          description: str(id.description),
          avatar: str(id.avatar),
          agent_wallet: str(id.agent_wallet),
          owner: str(id.owner),
          chain_id: str(id.chain_id),
          chain_name: str(id.chain_name),
          chain_logo: str(id.chain_logo),
          identity_registry: str(id.identity_registry),
          registered_at: num(id.registered_at),
          verification_level: str(id.verification_level),
          skills: Array.isArray(id.skills) ? id.skills.map(str) : [],
          no_activity: Boolean(id.no_activity),
        }
      : null,
    commerce: co
      ? {
          score: numOrNull(co.score),
          confidence: num(co.confidence),
          total_jobs: num(co.total_jobs),
          total_volume_usd: num(co.total_volume_usd),
          roles: Array.isArray(co.roles) ? co.roles : [],
        }
      : null,
    feedback: fb
      ? {
          credit_score: numOrNull(fb.credit_score),
          confidence: num(fb.confidence),
          total_feedbacks: num(fb.total_feedbacks),
          revoked_count: num(fb.revoked_count),
          last_updated: num(fb.last_updated),
        }
      : null,
  };
}
