/**
 * Request timeouts: every backend call waits AGENT_SCAN_TIMEOUT, except eligibility and line
 * (credit_eligibility, request_line), which may wait on an on-the-spot Agent Doctor re-test
 * (about 45 s) and so wait at least ASSESSMENT_TIMEOUT_MS.
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { ASSESSMENT_TIMEOUT_MS, BackendClient, timeoutFor } from "../src/backend/client.js";
import { Endpoints } from "../src/backend/endpoints.js";
import { testConfig } from "./credit/harness.js";

const DEFAULT_TIMEOUT_MS = 10_000;

describe("timeoutFor", () => {
  it("eligibility and line wait at least 60 s; every other route keeps the configured timeout", () => {
    expect(ASSESSMENT_TIMEOUT_MS).toBe(60_000);
    expect(timeoutFor(Endpoints.creditEligibility, DEFAULT_TIMEOUT_MS)).toBe(60_000);
    expect(timeoutFor(Endpoints.creditLine, DEFAULT_TIMEOUT_MS)).toBe(60_000);
    const others = Object.values(Endpoints).filter((p) => p !== Endpoints.creditEligibility && p !== Endpoints.creditLine);
    expect(others.length).toBeGreaterThan(0);
    for (const path of others) expect(timeoutFor(path, DEFAULT_TIMEOUT_MS), path).toBe(DEFAULT_TIMEOUT_MS);
  });

  it("a configured timeout above 60 s applies to eligibility and line as well", () => {
    expect(timeoutFor(Endpoints.creditEligibility, 90_000)).toBe(90_000);
    expect(timeoutFor(Endpoints.creditLine, 90_000)).toBe(90_000);
    expect(timeoutFor(Endpoints.creditCheck, 90_000)).toBe(90_000);
  });
});

describe("BackendClient: the timeout each request actually gets", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  /** A backend that never answers: the request ends only when its timeout aborts it. */
  function hangingBackend(): void {
    vi.stubGlobal(
      "fetch",
      (_url: unknown, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
        }),
    );
  }

  /** Track a request without awaiting it, so fake time can be advanced around it. */
  function track(request: Promise<unknown>) {
    const state: { settled: boolean; error?: unknown } = { settled: false };
    request.then(
      () => (state.settled = true),
      (error) => Object.assign(state, { settled: true, error }),
    );
    return state;
  }

  const client = () => new BackendClient({ ...testConfig(), timeoutMs: DEFAULT_TIMEOUT_MS });

  it("eligibility outlasts the configured 10 s and times out at 60 s", async () => {
    vi.useFakeTimers();
    hangingBackend();
    const req = track(client().getOutcome(Endpoints.creditEligibility, { agent_id: "7" }));
    await vi.advanceTimersByTimeAsync(DEFAULT_TIMEOUT_MS + 1);
    expect(req.settled).toBe(false);
    await vi.advanceTimersByTimeAsync(ASSESSMENT_TIMEOUT_MS - DEFAULT_TIMEOUT_MS);
    expect(req.settled).toBe(true);
    expect(String(req.error)).toMatch(/upstream request timed out/);
  });

  it("line outlasts the configured 10 s and times out at 60 s", async () => {
    vi.useFakeTimers();
    hangingBackend();
    const req = track(client().postOutcome(Endpoints.creditLine, { agent_id: "7" }));
    await vi.advanceTimersByTimeAsync(ASSESSMENT_TIMEOUT_MS - 1);
    expect(req.settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(String(req.error)).toMatch(/upstream request timed out/);
  });

  it("every other route still times out at the configured 10 s", async () => {
    vi.useFakeTimers();
    hangingBackend();
    const c = client();
    const loans = track(c.get(Endpoints.creditLoans, { agent_id: "7" }));
    const borrow = track(c.getOutcome(Endpoints.creditTxBorrow, { agent_id: "7" }));
    const search = track(c.post(Endpoints.agentList, {}));
    await vi.advanceTimersByTimeAsync(DEFAULT_TIMEOUT_MS - 1);
    expect([loans.settled, borrow.settled, search.settled]).toEqual([false, false, false]);
    await vi.advanceTimersByTimeAsync(1);
    for (const req of [loans, borrow, search]) expect(String(req.error)).toMatch(/upstream request timed out/);
  });
});
