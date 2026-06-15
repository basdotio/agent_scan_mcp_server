/**
 * Map backend AgentResponse → AgentSummary.
 *
 * ⚠️ Casing trap (spec §0.2.1): AgentResponse has NO json tag on `UID` and
 * `ChainID` (serialized PascalCase), while most other fields are camelCase.
 * SkillTagResponse also has no json tags (PascalCase `Name`).
 */
import type { AgentSummary } from "../types.js";
import { type Raw, str, num } from "./coerce.js";

function skillNames(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v
    .map((s) => (s && typeof s === "object" ? str((s as Raw).Name) : str(s)))
    .filter((s) => s !== "");
}

export function toAgentSummary(raw: Raw): AgentSummary {
  return {
    uid: num(raw.UID), // PascalCase (no json tag)
    agent_id: str(raw.agentId),
    name: str(raw.name),
    description: str(raw.description),
    wallet: str(raw.walletAddress),
    chain_id: str(raw.ChainID), // PascalCase (no json tag)
    chain_name: str(raw.chainName),
    chain_logo: str(raw.chainLogo),
    skills: skillNames(raw.skills),
    trust_models: Array.isArray(raw.trustModels) ? raw.trustModels.map(str) : [],
    status: str(raw.status),
    deployer: str(raw.deployer),
    icon_url: raw.iconUrl ? str(raw.iconUrl) : undefined,
  };
}

export function toAgentSummaries(raw: unknown): AgentSummary[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((r) => toAgentSummary((r ?? {}) as Raw));
}
