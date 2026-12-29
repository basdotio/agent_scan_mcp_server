/** The startup log must not call a server local when others can reach it. */
import { describe, it, expect } from "vitest";
import { exposureNotes } from "../src/http/exposure.js";

const base = { host: "127.0.0.1", authToken: null, allowedHosts: [], allowedOrigins: [] };
const warnings = (cfg: Partial<Parameters<typeof exposureNotes>[0]>) =>
  exposureNotes({ ...base, ...cfg }).filter((n) => n.level === "warn").map((n) => n.text).join();

describe("exposureNotes", () => {
  it("local and without a token: other programs here can call", () => {
    expect(warnings({ allowedHosts: ["mcp.localhost"] })).toMatch(/any program on this machine/);
  });

  it.each([{ host: "0.0.0.0" }, { allowedHosts: ["localhost", "mcp.example.com"] }])("open to others %j", (cfg) => {
    expect(warnings(cfg)).toMatch(/ALLOW_UNAUTHENTICATED is set — anyone who can reach/);
  });

  it("with a token there is nothing to warn about", () => {
    expect(warnings({ host: "0.0.0.0", authToken: "t" })).toBe("");
  });

  it("says what is limited to this machine", () => {
    const texts = (cfg: object) => exposureNotes({ ...base, authToken: "t", ...cfg }).map((n) => n.text).join();
    expect(texts({})).toMatch(/listening on this machine only.*browser pages may call only/s);
    expect(texts({ host: "0.0.0.0", allowedOrigins: ["https://a.example"] })).toBe("");
  });
});
