import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { BackendClient } from "../backend/client.js";
import { Endpoints } from "../backend/endpoints.js";
import { toAgentProfile } from "../mappers/credits.js";
import { describeQuery, untrustedResult } from "../untrusted.js";

const inputShape = {
  uid: z
    .number()
    .int()
    .positive()
    .describe("Agent uid. To look up by wallet/name, call search_agents first."),
};

export function registerGetAgent(server: McpServer, client: BackendClient): void {
  server.registerTool(
    "get_agent",
    {
      description: describeQuery(
        "Unified agent profile: identity + commerce + feedback credit.",
      ),
      inputSchema: inputShape,
      annotations: { title: "Get agent profile", readOnlyHint: true },
    },
    async (args) => {
      const data = (await client.get(Endpoints.agentCredits, {
        uid: args.uid,
      })) as Record<string, unknown>;
      return untrustedResult({ ...toAgentProfile(data) });
    },
  );
}
