import { describe, expect, it } from "vitest";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import {
  bytesToFloat,
  createSeedPair,
  fairBytes,
  fairFloats,
  fairFloatSource,
  fisherYates,
  floatSourceFrom,
  generateClientSeed,
  generateServerSeed,
  hashServerSeed,
  isServerSeed,
  shuffle,
  verifyServerSeed,
} from "@/lib/arena/fair";

/** Independent RFC 2104 HMAC built only from noble's sha256 — not noble's hmac. */
function referenceHmac(key: Uint8Array, message: Uint8Array): Uint8Array {
  const block = 64;
  const k0 = new Uint8Array(block);
  k0.set(key.length > block ? sha256(key) : key);
  const inner = new Uint8Array(block + message.length);
  const outer = new Uint8Array(block + 32);
  for (let i = 0; i < block; i++) {
    inner[i] = k0[i] ^ 0x36;
    outer[i] = k0[i] ^ 0x5c;
  }
  inner.set(message, block);
  outer.set(sha256(inner), block);
  return sha256(outer);
}

const SEED = "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f";
const CLIENT = "ecospark-client";
const INPUT = { serverSeed: SEED, clientSeed: CLIENT, nonce: 0 };

// Computed once with Node's OpenSSL-backed crypto (independent of @noble/hashes).
const KNOWN: Array<[number, number, string]> = [
  [0, 0, "21fee95db70014a5e59fe3a31bed34cdc6eef54f9019fe0b797ea7c49529f8ba"],
  [0, 1, "51f7cf7cb2f30b8d76e45b25a16aac2c55a49bec1b0635bf5d698060cc2f3343"],
  [1, 0, "cb7aad9ce46500afbdc090dd94148905cdc4bcc47b5de99420cf66cd66f2a142"],
  [42, 3, "f3ba7d18b182a9f20ea348099354bdf66dfa9bafefd0e26c87bf33929ab1e92c"],
];
const KNOWN_U32 = [
  570354013, 3070235813, 3852460963, 468530381, 3337549135, 2417622539, 2038343620, 2502555834,
  1375195004, 3002272653,
];

describe("reference primitives", () => {
  it("noble sha256 and the reference HMAC match published vectors", () => {
    expect(bytesToHex(sha256(utf8ToBytes("abc")))).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
    // RFC 4231 test case 2.
    expect(bytesToHex(referenceHmac(utf8ToBytes("Jefe"), utf8ToBytes("what do ya want for nothing?")))).toBe(
      "5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843",
    );
  });
});

describe("server seed commitment", () => {
  it("hashes the seed string with SHA-256", () => {
    expect(hashServerSeed(SEED)).toBe("6c86c6aac5fb24bcf5d9939cb7d7d5645ce39418f449e03b262dd4fa14b4b92b");
    expect(hashServerSeed("f".repeat(64))).toBe("df0790f236013511e91fa4532fb7761f62320a51a3868dabf4a13fe5f53e3263");
  });

  it("verifies the revealed seed against the commitment", () => {
    const hash = hashServerSeed(SEED);
    expect(verifyServerSeed(SEED, hash)).toBe(true);
    expect(verifyServerSeed(SEED, hash.toUpperCase())).toBe(true);
    expect(verifyServerSeed(SEED.replace(/^0/, "1"), hash)).toBe(false);
    expect(verifyServerSeed(SEED, hash.slice(0, 63) + (hash.endsWith("b") ? "c" : "b"))).toBe(false);
    expect(verifyServerSeed(SEED, "not-a-hash")).toBe(false);
    expect(verifyServerSeed("", hash)).toBe(false);
  });

  it("recognises canonical seeds", () => {
    expect(isServerSeed(SEED)).toBe(true);
    expect(isServerSeed(SEED.toUpperCase())).toBe(false);
    expect(isServerSeed(SEED.slice(1))).toBe(false);
  });
});

describe("fairBytes", () => {
  it.each(KNOWN)("nonce %i cursor %i matches the known-answer vector", (nonce, cursor, hex) => {
    expect(bytesToHex(fairBytes(SEED, CLIENT, nonce, cursor))).toBe(hex);
  });

  it("matches an independent HMAC for many inputs", () => {
    const seeds = [SEED, "f".repeat(64), "a1".repeat(32)];
    for (const seed of seeds) {
      for (const client of ["x", "user:seed:with:colons", "ünïcødé 🌱"]) {
        for (const [nonce, cursor] of [[0, 0], [7, 2], [123_456_789, 0]]) {
          const expected = referenceHmac(utf8ToBytes(seed), utf8ToBytes(`${client}:${nonce}:${cursor}`));
          expect(bytesToHex(fairBytes(seed, client, nonce, cursor))).toBe(bytesToHex(expected));
        }
      }
    }
  });

  it("is deterministic and sensitive to every input", () => {
    const base = bytesToHex(fairBytes(SEED, CLIENT, 5, 0));
    expect(bytesToHex(fairBytes(SEED, CLIENT, 5, 0))).toBe(base);
    expect(bytesToHex(fairBytes(SEED, CLIENT, 6, 0))).not.toBe(base);
    expect(bytesToHex(fairBytes(SEED, CLIENT, 5, 1))).not.toBe(base);
    expect(bytesToHex(fairBytes(SEED, CLIENT + "!", 5, 0))).not.toBe(base);
    expect(bytesToHex(fairBytes("f".repeat(64), CLIENT, 5, 0))).not.toBe(base);
  });

  it("rejects invalid arguments", () => {
    expect(() => fairBytes(SEED, CLIENT, -1, 0)).toThrow(RangeError);
    expect(() => fairBytes(SEED, CLIENT, 0, 1.5)).toThrow(RangeError);
    expect(() => fairBytes(SEED, CLIENT, Number.NaN, 0)).toThrow(RangeError);
    expect(() => fairBytes("", CLIENT, 0, 0)).toThrow(TypeError);
    expect(() => fairBytes(SEED, "", 0, 0)).toThrow(TypeError);
  });
});

describe("fair floats", () => {
  it("reads four big-endian bytes exactly", () => {
    expect(bytesToFloat([0, 0, 0, 0])).toBe(0);
    expect(bytesToFloat([128, 0, 0, 0])).toBe(0.5);
    expect(bytesToFloat([255, 255, 255, 255])).toBe(1 - 2 ** -32);
    expect(bytesToFloat([9, 9, 1, 2, 3, 4], 2)).toBe((((1 * 256 + 2) * 256 + 3) * 256 + 4) / 2 ** 32);
    expect(() => bytesToFloat([1, 2, 3])).toThrow(RangeError);
  });

  it("matches the known-answer floats, crossing into cursor 1 after 8 floats", () => {
    expect(fairFloats(INPUT, 10)).toEqual(KNOWN_U32.map((u) => u / 2 ** 32));
  });

  it("float i comes from cursor floor(i/8), bytes 4(i mod 8)…", () => {
    const floats = fairFloats({ ...INPUT, nonce: 9 }, 24);
    for (let i = 0; i < 24; i++) {
      const block = fairBytes(SEED, CLIENT, 9, Math.floor(i / 8));
      expect(floats[i]).toBe(bytesToFloat(block, 4 * (i % 8)));
    }
  });

  it("supports a start cursor and is deterministic", () => {
    expect(fairFloats(INPUT, 4, 1)).toEqual(fairFloats(INPUT, 12).slice(8));
    expect(fairFloats(INPUT, 50)).toEqual(fairFloats(INPUT, 50));
    const next = fairFloatSource(INPUT);
    for (let i = 0; i < 100; i++) {
      const f = next();
      expect(f).toBeGreaterThanOrEqual(0);
      expect(f).toBeLessThan(1);
    }
  });

  it("replays recorded sequences and rejects out-of-range values", () => {
    const replay = floatSourceFrom([0.25, 0.75]);
    expect([replay(), replay()]).toEqual([0.25, 0.75]);
    expect(() => replay()).toThrow(RangeError);
    expect(() => floatSourceFrom([1])()).toThrow(RangeError);
  });
});

/** Chi-square critical values at α = 0.001. */
const CHI2_CRIT_001: Record<number, number> = { 4: 18.467, 5: 20.515, 23: 49.728 };

function chiSquare(observed: number[], expected: number): number {
  return observed.reduce((sum, o) => sum + (o - expected) ** 2 / expected, 0);
}

describe("fisherYates", () => {
  it("returns a permutation and consumes exactly n − 1 floats", () => {
    let used = 0;
    const source = fairFloatSource(INPUT);
    const counted = () => {
      used++;
      return source();
    };
    const perm = fisherYates(52, counted);
    expect(used).toBe(51);
    expect([...perm].sort((a, b) => a - b)).toEqual(Array.from({ length: 52 }, (_, i) => i));
    expect(fisherYates(0, counted)).toEqual([]);
    expect(fisherYates(1, counted)).toEqual([0]);
  });

  it("follows the documented swap rule", () => {
    // n = 3: i=0, j = 0 + floor(0.9·3) = 2 → [2,1,0]; i=1, j = 1 + floor(0.1·2) = 1 → [2,1,0].
    expect(fisherYates(3, floatSourceFrom([0.9, 0.1]))).toEqual([2, 1, 0]);
    // i=0, j = floor(0.5·3) = 1 → [1,0,2]; i=1, j = 1 + floor(0.6·2) = 2 → [1,2,0].
    expect(fisherYates(3, floatSourceFrom([0.5, 0.6]))).toEqual([1, 2, 0]);
  });

  it("first k entries depend only on the first k floats", () => {
    const floats = fairFloats(INPUT, 39);
    const full = fisherYates(40, floatSourceFrom(floats));
    const altered = fisherYates(40, floatSourceFrom([...floats.slice(0, 10), ...floats.slice(10).map((f) => 1 - f - 2 ** -32)]));
    expect(altered.slice(0, 10)).toEqual(full.slice(0, 10));
  });

  it.each([
    [3, 6_000],
    [4, 24_000],
  ])("is uniform over all permutations of n = %i (chi-square, %i shuffles)", (n, trials) => {
    const counts = new Map<string, number>();
    for (let nonce = 0; nonce < trials; nonce++) {
      const key = fisherYates(n, fairFloatSource({ ...INPUT, nonce })).join("");
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const permutations = n === 3 ? 6 : 24;
    expect(counts.size).toBe(permutations);
    const chi2 = chiSquare([...counts.values()], trials / permutations);
    expect(chi2).toBeLessThan(CHI2_CRIT_001[permutations - 1]);
  });

  it("places every element uniformly in every position (n = 5)", () => {
    const n = 5;
    const trials = 10_000;
    const grid = Array.from({ length: n }, () => new Array<number>(n).fill(0));
    for (let nonce = 0; nonce < trials; nonce++) {
      fisherYates(n, fairFloatSource({ ...INPUT, clientSeed: "positions", nonce })).forEach((v, pos) => grid[pos][v]++);
    }
    for (const row of grid) expect(chiSquare(row, trials / n)).toBeLessThan(CHI2_CRIT_001[4]);
  });

  it("shuffle permutes arbitrary items with the same rule", () => {
    const floats = fairFloats(INPUT, 4);
    const perm = fisherYates(5, floatSourceFrom(floats));
    expect(shuffle(["a", "b", "c", "d", "e"], floatSourceFrom(floats))).toEqual(perm.map((i) => "abcde"[i]));
  });
});

describe("seed generation", () => {
  const counter = () => {
    let next = 0;
    return (length: number) => Uint8Array.from({ length }, () => next++ & 0xff);
  };

  it("hex-encodes injected entropy", () => {
    expect(generateServerSeed(counter())).toBe(SEED);
    expect(generateClientSeed(counter())).toBe("000102030405060708090a0b0c0d0e0f");
  });

  it("creates a committed pair at nonce 0", () => {
    const pair = createSeedPair(counter());
    expect(pair.serverSeed).toBe(SEED);
    expect(pair.clientSeed).toBe(bytesToHex(hexToBytes("202122232425262728292a2b2c2d2e2f")));
    expect(pair.nonce).toBe(0);
    expect(verifyServerSeed(pair.serverSeed, pair.serverSeedHash)).toBe(true);
    expect(createSeedPair(counter(), "my-seed").clientSeed).toBe("my-seed");
  });

  it("rejects a randomBytes that returns the wrong length", () => {
    expect(() => generateServerSeed(() => new Uint8Array(31))).toThrow();
    expect(() => createSeedPair(counter(), "")).toThrow(TypeError);
  });
});
