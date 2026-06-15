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

/** Standard pagination fields (page 1-based; page_size capped at 100). */
export const pagination = {
  page: z.number().int().min(1).default(1),
  page_size: z.number().int().min(1).max(100).default(20),
};
