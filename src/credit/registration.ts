/**
 * Register an ERC-8004 agent on BSC: the registration file and the unsigned
 * `register(string agentURI)` transaction. Built here, not by the backend: the call takes
 * nothing but the text the owner agreed to. The file travels inside the transaction as a
 * data: URI, so the owner needs no web address for it. Nothing here signs or sends.
 *
 * The skill (agent_register.py) and credit.bas.io build the same bytes; all three test
 * against one vector made with `cast calldata` (test/credit/registerVector.json).
 */
import type { PendingTx } from "./pendingTx.js";
import { SEED_WORDS } from "./seedWords.js";

/** ERC-8004 identity registry on BSC mainnet. */
export const REGISTRY = "0x8004A169FB4a3325136EB29fA0ceB6D2e539a432";
export const REGISTRY_CHAIN_ID = "56";
const REGISTER = "0xf2c298be"; // register(string)
const FILE_TYPE = "https://eips.ethereum.org/EIPS/eip-8004#registration-v1";
const URI_PREFIX = "data:application/json;base64,";
const SITE_PAGE = "https://credit.bas.io/#/register";
export const MAX_NAME_CHARS = 60;
export const MAX_DESCRIPTION_CHARS = 500;
const WORD_BYTES = 32;
/** eth_estimateGas on BSC, 2026-12-31: 96,786 for an empty URI, then about 24,000 for every 32 bytes. */
const GAS_BASE = 130_000;
const GAS_PER_WORD = 25_000;

export interface RegistrationFile {
  type: string;
  name: string;
  description: string;
  services: [];
  active: true;
}

const BLANKS = /[ \t\r\n]+/g;
/** Everything invisible except U+200D, which joins emoji. */
const HIDDEN = /(?!\u200D)[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;
const KEY = /[0-9a-fA-F]{64}|[xyzt]prv[1-9A-HJ-NP-Za-km-z]{20}/; // raw, or a BIP-32 extended key
const MIN_SEED_WORDS = 12;

/** 12 BIP-39 words in a row, whatever stands between them (numbers, commas, line breaks). */
function hasSeedPhrase(text: string): boolean {
  let run = 0;
  return (text.toLowerCase().match(/[a-z]+/g) ?? []).some((word) => {
    run = SEED_WORDS.has(word) ? run + 1 : 0;
    return run >= MIN_SEED_WORDS;
  });
}

/**
 * Unlike looksLikeSecret (secrets.ts), which reads a value that should be a signature: here a
 * key anywhere in the text counts, and an ordinary sentence of short words does not.
 */
const looksSecret = (text: string): boolean => KEY.test(text) || hasSeedPhrase(text);

/** The text as it goes on chain, or an Error that says why not and never repeats the text. */
function clean(value: string, what: string, maxChars: number): string {
  const text = value.replace(BLANKS, " ").replace(/^ | $/g, "");
  const chars = Array.from(text).length;
  if (text.trim() === "") throw new Error(`the ${what} is empty`);
  if (chars > maxChars) throw new Error(`the ${what} has ${chars} characters, at most ${maxChars} fit`);
  if (HIDDEN.test(text)) throw new Error(`the ${what} contains hidden or control characters`);
  if (looksSecret(text)) {
    throw new Error(`the ${what} looks like a private key or a seed phrase, and it would be public for good`);
  }
  return text;
}

export const cleanName = (value: string): string => clean(value, "name", MAX_NAME_CHARS);
export const cleanDescription = (value: string): string => clean(value, "description", MAX_DESCRIPTION_CHARS);

const wordsFor = (bytes: number): number => Math.ceil(bytes / WORD_BYTES);

/** A cap a fifth above the estimate: what is not used is not charged. */
export const gasLimit = (uriBytes: number): number => Math.floor(((GAS_BASE + GAS_PER_WORD * wordsFor(uriBytes)) * 6) / 5);

const uint = (n: number): string => n.toString(16).padStart(2 * WORD_BYTES, "0");

function calldata(uri: string): string {
  const body = Buffer.from(uri, "ascii");
  return `${REGISTER}${uint(WORD_BYTES)}${uint(body.length)}${body.toString("hex").padEnd(2 * WORD_BYTES * wordsFor(body.length), "0")}`;
}

export interface Registration {
  registration: RegistrationFile;
  agent_uri: string;
  transaction: PendingTx;
}

export function buildRegistration(name: string, description: string): Registration {
  // The key order is part of the format: the other two clients write the same bytes.
  const registration: RegistrationFile = {
    type: FILE_TYPE,
    name: cleanName(name),
    description: cleanDescription(description),
    services: [],
    active: true,
  };
  const uri = URI_PREFIX + Buffer.from(JSON.stringify(registration), "utf8").toString("base64");
  return {
    registration,
    agent_uri: uri,
    transaction: { chain_id: REGISTRY_CHAIN_ID, to: REGISTRY, data: calldata(uri), value: "0", gas: gasLimit(uri.length) },
  };
}

/** Also escapes what encodeURIComponent leaves and a chat window may cut a link at. */
const escapeQuery = (text: string): string =>
  encodeURIComponent(text).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** The page where the owner registers from their own wallet, with the two texts filled in. */
export const siteLink = (file: RegistrationFile): string =>
  `${SITE_PAGE}?name=${escapeQuery(file.name)}&description=${escapeQuery(file.description)}`;
