/**
 * Validate the unsigned transactions the backend hands out. Backend shape
 * (creditLineTx.go `Transaction`): `{chain_id, to, data, value, gas,
 * description}` with `chain_id` a decimal string, `value` always "0" and `gas`
 * a suggested limit (number). We only ever pass these through for the owner to
 * review and send — never sign or broadcast them — but refuse anything
 * malformed, off-chain for BAS Credit, or that would transfer BNB.
 *
 * `description` is backend free text and is dropped; the tools describe each
 * transaction themselves.
 */
import { z } from "zod";
import { CreditUpstreamError, UPSTREAM_TX_REFUSED, issuePaths } from "./errors.js";

/** BAS Credit lives on BSC only: mainnet 56, testnet 97 (credit spec §12.3). */
export const CREDIT_CHAIN_IDS = ["56", "97"] as const;

export interface PendingTx {
  chain_id: string;
  to: string;
  data: string;
  value: "0";
  gas: number;
}

/** Largest suggested limit the backend uses is 1,000,000 (borrow). */
const MAX_GAS = 10_000_000;
/** firstLine carries two signatures; 16 KiB of calldata is far above any real call. */
const MAX_DATA_HEX = 2 + 2 * 16_384;
const ZERO_ADDRESS = /^0x0{40}$/;

const RawTx = z.object({
  chain_id: z.enum(CREDIT_CHAIN_IDS),
  to: z
    .string()
    .regex(/^0x[0-9a-fA-F]{40}$/)
    .refine((s) => !ZERO_ADDRESS.test(s), "zero address"),
  data: z.string().max(MAX_DATA_HEX).regex(/^0x(?:[0-9a-fA-F]{2})+$/),
  // Every credit call is non-payable; anything but "0" is a backend fault.
  value: z.literal("0"),
  gas: z.number().int().positive().max(MAX_GAS),
});

export function toPendingTx(raw: unknown): PendingTx {
  const parsed = RawTx.safeParse(raw);
  if (!parsed.success) {
    throw new CreditUpstreamError(UPSTREAM_TX_REFUSED, `bad tx: ${issuePaths(parsed.error)}`);
  }
  const { chain_id, to, data, gas } = parsed.data;
  return { chain_id, to, data, value: "0", gas };
}

/**
 * An ordered list of exactly `count` pending txs (approve first, then the
 * call that spends the allowance), all on the same chain.
 */
export function toPendingTxList(raw: unknown, count: number): PendingTx[] {
  if (!Array.isArray(raw) || raw.length !== count) {
    throw new CreditUpstreamError(UPSTREAM_TX_REFUSED, `tx list missing or not ${count} long`);
  }
  const txs = raw.map(toPendingTx);
  if (txs.some((t) => t.chain_id !== txs[0].chain_id)) {
    throw new CreditUpstreamError(UPSTREAM_TX_REFUSED, "tx list spans several chains");
  }
  return txs;
}
