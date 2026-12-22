/**
 * Validate the unsigned transactions the backend hands out. Backend shape
 * (creditLineTx.go `Transaction`): `{chain_id, to, data, value, gas,
 * description}` with `chain_id` a decimal string, `value` always "0" and `gas`
 * a suggested limit (number). We only ever pass these through for the owner to
 * review and send — never sign or broadcast them — but refuse anything
 * malformed, on another chain than BSC mainnet (the deployment's chain), sent
 * to another contract than the configured one, or that would transfer BNB.
 *
 * `description` is backend free text and is dropped; the tools describe each
 * transaction themselves.
 */
import { z } from "zod";
import { requireChain, requireContract } from "./deployment.js";
import { CreditUpstreamError, UPSTREAM_TX_REFUSED, issuePaths } from "./errors.js";

export interface PendingTx {
  chain_id: string;
  to: string;
  data: string;
  value: "0";
  gas: number;
}

/** Largest suggested limit the backend uses is 1,000,000 (borrow). */
const MAX_GAS = 10_000_000;

/**
 * Gas limits measured on a BSC mainnet fork with USDC (the contracts'
 * test/fork/ForkGasLimits.t.sol, 2026-12-16; credit_line_api.md gas table).
 * Below these the pool reverts after the owner paid gas: borrow with
 * `HookStarved` (uses 532,877, lowest working limit 869,070); a repay that
 * ends a frozen line or settles a marked agent's last loan notifies the
 * treasury hook (lowest working limit 720,448).
 */
export const MIN_BORROW_GAS = 900_000;
export const MIN_RELEASE_REPAY_GAS = 750_000;
/**
 * Estimates, not yet measured on a mainnet fork (credit_line_api.md gas table): setDelegate
 * 95,640 to set a first delegate; leave 411,236, since it notifies the sponsor's hook (a
 * 400,000 limit reverts with `HookStarved`).
 */
export const MIN_DELEGATE_GAS = 100_000;
export const MIN_LEAVE_GAS = 450_000;

export const GAS_TOO_LOW =
  "The gas limit the backend suggested is below the measured minimum for this transaction, so sending it would " +
  "fail (and the gas would still be spent). For safety no transaction was returned. Try again later; if it keeps " +
  "happening, contact us.";

/** Refuse a suggested gas limit under the measured minimum for this call. */
export function requireGasAtLeast(what: string, tx: PendingTx, min: number): void {
  if (tx.gas < min) {
    throw new CreditUpstreamError(GAS_TOO_LOW, `${what} gas ${tx.gas} < ${min}`);
  }
}
/** firstLine carries two signatures; 16 KiB of calldata is far above any real call. */
const MAX_DATA_HEX = 2 + 2 * 16_384;
const ZERO_ADDRESS = /^0x0{40}$/;

const RawTx = z.object({
  // Any decimal chain id parses; requireChain then refuses all but the deployment's (BSC mainnet).
  chain_id: z.string().regex(/^[1-9]\d{0,19}$/),
  to: z
    .string()
    .regex(/^0x[0-9a-fA-F]{40}$/)
    .refine((s) => !ZERO_ADDRESS.test(s), "zero address"),
  data: z.string().max(MAX_DATA_HEX).regex(/^0x(?:[0-9a-fA-F]{2})+$/),
  // Every credit call is non-payable; anything but "0" is a backend fault.
  value: z.literal("0"),
  gas: z.number().int().positive().max(MAX_GAS),
});

/** Which call a transaction is (for logs) and the configured contract it must be sent to. */
export interface TxTarget {
  what: string;
  to: string;
}

export function toPendingTx(raw: unknown, chainId: string, target: TxTarget): PendingTx {
  const parsed = RawTx.safeParse(raw);
  if (!parsed.success) {
    throw new CreditUpstreamError(UPSTREAM_TX_REFUSED, `bad ${target.what} tx: ${issuePaths(parsed.error)}`);
  }
  const { chain_id, to, data, gas } = parsed.data;
  requireChain(`${target.what} tx`, chain_id, chainId);
  requireContract(`${target.what} tx to`, to, target.to);
  return { chain_id, to, data, value: "0", gas };
}

/**
 * An ordered list of pending txs, one per target (approve first, then the
 * call that spends the allowance), each on the configured chain and sent to
 * its configured contract.
 */
export function toPendingTxList(raw: unknown, chainId: string, targets: readonly TxTarget[]): PendingTx[] {
  if (!Array.isArray(raw) || raw.length !== targets.length) {
    throw new CreditUpstreamError(UPSTREAM_TX_REFUSED, `tx list missing or not ${targets.length} long`);
  }
  return raw.map((t, i) => toPendingTx(t, chainId, targets[i]));
}
