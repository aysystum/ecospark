/**
 * Provably-fair primitives — spec §20.1, Appendix A.
 *
 *   server_seed      64-char lowercase hex string (32 random bytes of entropy)
 *   server_seed_hash SHA256(server_seed)                       ← committed before any bet
 *   bytes            HMAC_SHA256(key = server_seed, msg = `${client_seed}:${nonce}:${cursor}`)
 *   float            b₀/256 + b₁/256² + b₂/256³ + b₃/256⁴      ∈ [0, 1)
 *
 * Seeds are hashed / used as HMAC keys as the UTF-8 bytes of their string form
 * (the convention used by existing third-party verifiers). Each HMAC call yields
 * 32 bytes = 8 floats; `cursor` is the index of that 32-byte block and advances
 * by one every 8 floats.
 *
 * Runs unchanged in Node and the browser (no `node:crypto`). Pure: no I/O, no clock.
 */
import { hmac } from "@noble/hashes/hmac.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, isBytes, utf8ToBytes } from "@noble/hashes/utils.js";

/** Bytes produced by one HMAC-SHA256 call, i.e. per cursor value. */
export const BYTES_PER_CURSOR = 32;
/** Bytes read per float. */
export const BYTES_PER_FLOAT = 4;
/** Floats obtainable from one cursor value. */
export const FLOATS_PER_CURSOR = BYTES_PER_CURSOR / BYTES_PER_FLOAT;
/** Entropy of a freshly generated server seed. */
export const SERVER_SEED_BYTES = 32;
/** Entropy of a default client seed. */
export const CLIENT_SEED_BYTES = 16;

const HEX_64 = /^[0-9a-f]{64}$/;

/** The three values that, together with a cursor, determine every random byte of a bet. */
export interface FairInput {
  serverSeed: string;
  clientSeed: string;
  nonce: number;
}

/** A stream of uniform floats in [0, 1). Games consume it in a documented order. */
export type FloatSource = () => number;

/** Injected entropy (e.g. `crypto.getRandomValues` wrapper) — keeps this module pure. */
export type RandomBytes = (length: number) => Uint8Array;

export interface SeedPair {
  serverSeed: string;
  serverSeedHash: string;
  clientSeed: string;
  nonce: number;
}

function assertNonNegativeInteger(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${name} must be a non-negative safe integer (got ${value})`);
  }
}

function assertSeedString(value: string, name: string): void {
  if (typeof value !== "string" || value.length === 0) {
    throw new TypeError(`${name} must be a non-empty string`);
  }
}

/** True for a canonical server seed: exactly 64 lowercase hex characters. */
export function isServerSeed(value: string): boolean {
  return typeof value === "string" && HEX_64.test(value);
}

/** SHA-256 commitment of a server seed, as 64 lowercase hex characters. */
export function hashServerSeed(serverSeed: string): string {
  assertSeedString(serverSeed, "serverSeed");
  return bytesToHex(sha256(utf8ToBytes(serverSeed)));
}

/**
 * True iff `serverSeed` hashes to `serverSeedHash` (hash compared case-insensitively,
 * in constant time). Malformed input returns false rather than throwing.
 */
export function verifyServerSeed(serverSeed: string, serverSeedHash: string): boolean {
  if (typeof serverSeed !== "string" || serverSeed.length === 0) return false;
  if (typeof serverSeedHash !== "string") return false;
  const expected = serverSeedHash.toLowerCase();
  if (!HEX_64.test(expected)) return false;
  const actual = hashServerSeed(serverSeed);
  let diff = 0;
  for (let i = 0; i < 64; i++) diff |= actual.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

/** The 32 bytes for one (seed pair, nonce, cursor): HMAC_SHA256(server_seed, `${client}:${nonce}:${cursor}`). */
export function fairBytes(serverSeed: string, clientSeed: string, nonce: number, cursor: number): Uint8Array {
  assertSeedString(serverSeed, "serverSeed");
  assertSeedString(clientSeed, "clientSeed");
  assertNonNegativeInteger(nonce, "nonce");
  assertNonNegativeInteger(cursor, "cursor");
  return hmac(sha256, utf8ToBytes(serverSeed), utf8ToBytes(`${clientSeed}:${nonce}:${cursor}`));
}

/** Four bytes → float in [0, 1). Exact: the result is (b₀b₁b₂b₃ as uint32) / 2³². */
export function bytesToFloat(bytes: ArrayLike<number>, offset = 0): number {
  if (offset < 0 || offset + BYTES_PER_FLOAT > bytes.length) {
    throw new RangeError(`need ${BYTES_PER_FLOAT} bytes at offset ${offset}`);
  }
  return (
    bytes[offset] / 256 +
    bytes[offset + 1] / 65_536 +
    bytes[offset + 2] / 16_777_216 +
    bytes[offset + 3] / 4_294_967_296
  );
}

/**
 * The fair float stream for one bet. Float i comes from bytes 4·(i mod 8) … +3 of
 * cursor `startCursor + floor(i / 8)`. Blocks are computed lazily.
 */
export function fairFloatSource(input: FairInput, startCursor = 0): FloatSource {
  const { serverSeed, clientSeed, nonce } = input;
  assertSeedString(serverSeed, "serverSeed");
  assertSeedString(clientSeed, "clientSeed");
  assertNonNegativeInteger(nonce, "nonce");
  assertNonNegativeInteger(startCursor, "startCursor");
  let cursor = startCursor;
  let block: Uint8Array | null = null;
  let offset = 0;
  return () => {
    if (block === null) {
      block = fairBytes(serverSeed, clientSeed, nonce, cursor);
    } else if (offset === BYTES_PER_CURSOR) {
      cursor += 1;
      block = fairBytes(serverSeed, clientSeed, nonce, cursor);
      offset = 0;
    }
    const value = bytesToFloat(block, offset);
    offset += BYTES_PER_FLOAT;
    return value;
  };
}

/** The first `count` floats of a bet's stream. */
export function fairFloats(input: FairInput, count: number, startCursor = 0): number[] {
  assertNonNegativeInteger(count, "count");
  const next = fairFloatSource(input, startCursor);
  return Array.from({ length: count }, () => next());
}

/** Replays a recorded float sequence (tests, animation replays). Throws when exhausted. */
export function floatSourceFrom(values: readonly number[]): FloatSource {
  let i = 0;
  return () => {
    if (i >= values.length) throw new RangeError(`float sequence exhausted after ${values.length} values`);
    const value = values[i++];
    if (!(value >= 0 && value < 1)) throw new RangeError(`float out of [0, 1): ${value}`);
    return value;
  };
}

/** Draws one float and checks it lies in [0, 1) — guards games against a broken source. */
export function nextFloat(source: FloatSource): number {
  const value = source();
  if (!(value >= 0 && value < 1)) throw new RangeError(`float source returned ${value}, outside [0, 1)`);
  return value;
}

/** Uniform integer in [0, n) from one float: floor(float · n). */
export function nextInt(source: FloatSource, n: number): number {
  if (!Number.isSafeInteger(n) || n < 1) throw new RangeError(`n must be a positive integer (got ${n})`);
  return Math.floor(nextFloat(source) * n);
}

/**
 * Forward Fisher–Yates (Durstenfeld) shuffle of [0, 1, …, n−1].
 * Step i = 0 … n−2 draws j = i + floor(float · (n − i)) and swaps positions i and j,
 * consuming exactly n − 1 floats. Position i is final after step i, so the first k
 * entries depend only on the first k floats: "shuffle all, take k" ≡ "draw k without replacement".
 */
export function fisherYates(n: number, source: FloatSource): number[] {
  assertNonNegativeInteger(n, "n");
  const order = Array.from({ length: n }, (_, i) => i);
  for (let i = 0; i < n - 1; i++) {
    const j = i + nextInt(source, n - i);
    const tmp = order[i];
    order[i] = order[j];
    order[j] = tmp;
  }
  return order;
}

/** Shuffles a copy of `items` with {@link fisherYates}. */
export function shuffle<T>(items: readonly T[], source: FloatSource): T[] {
  return fisherYates(items.length, source).map((i) => items[i]);
}

function randomHex(randomBytes: RandomBytes, length: number): string {
  const bytes = randomBytes(length);
  if (!isBytes(bytes) || bytes.length !== length) {
    throw new Error(`randomBytes(${length}) must return a Uint8Array of length ${length}`);
  }
  return bytesToHex(bytes);
}

/** A fresh server seed: 32 injected random bytes as 64 lowercase hex characters. */
export function generateServerSeed(randomBytes: RandomBytes): string {
  return randomHex(randomBytes, SERVER_SEED_BYTES);
}

/** A default client seed: 16 injected random bytes as 32 lowercase hex characters. */
export function generateClientSeed(randomBytes: RandomBytes): string {
  return randomHex(randomBytes, CLIENT_SEED_BYTES);
}

/** A new seed pair at nonce 0, committed by its hash. `clientSeed` overrides the random default. */
export function createSeedPair(randomBytes: RandomBytes, clientSeed?: string): SeedPair {
  const serverSeed = generateServerSeed(randomBytes);
  const client = clientSeed ?? generateClientSeed(randomBytes);
  assertSeedString(client, "clientSeed");
  return { serverSeed, serverSeedHash: hashServerSeed(serverSeed), clientSeed: client, nonce: 0 };
}
