/**
 * Load `./.env` (the file `cp .env.example .env` creates) for `npm start` /
 * `npm run dev`, using Node's built-in `process.loadEnvFile` (no dotenv).
 *
 * - No file → nothing happens (Docker passes real env vars and ships no .env).
 * - Variables already set in the environment win, even when set to "": Node's
 *   loader only fills in names that are not set.
 * - `process.loadEnvFile` needs Node >= 20.12 (package.json asks for >= 22.12, but npm only warns): on an
 *   older Node a present .env is skipped with a warning instead of crashing.
 */
import { existsSync } from "node:fs";
import { resolve } from "node:path";

/** What loadDotEnv did, for the startup log. */
export type DotEnvResult =
  | { loaded: true; path: string }
  | { loaded: false; path: string; reason: "missing" | "unsupported" };

export const DEFAULT_DOTENV = ".env";

function isMissingFile(err: unknown): boolean {
  return typeof err === "object" && err !== null && (err as { code?: unknown }).code === "ENOENT";
}

export function loadDotEnv(file: string = DEFAULT_DOTENV): DotEnvResult {
  const path = resolve(file);
  // Typed as always present by @types/node 20.19, but absent before Node 20.12.
  const loadEnvFile = (process as { loadEnvFile?: (path: string) => void }).loadEnvFile;
  if (typeof loadEnvFile !== "function") {
    return { loaded: false, path, reason: existsSync(path) ? "unsupported" : "missing" };
  }
  try {
    loadEnvFile.call(process, path);
    return { loaded: true, path };
  } catch (err) {
    if (isMissingFile(err)) return { loaded: false, path, reason: "missing" };
    // Present but unreadable (permissions, a directory, ...): fail loudly rather than start half-configured.
    throw new Error(`could not read ${path}: ${err instanceof Error ? err.message : String(err)}`);
  }
}
