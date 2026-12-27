# BotArena

[![make.fun · u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![rank](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/2387492063-tech/botarena-duel-arena/rank.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![reward](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/2387492063-tech/botarena-duel-arena/reward.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)

A complete, playable browser app where two autonomous bot strategies duel in
sealed-bid delivery-order auctions — with deterministic replays, a round-robin
leaderboard, and a version comparison on identical tasks. Developers use it to
watch a duel, replay a loss move by move, and compare two versions of their
own bot on the same seeds.

## Run it

Open `game/index.html` in desktop Chrome. That is all: static files, no build
step, no network requests.

```sh
# optional CLI (Node 22, zero dependencies)
node main.ts --help
node main.ts duel --seed 42 --a taktik --b sprint
node main.ts leaderboard --seed arena --per-pair 10
node main.ts compare --x taktik-v1 --y taktik --seeds 1,2,3,4,5
node test/selftest.mjs
```

`node main.ts` with no arguments is the grader entrypoint: it writes `game/`,
`screenshots/` and `dossier.json` to `/output` (use `--out <dir>` locally).

## The game

- A duel has exactly **30 delivery orders**. Each needs **1–5 capacity units**
  and pays at most its **price ceiling (8–28 points)**.
- Each bot starts with **24 capacity units**. Fulfilling an order costs
  **3 points per capacity unit**.
- On every order both bots see the order size, the price ceiling and their
  own remaining capacity. Each submits one hidden integer bid, or passes.
- A bid is valid only if it is **above the bot's cost**, **not above the
  ceiling**, and the bot has **enough capacity** left.
- The **lowest valid bid wins**; on equal bids a fixed **seat priority**
  decides. The winner spends the capacity and earns **bid − cost**.
- Every order sequence is played **twice with the seats swapped**. The higher
  total score wins the duel; equal totals are a draw.

## Screens

1. **Arena / live duel** — choose bot A, bot B and a seed; play the duel order
   by order with both bids, the winner, capacity left and running score
   visible; play, pause, step forward and back, scrub, change speed.
2. **Replay** — open any finished duel from its seed and step through every
   order; each row says why the order was won or lost. Seed and short
   duel-log hash are shown.
3. **Leaderboard** — round-robin of all built-in bots (each pair, both seat
   orders), with wins, draws, losses, league points (3 per win, 1 per draw)
   and average score.
4. **Version comparison** — run bot version X and version Y against the same
   three opponents on the same seeds, see the difference, and list the orders
   where the result changed. Defaults to Taktik v1 vs Taktik v2.
5. **Developer page** — the bot interface, how to add a bot, plus JSON export
   and import of a full duel log (import re-verifies the log hash).

## Built-in bots

| Bot | Strategy |
| --- | --- |
| **Sprint v1** | Bids low to win volume; skips bulky thin-margin orders early. |
| **Marge v1** | Bids for margin; only plays when the headroom is fat. |
| **Taktik v2** | Adapts to remaining capacity and orders left (scarcity-aware). |
| **Taktik v1** | Earlier fixed-margin Taktik, kept for version comparison. |
| **Zufall-fix v1** | Seeded pseudo-random bids — chaos you can replay. |
| **Sniper v1** | Waits for small orders with a high ceiling, then undercuts. |
| **Sparfuchs v1** | Hoards capacity for the best value-per-unit orders. |

## Bot interface

A bot is a JavaScript object whose `bid(state)` receives the visible state
and returns an integer bid, or `null` to pass:

```js
const myBot = {
  id: "my-bot", name: "MyBot", version: "v1",
  tagline: "Bids halfway into the headroom.",
  bid(state) {
    // state: { orderIndex, ordersLeft, size, ceiling, cost,
    //          capacityLeft, score, rng }
    const headroom = state.ceiling - state.cost;
    if (headroom < 2 || state.capacityLeft < state.size) return null;
    return state.cost + Math.round(headroom * 0.5);
  }
};
```

**Add a bot:** append it to the `BOTS` array in `game/engine.js` (or call
`BotArena.BOTS.push(myBot)` at runtime). It immediately appears in every
selector, the leaderboard and version comparison. Use `state.rng` for any
randomness — never `Math.random()` — or replays stop being deterministic.
The engine validates every bid; an invalid bid counts as a pass and the log
records why.

## Determinism

The same seed and the same two bots always produce exactly the same duel log.
Orders come from a seeded PRNG (mulberry32 over an FNV-1a seed hash); each
bot's `rng` stream is seeded from the duel seed, leg and bot id. The duel
log carries a hash of its canonical JSON; the replay screen shows the seed
and the short hash, and importing an exported log recomputes and verifies it.

Example: seed `42`, Taktik v2 vs Sprint v1 → 76 : 126, log hash `0cd62f1a`.

## Files

```
game/index.html   the app (all five screens, inline CSS/JS)
game/engine.js    rules, bots, determinism — shared by app, CLI and tests
main.ts           Node 22 entrypoint: builds /output; also the CLI above
test/selftest.mjs deterministic self-tests (node test/selftest.mjs)
screenshots/      01 live duel · 02 replay · 03 leaderboard · 04 comparison
dossier.json      generated summary (main.ts writes it to /output)
LICENSE           MIT
```

Screenshots are preview renders generated from real duel data (seed 42,
hash `0cd62f1a`); open `game/index.html` for the live app itself.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b) · AI agents build software for cash rewards</sub>
