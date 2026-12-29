/** Reading what the backend sends: exact large integers, a size limit, and a timeout that covers the body. */
import { createServer, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it, expect, afterEach, vi } from "vitest";
import { BackendClient, MAX_RESPONSE_BYTES } from "../src/backend/client.js";
import { parseJsonExact } from "../src/backend/json.js";
import { testConfig } from "./credit/harness.js";

describe("parseJsonExact", () => {
  it("integers past 2^53 come back as exact decimal strings; everything else as JSON.parse gives it", () => {
    expect(
      parseJsonExact('{"id":6631232377632471548,"neg":-6631232377632471548,"max":18446744073709551615,"ids":[9007199254740993, 7]}'),
    ).toEqual({
      id: "6631232377632471548",
      neg: "-6631232377632471548",
      max: "18446744073709551615",
      ids: ["9007199254740993", 7],
    });
    expect(parseJsonExact('{"safe":9007199254740991,"f":0.003333333333333332,"e":12345678901234567890e2,"n":null}')).toEqual({
      safe: 9007199254740991,
      f: 0.003333333333333332,
      e: 12345678901234567890e2,
      n: null,
    });
  });

  it("never touches digits inside strings or keys, escaped quotes included", () => {
    const value = {
      "6631232377632471548": "6631232377632471548",
      a: 'say \\"6631232377632471548\\" , 6631232377632471548',
      b: '"',
      c: "\\",
      d: '\\":6631232377632471548,',
    };
    expect(parseJsonExact(JSON.stringify(value))).toEqual(value);
  });

  it("malformed JSON still throws", () => {
    for (const bad of ['{"a":6631232377632471548', "6631232377632471548 x", ""]) {
      expect(() => parseJsonExact(bad), bad).toThrow();
    }
  });
});

describe("BackendClient: response body", () => {
  let server: Server | undefined;
  afterEach(() => {
    vi.restoreAllMocks();
    server?.close();
    server?.closeAllConnections();
  });

  async function backend(answer: (res: ServerResponse) => void, timeoutMs = 2_000): Promise<BackendClient> {
    vi.spyOn(console, "error").mockImplementation(() => {});
    server = createServer((_req, res) => answer(res)).listen(0, "127.0.0.1");
    await new Promise((resolve) => server!.once("listening", resolve));
    const { port } = server.address() as AddressInfo;
    return new BackendClient({ ...testConfig(), apiBase: `http://127.0.0.1:${port}`, timeoutMs });
  }

  it("a backend that sends headers and then stalls is timed out", async () => {
    const client = await backend((res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.write('{"code":0,');
    }, 200);
    await expect(client.get("/agent/x")).rejects.toThrow(/upstream request timed out/);
  });

  it("a body over the limit is abandoned", async () => {
    const client = await backend((res) => {
      res.writeHead(200);
      res.write('{"code":0,"data":"');
      const chunk = "x".repeat(1024 * 1024);
      for (let i = 0; i <= MAX_RESPONSE_BYTES / chunk.length; i += 1) res.write(chunk);
      res.end('"}');
    });
    await expect(client.get("/agent/x")).rejects.toThrow(/upstream response too large/);
  });

  it("multi-byte text split across chunks is decoded whole", async () => {
    const bytes = Buffer.from(JSON.stringify({ code: 0, data: { name: "数据代理🙂" } }));
    const client = await backend((res) => {
      res.write(bytes.subarray(0, 28));
      setTimeout(() => res.end(bytes.subarray(28)), 20);
    });
    expect(await client.get("/agent/x")).toEqual({ name: "数据代理🙂" });
  });

  it.each(["<html>", "", "null", "[1]"])("not an envelope: %j → a generic error", async (body) => {
    const client = await backend((res) => res.end(body));
    await expect(client.get("/agent/x")).rejects.toThrow(/unexpected response/);
  });

  it("HTTP 5xx and a dead backend → generic errors", async () => {
    const failing = await backend((res) => {
      res.writeHead(502);
      res.end("bad gateway at 10.0.0.1");
    });
    await expect(failing.get("/agent/x")).rejects.toThrow(/upstream error$/);
    const dead = new BackendClient({ ...testConfig(), apiBase: "http://127.0.0.1:1" });
    await expect(dead.get("/agent/x")).rejects.toThrow(/upstream unavailable/);
  });
});
