import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { BackendClient } from "../backend/client.js";
import { Endpoints } from "../backend/endpoints.js";
import { ChainId, CommerceRole, JobStatus, pagination } from "../schemas.js";
import { toCommerceJobs } from "../mappers/job.js";
import { describeQuery, untrustedResult } from "../untrusted.js";

const inputShape = {
  chain_id: ChainId.optional(),
  commerce_contract: z.string().optional(),
  status: JobStatus.optional(),
  role: CommerceRole.optional(),
  uid: z
    .number()
    .int()
    .positive()
    .optional()
    .describe("If set, the backend resolves it to the agent's wallet and returns that agent's jobs"),
  agent_address: z.string().optional(),
  counterparty: z.string().optional(),
  payment_token: z.string().optional(),
  token_symbol: z.string().optional(),
  min_budget_usd: z.number().optional(),
  max_budget_usd: z.number().optional(),
  start_time: z.number().int().optional(),
  end_time: z.number().int().optional(),
  sort_by: z.enum(["updated_at", "budget", "budget_usd", "paid_amount_usd"]).optional(),
  sort_order: z.enum(["asc", "desc"]).optional(),
  ...pagination,
};

export function registerListJobs(server: McpServer, client: BackendClient): void {
  server.registerTool(
    "list_jobs",
    {
      description: describeQuery(
        "Browse and filter on-chain commerce jobs (ERC-8183).",
      ),
      inputSchema: inputShape,
      annotations: { title: "List commerce jobs", readOnlyHint: true },
    },
    async (args) => {
      const data = (await client.get(Endpoints.commerceJobs, {
        chain_id: args.chain_id,
        commerce_contract: args.commerce_contract,
        status: args.status,
        role: args.role,
        uid: args.uid,
        agent_address: args.agent_address,
        counterparty: args.counterparty,
        payment_token: args.payment_token,
        token_symbol: args.token_symbol,
        min_budget_usd: args.min_budget_usd,
        max_budget_usd: args.max_budget_usd,
        start_time: args.start_time,
        end_time: args.end_time,
        sort_by: args.sort_by,
        sort_order: args.sort_order,
        page: args.page,
        page_size: args.page_size,
      })) as Record<string, unknown>;

      return untrustedResult({
        jobs: toCommerceJobs(data.jobs),
        total: Number(data.total ?? 0),
      });
    },
  );
}
