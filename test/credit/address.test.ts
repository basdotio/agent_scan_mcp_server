/** keccak-256 and EIP-55 (L5): inputs and config addresses with mixed case must carry a correct checksum. */
import { describe, it, expect } from "vitest";
import { keccak256Hex } from "../../src/credit/keccak.js";
import { isChecksumValid, toChecksumAddress } from "../../src/credit/address.js";
import { SELECTORS } from "../../src/credit/calldata.js";

const utf8 = (s: string) => new TextEncoder().encode(s);

describe("keccak-256 (vectors from `cast keccak`)", () => {
  it.each([
    ["", "c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470"],
    ["abc", "4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45"],
    ["c".repeat(135), "c05b1ba4c8f046ae743faa70cbe7d4f3f75081d584c7f1bf675dd6e7cc1fc7e8"], // pad fits one block
    ["b".repeat(136), "121b76d0b19f3c2c7632310b92c54cddd59d16a6b5aafe84696426f10e5733bf"], // exactly one rate block
    ["a".repeat(200), "96ea54061def936c4be90b518992fdc6f12f535068a256229aca54267b4d084d"], // two blocks
  ])("keccak256(%j)", (input, hex) => {
    expect(keccak256Hex(utf8(input))).toBe(hex);
  });

  it("re-derives the precomputed function selectors", () => {
    const sel = (sig: string) => `0x${keccak256Hex(utf8(sig)).slice(0, 8)}`;
    expect(sel("borrow(uint256,uint256,uint64,address,uint256)")).toBe(SELECTORS.borrow);
    expect(sel("repay(uint256,uint256,uint256)")).toBe(SELECTORS.repay);
    expect(
      sel("firstLine(uint256,uint256,bool,uint64,bytes,(uint256,uint256,address,uint256,uint256,uint256),bytes)"),
    ).toBe(SELECTORS.firstLine);
    expect(sel("deposit(uint256)")).toBe(SELECTORS.deposit);
    expect(sel("approve(address,uint256)")).toBe(SELECTORS.approve);
  });
});

describe("EIP-55", () => {
  const CHECKSUMMED = [
    // EIP-55 test vectors
    "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed",
    "0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359",
    "0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB",
    "0xD1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb",
    // `cast to-check-sum-address`
    "0x5FC8d32690cc91D4c39d9d3abcBD16989F875707",
  ];

  it.each(CHECKSUMMED)("%s is valid and is what toChecksumAddress produces", (addr) => {
    expect(isChecksumValid(addr)).toBe(true);
    expect(toChecksumAddress(addr.toLowerCase())).toBe(addr);
  });

  it("all lower case or all upper case passes (no checksum claimed)", () => {
    for (const addr of CHECKSUMMED) {
      expect(isChecksumValid(addr.toLowerCase())).toBe(true);
      expect(isChecksumValid(`0x${addr.slice(2).toUpperCase()}`)).toBe(true);
    }
  });

  it("mixed case with one letter flipped fails", () => {
    for (const addr of CHECKSUMMED) {
      const i = addr.slice(2).search(/[a-fA-F]/) + 2;
      const c = addr[i];
      const flipped = addr.slice(0, i) + (c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase()) + addr.slice(i + 1);
      expect(isChecksumValid(flipped), flipped).toBe(false);
    }
  });
});
