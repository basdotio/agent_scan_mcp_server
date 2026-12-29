import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { BackendClient } from "../backend/client.js";
import { Endpoints } from "../backend/endpoints.js";
import { toLeaderboardEntries, toEcosystem } from "../mappers/leaderboard.js";
import { describeQuery, untrustedResult } from "../untrusted.js";

const inputShape = {
  board: z.enum(["reputation", "commerce"]).default("commerce"),
  include_ecosystem: z.boolean().default(true),
  page: z.number().int().min(1).default(1),
  page_size: z.number().int().min(1).max(500).default(50),
};

export function registerGetLeaderboard(server: McpServer, client: BackendClient): void {
  server.registerTool(
    "get_leaderboard",
    {
      description: describeQuery(
        "Top agents by reputation or commerce score, plus ecosystem stats.",
      ),
      inputSchema: inputShape,
      annotations: { title: "Get leaderboard", readOnlyHint: true },
    },
    async (args) => {
      const scores = (await client.get(Endpoints.leaderboardScores, {
        page: args.page,
        page_size: args.page_size,
      })) as Record<string, unknown>;

      const entries = toLeaderboardEntries(scores[args.board]);
      const rawTotal =
        args.board === "commerce" ? scores.commerce_total : scores.reputation_total;
      const total = rawTotal === undefined || rawTotal === null
        ? entries.length
        : Number(rawTotal);

      const out: Record<string, unknown> = {
        board: args.board,
        entries,
        total,
        page: Number(scores.page ?? args.page),
      };

      if (args.include_ecosystem) {
        const lb = (await client.get(Endpoints.leaderboard)) as Record<string, unknown>;
        out.ecosystem = toEcosystem(lb.leaderboard_info ?? lb);
      }

      return untrustedResult(out);
    },
  );
}
