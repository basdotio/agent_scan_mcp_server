/**
 * Pinning to the configured BAS Credit deployment (AGENT_SCAN_CREDIT_*, see
 * config.ts). Cross-checks between the backend's own fields only prove the
 * answer is self-consistent; these prove it targets *our* chain and contracts.
 * Without a deployment every credit tool refuses before any network call.
 */
import type { CreditDeployment } from "../config.js";
import { CreditUpstreamError } from "./errors.js";

export type { CreditDeployment } from "../config.js";

export const CREDIT_NOT_CONFIGURED =
  "BAS Credit tools are not configured: this service has no BAS Credit contract addresses, so for " +
  "safety all 7 credit tools are unavailable (no backend request is made, and no transaction or consent is " +
  "returned). Ask the operator of this service to set the AGENT_SCAN_CREDIT_* environment variables.";

/** Thrown when the credit tools are called without a configured deployment. */
export class CreditNotConfiguredError extends Error {
  constructor() {
    super(CREDIT_NOT_CONFIGURED);
    this.name = "CreditNotConfiguredError";
  }
}

export function requireDeployment(deployment: CreditDeployment | null): CreditDeployment {
  if (deployment === null) throw new CreditNotConfiguredError();
  return deployment;
}

export const DEPLOYMENT_MISMATCH =
  "The backend returned a transaction or consent that does not target the BAS Credit contracts this service is " +
  "configured for (or the chain ID differs), so for safety nothing was returned. Try again later; if it keeps " +
  "happening, contact us.";

/** `got` must be the configured contract (addresses compared case-insensitively). */
export function requireContract(field: string, got: string, want: string): void {
  if (got.toLowerCase() !== want.toLowerCase()) {
    throw new CreditUpstreamError(DEPLOYMENT_MISMATCH, `${field}: got ${got}, want ${want}`);
  }
}

/** `got` must be the deployment's chain id (BSC mainnet, 56). */
export function requireChain(field: string, got: string, want: string): void {
  if (got !== want) {
    throw new CreditUpstreamError(DEPLOYMENT_MISMATCH, `${field}: chain ${got}, want ${want}`);
  }
}
