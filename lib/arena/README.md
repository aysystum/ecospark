# `lib/arena` — Arena maths (spec §20)

Pure TypeScript: no I/O, no clock, no `Math.random`. Runs unchanged in Node and the browser
(`@noble/hashes`). Tests: `npx vitest run tests/arena`. Import everything from `@/lib/arena`.

## Verifying a bet (public algorithm)

1. **Commitment.** `server_seed` is a 64-char lowercase hex string (32 random bytes). Before any
   bet you are shown `server_seed_hash = hex(SHA256(server_seed))`, hashing the seed's ASCII text.
   After rotation, check that the revealed seed hashes to that value (`verifyServerSeed`).
2. **Bytes.** `block(c) = HMAC_SHA256(key = server_seed, msg = "<client_seed>:<nonce>:<c>")`, with
   key and message taken as UTF-8 text, as in Node's `createHmac("sha256", serverSeed)`. Each block is 32 bytes;
   `c` (the cursor) starts at 0 and increases by 1 every 32 bytes.
3. **Floats.** Float `i` uses bytes `4·(i mod 8) … +3` of `block(⌊i/8⌋)`:
   `f = b0/256 + b1/256² + b2/256³ + b3/256⁴ ∈ [0, 1)`. Games read floats in order from i = 0.
4. **Shuffles** use forward Fisher–Yates on `[0 … n−1]`: for `i = 0 … n−2`, `j = i + ⌊f·(n−i)⌋`,
   swap positions `i` and `j` (exactly n − 1 floats). Cards: id `c` has rank `⌊c/4⌋+1`
   (1 = Ace … 13 = King) and suit `c mod 4` (♠ ♥ ♦ ♣).

| Game | Floats → outcome |
|---|---|
| Dice | `R = ⌊f·10000⌋/100`; under t wins if `R < t`, over t if `R > t`; `m = 0.97/p` |
| Limbo, Crash | `X = max(1, ⌊97/(1−f)⌋/100)`, capped at 1,000,000; win if `X ≥ target` |
| Plinko | n floats; row r goes right iff `⌊2f⌋ = 1`; bucket = number of rights |
| Keno | first 10 entries of Fisher–Yates(40), plus 1 → the drawn numbers, in order |
| Wheel | `segment = ⌊f·n⌋`; multiplier = the pinned layout in `games/wheel.ts` |
| Mines | Fisher–Yates(25); the first M entries are mines (tile i = row ⌊i/5⌋, col i mod 5) |
| Tower | each row bottom→top: Fisher–Yates(n); the first n − s entries are traps |
| Hi-Lo | Fisher–Yates(52), dealt in order from position 0 |
| Blackjack | Fisher–Yates(312), card = index mod 52; deal player, dealer, player, dealer, then in order |

```ts
import { verifyServerSeed, fairFloatSource, playDice, minesLayout } from "@/lib/arena";
verifyServerSeed(revealedSeed, committedHash);                         // → true
const floats = () => fairFloatSource({ serverSeed: revealedSeed, clientSeed, nonce });
playDice({ target: 50, direction: "under" }, floats(), stake);          // same roll, same payout
minesLayout(3, floats());                                              // the round's mines
```

## Payout rules

House edge 3%, applied **once** to the cumulative multiplier (RTP 97%). Payout is
`floor(stake × multiplier)`, computed exactly. Dice, limbo, crash, mines, tower and hi-lo use rational
multipliers. Plinko, keno and wheel paytables are designed shapes normalised so that `Σ P·m = 0.97`,
stored on a 10-decimal grid. Blackjack (6 decks, S17, 3:2, DAS, split to 3 hands) carries ≈0.5%.
Hi-Lo prices each guess over the cards not yet dealt: `p = W/(W+L)` when ties push, which keeps every
cash-out at 97%.
