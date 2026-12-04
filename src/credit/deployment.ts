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
  "BAS Credit 工具未配置：本服务没有配置 BAS Credit 的链 ID 与合约地址，为安全起见 7 个信用工具都不可用" +
  "（不会请求后端，也不会返回任何交易或同意书）。请联系本服务的运营方配置 AGENT_SCAN_CREDIT_* 环境变量。";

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
  "后端返回的交易或同意书不是发往本服务配置的 BAS Credit 合约（或链 ID 不符），为安全起见没有返回。" +
  "请稍后重试；如果持续出现请联系我们。";

/** `got` must be the configured contract (addresses compared case-insensitively). */
export function requireContract(field: string, got: string, want: string): void {
  if (got.toLowerCase() !== want.toLowerCase()) {
    throw new CreditUpstreamError(DEPLOYMENT_MISMATCH, `${field}: got ${got}, want ${want}`);
  }
}

/** `got` must be the configured chain id. */
export function requireChain(field: string, got: string, want: string): void {
  if (got !== want) {
    throw new CreditUpstreamError(DEPLOYMENT_MISMATCH, `${field}: chain ${got}, want ${want}`);
  }
}
