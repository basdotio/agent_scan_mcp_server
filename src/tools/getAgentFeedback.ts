import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { BackendClient } from "../backend/client.js";
import { Endpoints } from "../backend/endpoints.js";
import { pagination } from "../schemas.js";
import { describeQuery, untrustedResult } from "../untrusted.js";

const inputShape = {
  uid: z.number().int().positive(),
  include_list: z
    .boolean()
    .default(true)
    .describe("Include the raw feedback list"),
  ...pagination,
};

export function registerGetAgentFeedback(server: McpServer, client: BackendClient): void {
  server.registerTool(
    "get_agent_feedback",
    {
      description: describeQuery(
        "Agent reputation: credit score, tag breakdown, and raw reviews.",
      ),
      inputSchema: inputShape,
      annotations: { title: "Get agent feedback", readOnlyHint: true },
    },
    async (args) => {
      const creditEnv = (await client.get(Endpoints.feedbackCredit, {
        uid: args.uid,
      })) as Record<string, unknown>;
      const credit = creditEnv.credit ?? creditEnv; // data nests under "credit"

      if (!args.include_list) {
        return untrustedResult({ credit });
      }

      const list = (await client.get(Endpoints.feedbacks, {
        uid: args.uid,
        page: args.page,
        page_size: args.page_size,
      })) as Record<string, unknown>;

      return untrustedResult({
        credit,
        feedbacks: list.feedbacks ?? [],
        total: Number(list.total ?? 0),
      });
    },
  );
}
