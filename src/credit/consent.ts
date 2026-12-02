/**
 * The EIP-712 Consent the owner signs, exactly as CreditPool verifies it
 * (bas-credit-contracts/src/CreditPool.sol): domain "BAS Credit" / "1" with
 * the pool as verifyingContract and the configured chain id, primary type
 *   Consent(uint256 agentId,uint256 sponsorId,address owner,uint256 maxPremiumBps,uint256 nonce,uint256 deadline)
 * and, for treasury lines, sponsorId == the treasury's root id with no premium.
 * (The treasury's own domain, "BAS Credit Treasury" / "1", only covers the
 * invite the backend signs; owners never sign it.)
 */
import type { CreditDeployment } from "../config.js";

export const CONSENT_DOMAIN_NAME = "BAS Credit";
export const CONSENT_DOMAIN_VERSION = "1";

interface TypedField {
  name: string;
  type: string;
}

export const CONSENT_TYPES: Readonly<Record<string, readonly TypedField[]>> = {
  EIP712Domain: [
    { name: "name", type: "string" },
    { name: "version", type: "string" },
    { name: "chainId", type: "uint256" },
    { name: "verifyingContract", type: "address" },
  ],
  Consent: [
    { name: "agentId", type: "uint256" },
    { name: "sponsorId", type: "uint256" },
    { name: "owner", type: "address" },
    { name: "maxPremiumBps", type: "uint256" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
};

export interface ConsentEnvelope {
  types: Record<string, readonly TypedField[]>;
  domain: { name: string; version: string; chainId: number | string; verifyingContract: string };
}

function sameFields(got: readonly TypedField[] | undefined, want: readonly TypedField[]): boolean {
  return (
    got !== undefined &&
    got.length === want.length &&
    got.every((f, i) => f.name === want[i].name && f.type === want[i].type)
  );
}

/** First way the domain or types differ from the pool's Consent, or undefined if identical. */
export function envelopeMismatch(e: ConsentEnvelope, dep: CreditDeployment): string | undefined {
  const { domain, types } = e;
  if (domain.name !== CONSENT_DOMAIN_NAME) return `domain.name ${domain.name}`;
  if (domain.version !== CONSENT_DOMAIN_VERSION) return `domain.version ${domain.version}`;
  if (String(domain.chainId) !== dep.chainId) return `domain.chainId ${domain.chainId}, want ${dep.chainId}`;
  if (domain.verifyingContract.toLowerCase() !== dep.pool) {
    return `domain.verifyingContract ${domain.verifyingContract}, want ${dep.pool}`;
  }
  const names = Object.keys(types).sort();
  const wanted = Object.keys(CONSENT_TYPES).sort();
  if (names.length !== wanted.length || names.some((n, i) => n !== wanted[i])) return `types ${names.join(",")}`;
  const differing = wanted.find((n) => !sameFields(types[n], CONSENT_TYPES[n]));
  return differing === undefined ? undefined : `types.${differing} fields differ`;
}

export interface ConsentIds {
  agentId: string;
  sponsorId: string;
  maxPremiumBps: string;
}

const canonical = (uint: string): string => BigInt(uint).toString();

/** First way the message is not a no-premium treasury consent for this agent, or undefined. */
export function messageMismatch(m: ConsentIds, agentId: string, dep: CreditDeployment): string | undefined {
  if (canonical(m.agentId) !== agentId) return `agentId ${m.agentId}, want ${agentId}`;
  if (canonical(m.sponsorId) !== dep.rootId) return `sponsorId ${m.sponsorId}, want root ${dep.rootId}`;
  if (canonical(m.maxPremiumBps) !== "0") return `maxPremiumBps ${m.maxPremiumBps}`;
  return undefined;
}
