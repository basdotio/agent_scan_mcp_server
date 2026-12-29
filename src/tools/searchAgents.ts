import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { BackendClient } from "../backend/client.js";
import { Endpoints } from "../backend/endpoints.js";
import { ChainId, pagination } from "../schemas.js";
import { toAgentSummaries } from "../mappers/agent.js";
import { describeQuery, untrustedResult } from "../untrusted.js";

const inputShape = {
  name: z.string().optional().describe("Fuzzy name match"),
  semantic: z
    .string()
    .optional()
    .describe("Natural-language description; if set, semantic search is used instead of name filtering"),
  skills: z.array(z.string()).optional(),
  chains: z.array(ChainId).optional(),
  trust_models: z.array(z.string()).optional(),
  active: z.boolean().optional(),
  have_feedback: z.boolean().optional(),
  x402_support: z.boolean().optional(),
  threshold: z.number().min(0).max(1).optional().describe("Semantic similarity threshold, default 0.5"),
  limit: z.number().int().min(1).max(100).optional().describe("Semantic result cap, default 20"),
  ...pagination,
};

export function registerSearchAgents(server: McpServer, client: BackendClient): void {
  server.registerTool(
    "search_agents",
    {
      description: describeQuery(
        "Search and discover agents by name, skill, or semantic description.",
      ),
      inputSchema: inputShape,
      annotations: { title: "Search agents", readOnlyHint: true },
    },
    async (args) => {
      if (args.semantic && args.semantic.trim() !== "") {
        const data = (await client.post(Endpoints.agentSearchSemantic, {
          desc: args.semantic,
          limit: args.limit ?? 20,
          threshold: args.threshold ?? 0.5,
          trust_models: args.trust_models,
          chains: args.chains,
          skills: args.skills,
          x402_support: args.x402_support,
          active: args.active,
          have_feedback: args.have_feedback,
        })) as Record<string, unknown>;
        const agents = toAgentSummaries(data.agent_list);
        return untrustedResult({ agents, total: agents.length, page: 1, mode: "semantic" });
      }

      const data = (await client.post(Endpoints.agentList, {
        name: args.name,
        trust_model: args.trust_models, // backend field is singular here
        chains: args.chains,
        skills: args.skills,
        x402_support: args.x402_support,
        active: args.active,
        have_feedback: args.have_feedback,
        page: args.page,
        page_size: args.page_size,
      })) as Record<string, unknown>;
      return untrustedResult({
        agents: toAgentSummaries(data.agent_list),
        total: Number(data.total ?? 0),
        page: Number(data.current_page ?? args.page),
        mode: "filter",
      });
    },
  );
}
