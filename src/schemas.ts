/** Shared zod fragments used across tool input schemas. Mirrors spec §0.2. */
import { z } from "zod";

export const ChainId = z
  .enum(["1", "56", "8453", "196"])
  .describe("Chain id: 1=ETH 56=BSC 8453=Base 196=XLayer");

export const CommerceRole = z.enum(["provider", "client", "evaluator"]);

export const JobStatus = z.enum([
  "open",
  "funded",
  "submitted",
  "completed",
  "rejected",
  "expired",
]);

/** 0x-prefixed 20-byte EVM address. A 32-byte value (e.g. a key) never matches. */
export const EvmAddress = z
  .string()
  .regex(/^0x[0-9a-fA-F]{40}$/, "expected a 0x-prefixed 20-byte address");

/**
 * ERC-8004 identity number (uint256). Accepts a decimal string, or a number
 * within the safe-integer range; always normalized to a decimal string.
 * 0 is not a valid agent.
 */
export const AgentId = z
  .union([
    z.string().trim().regex(/^[1-9]\d{0,77}$/, "expected a positive decimal integer"),
    z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  ])
  .transform((v) => String(v))
  .describe("ERC-8004 agent id on BSC (decimal string)");

/** Standard pagination fields (page 1-based; page_size capped at 100). */
export const pagination = {
  page: z.number().int().min(1).default(1),
  page_size: z.number().int().min(1).max(100).default(20),
};
