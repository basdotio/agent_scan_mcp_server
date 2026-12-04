/**
 * `npm start` / `npm run dev` load ./.env via loadDotEnv (src/index.ts calls it
 * before loadConfig): optional, and never overriding the real environment.
 */
import { describe, it, expect, afterEach, beforeEach } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadDotEnv } from "../src/env.js";

const PREFIX = "AGENT_SCAN_ENV_TEST_";
const name = (s: string) => `${PREFIX}${s}`;

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "agent-scan-env-"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  for (const key of Object.keys(process.env)) if (key.startsWith(PREFIX)) delete process.env[key];
});

function writeEnv(lines: string[]): string {
  const file = join(dir, ".env");
  writeFileSync(file, lines.join("\n") + "\n");
  return file;
}

describe("loadDotEnv", () => {
  it("no .env → nothing loaded, no error (Docker passes real env vars)", () => {
    const file = join(dir, ".env");
    expect(loadDotEnv(file)).toEqual({ loaded: false, path: file, reason: "missing" });
  });

  it("fills in unset variables, .env.example style (comments, empty values, quotes)", () => {
    const file = writeEnv([
      "# comment",
      `${name("BASE")}=https://www.agent.bas.io/agent/api`,
      `${name("EMPTY")}=`,
      `${name("QUOTED")}="a # b"`,
    ]);
    expect(loadDotEnv(file)).toEqual({ loaded: true, path: file });
    expect(process.env[name("BASE")]).toBe("https://www.agent.bas.io/agent/api");
    expect(process.env[name("EMPTY")]).toBe("");
    expect(process.env[name("QUOTED")]).toBe("a # b");
  });

  it("never overrides a variable already set in the environment, even to an empty string", () => {
    process.env[name("SET")] = "from-env";
    process.env[name("BLANK")] = "";
    const file = writeEnv([`${name("SET")}=from-file`, `${name("BLANK")}=from-file`, `${name("NEW")}=from-file`]);
    loadDotEnv(file);
    expect(process.env[name("SET")]).toBe("from-env");
    expect(process.env[name("BLANK")]).toBe("");
    expect(process.env[name("NEW")]).toBe("from-file");
  });

  it("defaults to ./.env in the working directory (npm runs scripts from the package root)", () => {
    writeEnv([`${name("CWD")}=yes`]);
    const cwd = process.cwd();
    process.chdir(dir);
    try {
      expect(loadDotEnv()).toMatchObject({ loaded: true });
      expect(process.env[name("CWD")]).toBe("yes");
    } finally {
      process.chdir(cwd);
    }
  });

  it("a .env that exists but cannot be read fails loudly", () => {
    const file = join(dir, ".env");
    mkdirSync(file);
    expect(() => loadDotEnv(file)).toThrow(/could not read/);
  });

  it("Node without process.loadEnvFile (< 20.12): skipped, reported as unsupported only if the file exists", () => {
    const proc = process as { loadEnvFile?: unknown };
    const original = proc.loadEnvFile;
    proc.loadEnvFile = undefined;
    try {
      const missing = join(dir, ".env");
      expect(loadDotEnv(missing)).toMatchObject({ loaded: false, reason: "missing" });
      const file = writeEnv([`${name("OLD")}=x`]);
      expect(loadDotEnv(file)).toEqual({ loaded: false, path: file, reason: "unsupported" });
      expect(process.env[name("OLD")]).toBeUndefined();
    } finally {
      proc.loadEnvFile = original;
    }
  });
});
