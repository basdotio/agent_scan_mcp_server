import { describe, it, expect, afterEach, vi } from "vitest";
import {
  connect,
  ok,
  reject,
  payload,
  allText,
  lastBlock,
  isError,
  recordWithActive,
  noRecord,
  nowSec,
  DAY,
  ADDR,
  FORBIDDEN_WORDS,
} from "./harness.js";

const CHECK = "GET /agent/api/credit/check";

afterEach(() => vi.unstubAllGlobals());

describe("credit_record", () => {
  it("returns the mapped record and a due-date reminder at the end", async () => {
    const dueAt = nowSec() + 5 * DAY;
    const { client, calls } = await connect({
      [CHECK]: () => recordWithActive(dueAt, { op_group_host: "leak.example" }),
    });

    const res = await client.callTool({ name: "credit_record", arguments: { agent_id: "12345" } });

    expect(isError(res)).toBe(false);
    expect(calls).toHaveLength(1);
    expect(calls[0].query).toEqual({ agent_id: "12345" });

    const out = payload(res);
    expect(out.ok).toBe(true);
    expect(out.records).toHaveLength(1);
    const rec = out.records[0];
    expect(rec.agent_id).toBe("12345");
    expect(rec.line.basis).toBe("agent_id");
    expect(rec.line.basis_label).toContain("Agent ID");
    expect(rec.repayment.active_loans).toBe(1);
    // whitelist mapping: no score number, no internal grouping data
    expect(rec).not.toHaveProperty("score_onchain");
    expect(rec).not.toHaveProperty("op_group_host");
    expect(allText(res)).not.toMatch(/score|leak\.example/);

    const tail = lastBlock(res);
    expect(tail).toContain("有 1 笔在借（5 U），将于");
    expect(tail).toContain("到期");
  });

  it("explains an overdue borrowing with the grace deadline (per-borrowing detail)", async () => {
    const dueAt = nowSec() - 1 * DAY;
    const defaultableAt = dueAt + 3 * DAY;
    const { client } = await connect({
      [CHECK]: () =>
        recordWithActive(dueAt, {
          repayment: {
            active_loans: 1,
            principal_out_usd: "5",
            next_due_at: dueAt,
            past_due: true,
            open_loans: [
              { loan_id: "42", amount: "5000000000000000000", due_at: dueAt, defaultable_at: defaultableAt },
            ],
          },
        }),
    });

    const res = await client.callTool({ name: "credit_record", arguments: { agent_id: "12345" } });
    const tail = lastBlock(res);
    expect(tail).toContain("第 42 笔 5 U 已逾期，宽限期到");
    expect(tail).toContain("已逾期，宽限期到");
    expect(tail).toContain("之后任何人可将其标记为未按期归还，标记永久有效");
  });

  it("returns only identity fields when the agent has no record (no zero score)", async () => {
    const { client } = await connect({ [CHECK]: () => noRecord() });
    const res = await client.callTool({ name: "credit_record", arguments: { agent_id: 12345 } });
    const out = payload(res);
    expect(out.records[0]).toEqual({ agent_id: "12345", name: "example.ai", has_record: false });
    expect(out.records[0]).not.toHaveProperty("score_onchain");
    expect(res.content).toHaveLength(1); // no reminder block
  });

  it("describes a not-repaid-on-time record with the approved wording", async () => {
    const { client } = await connect({
      [CHECK]: () =>
        ok({
          agent_id: "777",
          name: "late.ai",
          has_record: true,
          defaulted: true,
          owner_defaulted: true,
          defaults: [{ loan_id: "9", amount_usd: "5", at: 1765000000, tx: "0xdead" }],
          repayment: { active_loans: 0 },
        }),
    });
    const res = await client.callTool({ name: "credit_record", arguments: { agent_id: "777" } });
    const text = allText(res);
    expect(text).toContain("未按期归还");
    for (const w of FORBIDDEN_WORDS) expect(text).not.toContain(w);
    expect(payload(res).records[0].defaults[0]).toEqual({
      loan_id: "9",
      amount_usd: "5",
      at: 1765000000,
      tx: "0xdead",
    });
  });

  it("looks up by owner address and returns every linked agent", async () => {
    const { client, calls } = await connect({
      [CHECK]: () => ok([noRecord("1").data, noRecord("2").data]),
    });
    const res = await client.callTool({ name: "credit_record", arguments: { address: ADDR.owner } });
    expect(calls[0].query).toEqual({ address: ADDR.owner });
    expect(payload(res).records.map((r: { agent_id: string }) => r.agent_id)).toEqual(["1", "2"]);
  });

  it("surfaces a business rejection (data.reason) as a friendly message", async () => {
    const { client } = await connect({ [CHECK]: () => reject("AGENT_NOT_FOUND") });
    const res = await client.callTool({ name: "credit_record", arguments: { agent_id: "999" } });
    expect(isError(res)).toBe(false);
    const out = payload(res);
    expect(out.ok).toBe(false);
    expect(out.reason).toBe("AGENT_NOT_FOUND");
    expect(out.message).toContain("找不到");
    expect(allText(res)).not.toContain("internal detail"); // backend msg never echoed
  });

  it("requires exactly one of agent_id / address / name", async () => {
    const { client, calls } = await connect({ [CHECK]: () => noRecord() });
    const none = await client.callTool({ name: "credit_record", arguments: {} });
    const two = await client.callTool({
      name: "credit_record",
      arguments: { agent_id: "1", name: "example.ai" },
    });
    expect(isError(none)).toBe(true);
    expect(isError(two)).toBe(true);
    expect(calls).toHaveLength(0);
  });
});
