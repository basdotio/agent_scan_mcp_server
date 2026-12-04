/**
 * AGENT_SCAN_API_BASE accepts the backend root or the public gateway's API root
 * (`.../agent/api`, which serves the backend's `/agent/<rest>` at `/agent/api/<rest>`).
 * The mapping lives in BackendClient (src/backend/url.ts), so it covers every tool.
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import { BackendClient } from "../src/backend/client.js";
import { Endpoints } from "../src/backend/endpoints.js";
import { backendUrl, isGatewayBase, normaliseApiBase } from "../src/backend/url.js";
import { testConfig } from "./credit/harness.js";

const GATEWAY = "https://www.agent.bas.io/agent/api";
const BACKEND = "http://localhost:8080";
const url = (base: string, route: string) => backendUrl(base, route).toString();

describe("backendUrl: backend root base (self-hosted)", () => {
  it.each([BACKEND, `${BACKEND}/`, `${BACKEND}///`, `  ${BACKEND}/ `])("keeps /agent/<rest> under %j", (base) => {
    expect(url(base, Endpoints.creditCheck)).toBe("http://localhost:8080/agent/credit/check");
    expect(url(base, Endpoints.leaderboard)).toBe("http://localhost:8080/agent/leaderboard");
  });

  it("keeps a path prefix on the base", () => {
    expect(url("http://host:8779/erc8004/", Endpoints.agentList)).toBe("http://host:8779/erc8004/agent/identity/list");
  });
});

describe("backendUrl: public gateway base (path ends with /agent/api)", () => {
  it.each([GATEWAY, `${GATEWAY}/`, `${GATEWAY}//`, ` ${GATEWAY} `])("maps /agent/<rest> to <base>/<rest> under %j", (base) => {
    expect(url(base, Endpoints.creditCheck)).toBe("https://www.agent.bas.io/agent/api/credit/check");
    expect(url(base, Endpoints.leaderboard)).toBe("https://www.agent.bas.io/agent/api/leaderboard");
    expect(url(base, Endpoints.creditTxBorrow)).toBe("https://www.agent.bas.io/agent/api/credit/tx/borrow");
  });

  it("works for the test gateway and for a gateway mounted under a prefix", () => {
    expect(url("https://test.d3a8circuwtkjf.amplifyapp.com/agent/api", Endpoints.creditCheck)).toBe(
      "https://test.d3a8circuwtkjf.amplifyapp.com/agent/api/credit/check",
    );
    expect(url("https://host/v1/agent/api/", Endpoints.leaderboard)).toBe("https://host/v1/agent/api/leaderboard");
  });

  it("never produces the doubled /agent/api/agent/... that 404s", () => {
    for (const route of Object.values(Endpoints)) {
      expect(route, "every endpoint is a backend /agent/ route").toMatch(/^\/agent\//);
      const mapped = url(GATEWAY, route);
      expect(mapped).toBe(`${GATEWAY}${route.slice("/agent".length)}`);
      expect(mapped).not.toContain("/agent/api/agent/");
    }
  });

  it("appends a route outside /agent/ as-is", () => {
    expect(url(GATEWAY, "/healthz")).toBe(`${GATEWAY}/healthz`);
  });
});

describe("backendUrl: agent/api elsewhere in the base is not the gateway form", () => {
  it.each([
    ["more path after it", "https://host/agent/api/v2", "https://host/agent/api/v2/agent/credit/check"],
    ["a longer last segment", "https://host/agent/apis", "https://host/agent/apis/agent/credit/check"],
    ["a suffixed segment", "https://host/agent/api-proxy/", "https://host/agent/api-proxy/agent/credit/check"],
    ["a prefixed segment", "https://host/my-agent/api", "https://host/my-agent/api/agent/credit/check"],
    ["in the host name", "https://agent.api.example.com", "https://agent.api.example.com/agent/credit/check"],
    ["different case", "https://host/Agent/API", "https://host/Agent/API/agent/credit/check"],
  ])("%s: %s", (_name, base, expected) => {
    expect(isGatewayBase(base)).toBe(false);
    expect(url(base, Endpoints.creditCheck)).toBe(expected);
  });

  it("isGatewayBase only for a path ending in /agent/api", () => {
    expect(isGatewayBase(GATEWAY)).toBe(true);
    expect(isGatewayBase(`${GATEWAY}/`)).toBe(true);
    expect(isGatewayBase(BACKEND)).toBe(false);
  });

  it("normaliseApiBase trims whitespace and trailing slashes only", () => {
    expect(normaliseApiBase(` ${GATEWAY}/// `)).toBe(GATEWAY);
    expect(normaliseApiBase("http://h/a/b")).toBe("http://h/a/b");
  });
});

describe("BackendClient requests under both base styles (query strings and bodies unchanged)", () => {
  afterEach(() => vi.unstubAllGlobals());

  function record() {
    const calls: Array<{ url: string; method: string; body: unknown }> = [];
    vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
      calls.push({ url: String(input), method: init?.method ?? "GET", body: init?.body });
      return new Response(JSON.stringify({ code: 0, data: { ok: true } }), { status: 200 });
    });
    return calls;
  }

  it.each([
    [GATEWAY, "https://www.agent.bas.io/agent/api/credit/check?agent_id=3076&status=active"],
    [`${GATEWAY}/`, "https://www.agent.bas.io/agent/api/credit/check?agent_id=3076&status=active"],
    [BACKEND, "http://localhost:8080/agent/credit/check?agent_id=3076&status=active"],
    [`${BACKEND}/`, "http://localhost:8080/agent/credit/check?agent_id=3076&status=active"],
  ])("GET with a query under %j", async (apiBase, expected) => {
    const calls = record();
    const client = new BackendClient({ ...testConfig(), apiBase });
    await client.getOutcome(Endpoints.creditCheck, { agent_id: 3076, status: "active", page: undefined });
    expect(calls).toEqual([{ url: expected, method: "GET", body: undefined }]);
  });

  it.each([
    [GATEWAY, "https://www.agent.bas.io/agent/api/identity/list"],
    [BACKEND, "http://localhost:8080/agent/identity/list"],
  ])("POST with a JSON body under %j", async (apiBase, expected) => {
    const calls = record();
    const client = new BackendClient({ ...testConfig(), apiBase });
    const body = { page: 1, page_size: 10, name: "a/agent/api?b" };
    await client.post(Endpoints.agentList, body);
    expect(calls).toEqual([{ url: expected, method: "POST", body: JSON.stringify(body) }]);
  });
});
