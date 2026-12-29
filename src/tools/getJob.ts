import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { BackendClient } from "../backend/client.js";
import { Endpoints } from "../backend/endpoints.js";
import { ChainId, JobId } from "../schemas.js";
import { toCommerceJob } from "../mappers/job.js";
import { describeQuery, untrustedResult } from "../untrusted.js";

const inputShape = {
  chain_id: ChainId,
  commerce_contract: z.string().min(1),
  job_id: JobId,
};

export function registerGetJob(server: McpServer, client: BackendClient): void {
  server.registerTool(
    "get_job",
    {
      description: describeQuery(
        "Single commerce job detail with settlement timeline.",
      ),
      inputSchema: inputShape,
      annotations: { title: "Get job detail", readOnlyHint: true },
    },
    async (args) => {
      const data = (await client.get(Endpoints.commerceJobDetail, {
        chain_id: args.chain_id,
        commerce_contract: args.commerce_contract,
        job_id: args.job_id,
      })) as Record<string, unknown>;

      return untrustedResult({
        job: data.job ? toCommerceJob(data.job as Record<string, unknown>) : null,
        evidence: data.evidence ?? null,
      });
    },
  );
}
