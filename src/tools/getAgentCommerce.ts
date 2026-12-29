import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { BackendClient } from "../backend/client.js";
import { Endpoints } from "../backend/endpoints.js";
import { ChainId } from "../schemas.js";
import { describeQuery, untrustedResult } from "../untrusted.js";

const inputShape = {
  uid: z.number().int().positive(),
  chain_id: ChainId.optional(),
  commerce_contract: z.string().optional(),
  include_stats: z
    .boolean()
    .default(false)
    .describe("Include action breakdown, time-series, and budget distribution"),
};

export function registerGetAgentCommerce(server: McpServer, client: BackendClient): void {
  server.registerTool(
    "get_agent_commerce",
    {
      description: describeQuery(
        "Agent commerce activity: per-role scores, jobs, and volume.",
      ),
      inputSchema: inputShape,
      annotations: { title: "Get agent commerce", readOnlyHint: true },
    },
    async (args) => {
      const scoresEnv = (await client.get(Endpoints.commerceScores, {
        uid: args.uid,
        chain_id: args.chain_id,
        commerce_contract: args.commerce_contract,
      })) as Record<string, unknown>;

      const out: Record<string, unknown> = { scores: scoresEnv.scores ?? [] };

      if (args.include_stats) {
        const statsEnv = (await client.get(Endpoints.commerceStats, {
          uid: args.uid,
        })) as Record<string, unknown>;
        out.stats = statsEnv.stats ?? statsEnv;
      }

      return untrustedResult(out);
    },
  );
}
