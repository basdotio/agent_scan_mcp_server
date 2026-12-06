/**
 * Keccak-256 (the pre-NIST padding Ethereum uses; Node's `sha3-256` is the
 * NIST variant and gives different digests). Only used for EIP-55 address
 * checksums: hashing, not signing, so no wallet or crypto library is pulled in
 * (test/credit/safety.test.ts). Inputs are tiny; clarity over speed.
 * Checked against `cast keccak` and the contract selectors in tests.
 */

const MASK = (1n << 64n) - 1n;
const RATE_BYTES = 136; // 1088-bit rate for a 256-bit digest
const ROUNDS = 24;

const ROUND_CONSTANTS: readonly bigint[] = [
  0x0000000000000001n, 0x0000000000008082n, 0x800000000000808an, 0x8000000080008000n,
  0x000000000000808bn, 0x0000000080000001n, 0x8000000080008081n, 0x8000000000008009n,
  0x000000000000008an, 0x0000000000000088n, 0x0000000080008009n, 0x000000008000000an,
  0x000000008000808bn, 0x800000000000008bn, 0x8000000000008089n, 0x8000000000008003n,
  0x8000000000008002n, 0x8000000000000080n, 0x000000000000800an, 0x800000008000000an,
  0x8000000080008081n, 0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n,
];

/** Rotation offsets r[x][y]. */
const ROTATIONS: readonly (readonly number[])[] = [
  [0, 36, 3, 41, 18],
  [1, 44, 10, 45, 2],
  [62, 6, 43, 15, 61],
  [28, 55, 25, 21, 56],
  [27, 20, 39, 8, 14],
];

const rotl = (v: bigint, n: number): bigint =>
  n === 0 ? v : ((v << BigInt(n)) | (v >> BigInt(64 - n))) & MASK;

/** Keccak-f[1600] on a 25-lane state (index x + 5y); returns the new state. */
function permute(input: readonly bigint[]): bigint[] {
  let a = [...input];
  for (let round = 0; round < ROUNDS; round++) {
    const c = [0, 1, 2, 3, 4].map((x) => a[x] ^ a[x + 5] ^ a[x + 10] ^ a[x + 15] ^ a[x + 20]);
    const d = [0, 1, 2, 3, 4].map((x) => c[(x + 4) % 5] ^ rotl(c[(x + 1) % 5], 1));
    const theta = a.map((lane, i) => lane ^ d[i % 5]);
    const b = new Array<bigint>(25).fill(0n);
    for (let x = 0; x < 5; x++) {
      for (let y = 0; y < 5; y++) {
        b[y + 5 * ((2 * x + 3 * y) % 5)] = rotl(theta[x + 5 * y], ROTATIONS[x][y]);
      }
    }
    a = b.map((lane, i) => {
      const x = i % 5;
      const row = i - x;
      return lane ^ (~b[row + ((x + 1) % 5)] & MASK & b[row + ((x + 2) % 5)]);
    });
    a[0] ^= ROUND_CONSTANTS[round];
  }
  return a;
}

/** Keccak padding (0x01 … 0x80) to a whole number of rate blocks. */
function pad(message: Uint8Array): Uint8Array {
  const length = (Math.floor(message.length / RATE_BYTES) + 1) * RATE_BYTES;
  const padded = new Uint8Array(length);
  padded.set(message);
  padded[message.length] ^= 0x01;
  padded[length - 1] ^= 0x80;
  return padded;
}

function laneAt(bytes: Uint8Array, offset: number): bigint {
  let lane = 0n;
  for (let i = 7; i >= 0; i--) lane = (lane << 8n) | BigInt(bytes[offset + i]);
  return lane;
}

/** Keccak-256 digest as 64 lower-case hex characters. */
export function keccak256Hex(message: Uint8Array): string {
  const padded = pad(message);
  let state = new Array<bigint>(25).fill(0n);
  for (let block = 0; block < padded.length; block += RATE_BYTES) {
    const absorbed = state.map((lane, i) => (i < RATE_BYTES / 8 ? lane ^ laneAt(padded, block + 8 * i) : lane));
    state = permute(absorbed);
  }
  return state
    .slice(0, 4)
    .map((lane) =>
      Array.from({ length: 8 }, (_, i) => Number((lane >> BigInt(8 * i)) & 0xffn).toString(16).padStart(2, "0")).join(""),
    )
    .join("");
}
