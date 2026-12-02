/**
 * Validate the unsigned transactions the backend hands out (credit spec §7.6:
 * `to`, `data`, `value = 0`, suggested gas). We only ever pass these through
 * for the owner to review and send — never sign or broadcast them — but we
 * refuse to pass on anything malformed or that would transfer BNB.
 */
import { z } from "zod";
import { CreditUpstreamError, UPSTREAM_TX_REFUSED, issuePaths } from "./errors.js";

export interface PendingTx {
  to: string;
  data: string;
  value: "0";
  gas: string;
  chain_id?: number;
}

const MAX_GAS = 100_000_000;
const MAX_TXS = 4;

const RawTx = z.object({
  to: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
  data: z.string().regex(/^0x(?:[0-9a-fA-F]{2})+$/),
  // Every credit call is non-payable; a non-zero value is a backend fault.
  value: z.union([z.literal("0"), z.literal("0x0"), z.literal(0)]).optional(),
  gas: z.union([
    z.string().regex(/^[1-9]\d{0,8}$/),
    z.number().int().positive().max(MAX_GAS),
  ]),
  chain_id: z.number().int().positive().optional(),
});

export function toPendingTx(raw: unknown): PendingTx {
  const parsed = RawTx.safeParse(raw);
  if (!parsed.success) {
    throw new CreditUpstreamError(UPSTREAM_TX_REFUSED, `bad tx: ${issuePaths(parsed.error)}`);
  }
  const { to, data, gas, chain_id } = parsed.data;
  const base: PendingTx = { to, data, value: "0", gas: String(gas) };
  return chain_id === undefined ? base : { ...base, chain_id };
}

/** A non-empty, ordered list of pending txs (e.g. approve then repay). */
export function toPendingTxList(raw: unknown): PendingTx[] {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_TXS) {
    throw new CreditUpstreamError(UPSTREAM_TX_REFUSED, "tx list missing, empty or too long");
  }
  return raw.map(toPendingTx);
}
