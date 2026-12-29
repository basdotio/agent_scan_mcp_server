import { describe, it, expect } from "vitest";
import { toAgentSummary, toAgentSummaries } from "../src/mappers/agent.js";
import { toCommerceJob } from "../src/mappers/job.js";
import { toLeaderboardEntries, toEcosystem } from "../src/mappers/leaderboard.js";

describe("toAgentSummary — mixed-casing source (spec §0.2.1)", () => {
  // AgentResponse: UID/ChainID are PascalCase (no json tag); rest camelCase.
  const raw = {
    UID: 582,
    agentId: "12",
    name: "Alpha",
    description: "an agent",
    walletAddress: "0xabc",
    ChainID: "56",
    chainName: "BSC",
    chainLogo: "logo.png",
    skills: [{ ID: "s1", Name: "search", Description: "", Tags: [] }],
    trustModels: ["feedback"],
    status: "active",
    deployer: "BitAgent",
    iconUrl: "icon.png",
  };

  it("reads PascalCase UID/ChainID and camelCase rest", () => {
    const a = toAgentSummary(raw);
    expect(a.uid).toBe(582);
    expect(a.chain_id).toBe("56");
    expect(a.wallet).toBe("0xabc");
    expect(a.chain_name).toBe("BSC");
    expect(a.skills).toEqual(["search"]); // SkillTagResponse.Name (PascalCase)
    expect(a.trust_models).toEqual(["feedback"]);
    expect(a.agent_id).toBe("12");
    expect(a.icon_url).toBe("icon.png");
  });

  it("is defensive on missing/empty input", () => {
    const a = toAgentSummary({});
    expect(a.uid).toBe(0);
    expect(a.chain_id).toBe("");
    expect(a.skills).toEqual([]);
    expect(a.icon_url).toBeUndefined();
  });

  it("maps arrays", () => {
    expect(toAgentSummaries([raw, {}])).toHaveLength(2);
    expect(toAgentSummaries(null)).toEqual([]);
  });
});

describe("toCommerceJob — snake_case DTO source", () => {
  it("picks fields straight through; budget stays a string", () => {
    const j = toCommerceJob({
      job_uid: 1,
      chain_id: "56",
      commerce_contract: "0xdef",
      job_id: 42,
      status: "completed",
      updated_at: 1700000000,
      client: "0x1",
      provider: "0x2",
      evaluator: "",
      payment_token: "0xtok",
      token_symbol: "U",
      payment_decimals: 18,
      budget: "1000000000000000000",
      budget_usd: 1.0,
      paid_amount: "990000000000000000",
      paid_amount_usd: 0.99,
      completed_at: 1700000500,
    });
    expect(j.job_id).toBe("42"); // always a string: ids can exceed 2^53
    expect(j.budget).toBe("1000000000000000000"); // string, not number
    expect(j.budget_usd).toBe(1.0);
    expect(j.completed_at).toBe(1700000500);
    expect(j.expired_at).toBeUndefined();
  });
});

describe("leaderboard mappers", () => {
  it("toLeaderboardEntries reads snake_case entry + nested agent", () => {
    const entries = toLeaderboardEntries([
      {
        rank: 1,
        score: 87.5,
        agent: { UID: 7, name: "Top", ChainID: "8453" },
        confidence: 0.8,
        lifetime_jobs: 120,
        lifetime_volume_usd: 4200,
      },
    ]);
    expect(entries[0].rank).toBe(1);
    expect(entries[0].agent.uid).toBe(7);
    expect(entries[0].agent.chain_id).toBe("8453");
    expect(entries[0].lifetime_jobs).toBe(120);
  });

  it("toEcosystem reads PascalCase LeaderboardInfo keys", () => {
    const eco = toEcosystem({
      AgentAmount: 1000,
      NetworkAmount: 4,
      FeedbackAmount: 50,
      AgentAmountWithIn7Days: 12,
      JobCreatedAmount: 300,
      JobCompletedAmount: 250,
      ClientAmount: 80,
      PaymentVolumeUSD: 12345.67,
    });
    expect(eco.agent_amount).toBe(1000);
    expect(eco.network_amount).toBe(4);
    expect(eco.payment_volume_usd).toBeCloseTo(12345.67);
    expect(eco.agent_amount_within_7days).toBe(12);
  });
});
