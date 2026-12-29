/** Shared output types. Mirrors spec §0.3. */

/** Lightweight agent summary used in list/leaderboard responses. */
export interface AgentSummary {
  uid: number;
  agent_id: string;
  name: string;
  description: string;
  wallet: string;
  chain_id: string;
  chain_name: string;
  chain_logo: string;
  skills: string[];
  trust_models: string[];
  status: string;
  deployer: string;
  icon_url?: string;
}

/** Per-role commerce score (mirrors backend CommerceScoreResp / types.CommerceScore). */
export interface CommerceScore {
  role: string;
  total_jobs: number;
  completed_count: number;
  rejected_count: number;
  success_rate: number;
  weighted_score: number;
  total_volume_usd: number;
  unique_counterparties: number;
  confidence: number;
}

/** Job snapshot (mirrors types.CommerceJobDTO, trimmed). */
export interface CommerceJob {
  job_uid: number;
  chain_id: string;
  chain_name?: string;
  commerce_contract: string;
  /** uint64 as a decimal string: a JSON number would round it above 2^53. */
  job_id: string;
  status: string;
  updated_at: number;
  client: string;
  provider: string;
  evaluator: string;
  description?: string;
  payment_token: string;
  token_symbol: string;
  payment_decimals: number;
  budget: string;
  budget_usd: number;
  paid_amount: string;
  paid_amount_usd: number;
  expired_at?: number;
  submitted_at?: number;
  completed_at?: number;
  latest_tx_hash?: string;
}
