/**
 * Minimal ABI decoding of the calls we cross-check against the request. Only
 * static arguments are read: `selector ‖ 32-byte words`, where a static tuple
 * is inline and a `bytes` argument is a single offset word in the head.
 *
 * Selectors are the first 4 bytes of keccak256 of the signature, precomputed
 * (no hashing or wallet library in this service):
 *   CreditPool.borrow(uint256 agentId, uint256 amount, uint64 term, address to, uint256 maxFee)
 *   CreditPool.repay(uint256 loanId, uint256 expectedAgentId, uint256 maxDue)
 *   TreasurySponsor.firstLine(uint256 id, uint256 amount, bool bonded, uint64 expiry, bytes invite,
 *     (uint256 agentId, uint256 sponsorId, address owner, uint256 maxPremiumBps, uint256 nonce,
 *      uint256 deadline) c, bytes consentSig)
 *   InviteBond.deposit(uint256 agentId)
 *   ERC20.approve(address spender, uint256 amount)
 *   CreditPool.setDelegate(uint256 id, address delegate)
 *   CreditPool.leave(uint256 agentId)
 * (bas-credit-contracts/abi/*.json; backend creditLineTx.go.)
 */
export const SELECTORS = {
  borrow: "0x1a29492b",
  repay: "0x895a7485",
  firstLine: "0x23bbfe96",
  deposit: "0xb6b55f25",
  approve: "0x095ea7b3",
  setDelegate: "0x94dcf2e6",
  leave: "0x67dfd4c9",
} as const;

const MAX_ADDRESS = (1n << 160n) - 1n;
const MAX_UINT64 = (1n << 64n) - 1n;

/**
 * The first `count` argument words of `data`. Exactly `count` words unless
 * `withTail` (calls with dynamic arguments carry their data after the head).
 */
function words(data: string, selector: string, count: number, withTail = false): bigint[] | undefined {
  const hex = data.toLowerCase();
  const argsHex = hex.length - selector.length;
  const sized = withTail ? argsHex >= 64 * count && argsHex % 64 === 0 : argsHex === 64 * count;
  if (!hex.startsWith(selector) || !sized) return undefined;
  return Array.from({ length: count }, (_, i) => {
    const start = selector.length + 64 * i;
    return BigInt(`0x${hex.slice(start, start + 64)}`);
  });
}

/** Lower-case 0x address, or undefined if the word has bits above 160. */
function address(word: bigint): string | undefined {
  return word <= MAX_ADDRESS ? `0x${word.toString(16).padStart(40, "0")}` : undefined;
}

export interface BorrowCall {
  agentId: string;
  amount: string;
  term: string;
  to: string;
  maxFee: string;
}

export function decodeBorrow(data: string): BorrowCall | undefined {
  const w = words(data, SELECTORS.borrow, 5);
  if (!w || w[2] > MAX_UINT64) return undefined;
  const to = address(w[3]);
  if (to === undefined) return undefined;
  return { agentId: w[0].toString(), amount: w[1].toString(), term: w[2].toString(), to, maxFee: w[4].toString() };
}

export interface RepayCall {
  loanId: string;
  agentId: string;
  maxDue: string;
}

export function decodeRepay(data: string): RepayCall | undefined {
  const w = words(data, SELECTORS.repay, 3);
  return w && { loanId: w[0].toString(), agentId: w[1].toString(), maxDue: w[2].toString() };
}

export interface ApproveCall {
  spender: string;
  amount: string;
}

export function decodeApprove(data: string): ApproveCall | undefined {
  const w = words(data, SELECTORS.approve, 2);
  const spender = w && address(w[0]);
  return w && spender ? { spender, amount: w[1].toString() } : undefined;
}

export function decodeDeposit(data: string): { agentId: string } | undefined {
  const w = words(data, SELECTORS.deposit, 1);
  return w && { agentId: w[0].toString() };
}

export interface SetDelegateCall {
  agentId: string;
  /** Lower-case 0x address; the zero address removes the delegate. */
  delegate: string;
}

export function decodeSetDelegate(data: string): SetDelegateCall | undefined {
  const w = words(data, SELECTORS.setDelegate, 2);
  const delegate = w && address(w[1]);
  return w && delegate !== undefined ? { agentId: w[0].toString(), delegate } : undefined;
}

export function decodeLeave(data: string): { agentId: string } | undefined {
  const w = words(data, SELECTORS.leave, 1);
  return w && { agentId: w[0].toString() };
}

export interface ConsentWords {
  agentId: string;
  sponsorId: string;
  owner: string;
  maxPremiumBps: string;
  nonce: string;
  deadline: string;
}

export interface FirstLineCall {
  agentId: string;
  amount: string;
  bonded: boolean;
  expiry: string;
  consent: ConsentWords;
}

/** Head of firstLine: id, amount, bonded, expiry, invite offset, consent (6 words), sig offset. */
export function decodeFirstLine(data: string): FirstLineCall | undefined {
  const w = words(data, SELECTORS.firstLine, 12, true);
  if (!w || w[2] > 1n || w[3] > MAX_UINT64) return undefined;
  const owner = address(w[7]);
  if (owner === undefined) return undefined;
  return {
    agentId: w[0].toString(),
    amount: w[1].toString(),
    bonded: w[2] === 1n,
    expiry: w[3].toString(),
    consent: {
      agentId: w[5].toString(),
      sponsorId: w[6].toString(),
      owner,
      maxPremiumBps: w[8].toString(),
      nonce: w[9].toString(),
      deadline: w[10].toString(),
    },
  };
}
