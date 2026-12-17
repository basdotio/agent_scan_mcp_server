/**
 * Runtime configuration, read once from environment at startup.
 * Fails fast if a required value is missing.
 */
import { isIP } from "node:net";
import { isChecksumValid } from "./credit/address.js";
import { normaliseApiBase } from "./backend/url.js";

export interface Config {
  /**
   * AGENT_SCAN_API_BASE without trailing slashes: a self-hosted backend root
   * (`http://localhost:8080`) or the public gateway (`.../agent/api`); see backend/url.ts.
   */
  apiBase: string;
  authToken: string | null;
  rateLimitPerMin: number;
  timeoutMs: number;
  port: number;
  /**
   * Listen address (HOST, default 127.0.0.1: only this machine). Set 0.0.0.0 / :: to accept
   * connections from other hosts, e.g. in a container (docker-compose.yml does).
   */
  host: string;
  /** Allowed Origin header values; empty = allow any (dev). Exact match. */
  allowedOrigins: string[];
  /** express `trust proxy` setting (number of hops); 0 = disabled. */
  trustProxyHops: number;
  /** Idle session TTL in ms; sessions untouched longer are reaped. */
  sessionTtlMs: number;
  /** BAS Credit tools. */
  credit: CreditSettings;
}

/**
 * The BAS Credit deployment every credit transaction and consent is pinned to.
 * Addresses are lower-case; ids are decimal strings.
 */
export interface CreditDeployment {
  /** BSC mainnet "56" or testnet "97" (credit spec §12.3). */
  chainId: "56" | "97";
  /** CreditPool proxy: borrow / repay target, approve spender for repay, consent verifyingContract. */
  pool: string;
  /** TreasurySponsor proxy: firstLine target. */
  treasury: string;
  /** InviteBond: deposit target, approve spender for the bond. */
  bond: string;
  /** USDC token: the contract every approve is sent to. */
  asset: string;
  /** The treasury's ERC-8004 root id: the consent's sponsorId. */
  rootId: string;
  /**
   * InviteBond.amount() in USDC smallest units (immutable; the first tier, 5 USDC):
   * every bond approve must be for exactly this.
   */
  bondAmount: string;
}

export interface CreditSettings {
  /** null = not configured: all seven credit tools refuse (fail closed). */
  deployment: CreditDeployment | null;
  /**
   * credit_record: at most this many agents per call get their active loans
   * list fetched (address / name lookups return up to 20 agents).
   */
  recordLoanLookups: number;
  /**
   * request_borrow / request_repay: the largest principal (in USDC smallest
   * units) of a loan we hand out borrow or repay transactions for.
   * Independent of the backend: a quote and a loans list that agree on an
   * absurd amount are still refused.
   */
  maxPrincipal: string;
  /**
   * request_borrow / request_repay: the largest fee (the borrow's maxFee, the
   * listed fee on repay), in basis points of the principal (500 = 5%).
   */
  maxFeeBps: number;
}

/** `check` returns at most 20 agents for an address / name lookup. */
const MAX_RECORD_LOAN_LOOKUPS = 20;
/** 25 USDC: the top tier, so no single loan can be larger. */
const DEFAULT_MAX_PRINCIPAL = "25000000000000000000";
/** 5%: the deployed pool charges 1% per 30 days (feeBps 100) with a 30-day maximum term, so 5x headroom. */
const DEFAULT_MAX_FEE_BPS = 500;
const BPS = 10_000;

/** A positive integer amount in USDC smallest units (a decimal string, never whole USDC or exponent form). */
function readUnits(name: string, fallback: string): string {
  const raw = (process.env[name] ?? "").trim();
  if (raw === "") return fallback;
  if (!/^[1-9]\d{0,77}$/.test(raw)) {
    throw new Error(
      `invalid ${name}: expected a positive integer in USDC smallest units (25 USDC = ${DEFAULT_MAX_PRINCIPAL}), got "${raw}"`,
    );
  }
  return raw;
}

function readInt(name: string, fallback: number, min = 1, max = Number.MAX_SAFE_INTEGER): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const n = Number.parseInt(raw, 10);
  if (Number.isNaN(n) || n < min || n > max) {
    const range = max === Number.MAX_SAFE_INTEGER ? `>= ${min}` : `in ${min}..${max}`;
    throw new Error(`invalid ${name}: expected integer ${range}, got "${raw}"`);
  }
  return n;
}

const HOSTNAME = /^(?=.{1,253}$)[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*$/;

/** HOST: an IP address or a host name to listen on, without scheme, port or path. */
function readHost(): string {
  const raw = (process.env.HOST ?? "").trim();
  if (raw === "") return "127.0.0.1";
  // All digits and dots must be a valid IPv4 address (999.1.1.1 is not a host name either).
  const ok = /^[\d.]+$/.test(raw) ? isIP(raw) === 4 : isIP(raw) !== 0 || HOSTNAME.test(raw);
  if (!ok) {
    throw new Error(
      `invalid HOST: expected an IP address or host name to listen on (127.0.0.1, 0.0.0.0, ::, localhost), got "${raw}"`,
    );
  }
  return raw;
}

function readList(name: string): string[] {
  const raw = (process.env[name] ?? "").trim();
  if (raw === "") return [];
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s !== "");
}

const CREDIT_ENV = {
  chainId: "AGENT_SCAN_CREDIT_CHAIN_ID",
  pool: "AGENT_SCAN_CREDIT_POOL",
  treasury: "AGENT_SCAN_CREDIT_TREASURY",
  bond: "AGENT_SCAN_CREDIT_BOND",
  asset: "AGENT_SCAN_CREDIT_ASSET",
  rootId: "AGENT_SCAN_CREDIT_ROOT_ID",
  bondAmount: "AGENT_SCAN_CREDIT_BOND_AMOUNT",
} as const;

type CreditKey = keyof typeof CREDIT_ENV;
const CREDIT_KEYS = Object.keys(CREDIT_ENV) as CreditKey[];
const CONTRACT_KEYS = ["pool", "treasury", "bond", "asset"] as const;
const CREDIT_CHAIN_IDS: readonly string[] = ["56", "97"];
/** USDC on BSC mainnet (18 decimals): the only asset chain 56 accepts, and never the asset on testnet 97. */
const BSC_USDC = "0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d";

/** Chain 56 must use BSC USDC; testnet 97 must not (a testnet deployment pointing at real USDC is a mistake). */
function checkAssetForChain(chainId: string, asset: string): void {
  const isUsdc = asset === BSC_USDC.toLowerCase();
  if (chainId === "56" && !isUsdc) {
    throw new Error(`invalid ${CREDIT_ENV.asset}: on chain 56 (BSC) the asset must be USDC ${BSC_USDC}, got "${asset}"`);
  }
  if (chainId === "97" && isUsdc) {
    throw new Error(
      `invalid ${CREDIT_ENV.asset}: chain 97 (BSC testnet) cannot use BSC mainnet USDC ${BSC_USDC}; set the testnet token`,
    );
  }
}

function creditAddress(key: CreditKey, raw: string): string {
  if (!/^0x[0-9a-fA-F]{40}$/.test(raw) || /^0x0{40}$/.test(raw)) {
    throw new Error(`invalid ${CREDIT_ENV[key]}: expected a non-zero 0x-prefixed 20-byte address, got "${raw}"`);
  }
  if (!isChecksumValid(raw)) {
    throw new Error(`invalid ${CREDIT_ENV[key]}: bad EIP-55 checksum in "${raw}" (or write it all in lower case)`);
  }
  return raw.toLowerCase();
}

/**
 * All seven AGENT_SCAN_CREDIT_* deployment settings set → the pinned
 * deployment; none set → null (credit tools refuse); some set → startup
 * error, so a half-configured deployment never silently runs.
 */
function loadCreditDeployment(): CreditDeployment | null {
  const raw = Object.fromEntries(
    CREDIT_KEYS.map((k) => [k, (process.env[CREDIT_ENV[k]] ?? "").trim()]),
  ) as Record<CreditKey, string>;
  const missing = CREDIT_KEYS.filter((k) => raw[k] === "");
  if (missing.length === CREDIT_KEYS.length) return null;
  if (missing.length > 0) {
    throw new Error(
      `BAS Credit config incomplete: set all of ${CREDIT_KEYS.map((k) => CREDIT_ENV[k]).join(", ")} or none; ` +
        `missing ${missing.map((k) => CREDIT_ENV[k]).join(", ")}`,
    );
  }

  if (!CREDIT_CHAIN_IDS.includes(raw.chainId)) {
    throw new Error(`invalid ${CREDIT_ENV.chainId}: expected 56 (BSC) or 97 (BSC testnet), got "${raw.chainId}"`);
  }
  if (!/^[1-9]\d{0,77}$/.test(raw.rootId)) {
    throw new Error(`invalid ${CREDIT_ENV.rootId}: expected a positive decimal integer, got "${raw.rootId}"`);
  }
  if (!/^[1-9]\d{0,77}$/.test(raw.bondAmount)) {
    throw new Error(
      `invalid ${CREDIT_ENV.bondAmount}: expected a positive integer in USDC smallest units ` +
        `(5 USDC = 5000000000000000000), got "${raw.bondAmount}"`,
    );
  }
  const [pool, treasury, bond, asset] = CONTRACT_KEYS.map((k) => creditAddress(k, raw[k]));
  if (new Set([pool, treasury, bond, asset]).size !== CONTRACT_KEYS.length) {
    throw new Error(`invalid BAS Credit config: ${CONTRACT_KEYS.map((k) => CREDIT_ENV[k]).join(", ")} must all differ`);
  }
  checkAssetForChain(raw.chainId, asset);
  return {
    chainId: raw.chainId as CreditDeployment["chainId"],
    pool,
    treasury,
    bond,
    asset,
    rootId: raw.rootId,
    bondAmount: raw.bondAmount,
  };
}

const API_BASE_EXAMPLES =
  "the public gateway https://www.agent.bas.io/agent/api, or a self-hosted backend root such as http://localhost:8080";

/** AGENT_SCAN_API_BASE: required, an http(s) URL without query or fragment, trailing slashes trimmed. */
function readApiBase(): string {
  const apiBase = normaliseApiBase(process.env.AGENT_SCAN_API_BASE ?? "");
  if (apiBase === "") {
    throw new Error(
      `AGENT_SCAN_API_BASE is required (${API_BASE_EXAMPLES}); set it in the environment or in ./.env`,
    );
  }
  let url: URL;
  try {
    url = new URL(apiBase);
  } catch {
    throw new Error(`invalid AGENT_SCAN_API_BASE: expected an http(s) URL (${API_BASE_EXAMPLES}), got "${apiBase}"`);
  }
  // Routes are appended to the base as text, so a query or fragment (even an empty "?") would swallow them.
  if ((url.protocol !== "http:" && url.protocol !== "https:") || /[?#]/.test(apiBase)) {
    throw new Error(
      `invalid AGENT_SCAN_API_BASE: expected an http(s) URL without query or fragment (${API_BASE_EXAMPLES}), got "${apiBase}"`,
    );
  }
  return apiBase;
}

export function loadConfig(): Config {
  const apiBase = readApiBase();
  const authTokenRaw = (process.env.AGENT_SCAN_AUTH_TOKEN ?? "").trim();

  return {
    apiBase,
    authToken: authTokenRaw === "" ? null : authTokenRaw,
    rateLimitPerMin: readInt("AGENT_SCAN_RATE_LIMIT", 60),
    timeoutMs: readInt("AGENT_SCAN_TIMEOUT", 10_000),
    port: readInt("PORT", 8787),
    host: readHost(),
    allowedOrigins: readList("AGENT_SCAN_ALLOWED_ORIGINS"),
    trustProxyHops: readInt("AGENT_SCAN_TRUST_PROXY", 0, 0),
    sessionTtlMs: readInt("AGENT_SCAN_SESSION_TTL_MS", 30 * 60_000),
    credit: {
      deployment: loadCreditDeployment(),
      recordLoanLookups: readInt("AGENT_SCAN_CREDIT_RECORD_LOAN_LOOKUPS", 5, 0, MAX_RECORD_LOAN_LOOKUPS),
      maxPrincipal: readUnits("AGENT_SCAN_CREDIT_MAX_PRINCIPAL", DEFAULT_MAX_PRINCIPAL),
      maxFeeBps: readInt("AGENT_SCAN_CREDIT_MAX_FEE_BPS", DEFAULT_MAX_FEE_BPS, 0, BPS),
    },
  };
}
