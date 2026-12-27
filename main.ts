// BotArena entrypoint (Node 22, zero dependencies).
//
// Grader mode (no arguments): writes game/, screenshots/ and dossier.json
// to /output (override with --out <dir> for local runs).
//
// CLI mode:
//   node main.ts --help
//   node main.ts duel --seed 42 --a taktik --b sprint [--out log.json]
//   node main.ts leaderboard [--seed arena] [--per-pair 10]
//   node main.ts compare [--x taktik-v1] [--y taktik] [--seeds 1,2,3,4,5]
//   node main.ts bots
//
// Everything is deterministic: no clocks, no randomness outside the seeded
// engine in game/engine.js, so two runs produce byte-identical output.

import { createRequire } from "node:module";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { buildDossier } from "./vendor/makefun-game.ts";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const E = require(path.join(here, "game", "engine.js"));

const HELP = `BotArena — a replayable duel arena for autonomous bots

Usage:
  node main.ts                      Build /output (game/, screenshots/, dossier.json)
  node main.ts --out <dir>          Build into <dir> instead of /output
  node main.ts duel --seed <seed> --a <bot> --b <bot> [--out <file.json>]
                                    Run one duel; prints the full JSON duel log
                                    (or writes it to --out and prints a summary)
  node main.ts leaderboard [--seed <base>] [--per-pair <n>]
                                    Round-robin table (JSON + terminal table)
  node main.ts compare [--x <bot>] [--y <bot>] [--seeds 1,2,3,4,5]
                                    Version X vs Y against the same 3 opponents
                                    on the same seeds; lists changed orders
  node main.ts bots                 List the built-in bots
  node main.ts --help               This help

Bots: ${E.BOTS.map((b) => b.id).join(", ")}
Determinism: same seed + same bots = same duel log and same log hash.
`;

function arg(args, name, fallback) {
  const i = args.indexOf("--" + name);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : fallback;
}

function copyTree(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const name of fs.readdirSync(src).sort()) {
    const s = path.join(src, name);
    const d = path.join(dst, name);
    if (fs.statSync(s).isDirectory()) copyTree(s, d);
    else {
      fs.copyFileSync(s, d);
      fs.chmodSync(d, 0o644);
    }
  }
}

function dossierSummary() {
  const showcase = E.runDuel("42", "taktik", "sprint");
  const replayCheck = E.runDuel("42", "taktik", "sprint");
  const board = E.leaderboard("arena", 10);
  const cmp = E.compareVersions(
    "taktik-v1", "taktik",
    ["sprint", "marge", "zufall-fix"],
    ["1", "2", "3", "4", "5"]
  );
  return {
    title: "BotArena: a replayable duel arena for autonomous bots",
    summary:
      "Static browser app where autonomous bot strategies duel in sealed-bid " +
      "delivery-order auctions: 30 orders, 24 capacity, cost 3/unit, lowest " +
      "valid bid wins, seats swapped for leg 2. Deterministic seeds, full " +
      "per-order logs with reasons, replay, round-robin leaderboard and " +
      "version comparison on identical tasks.",
    howToOpen: "Open game/index.html in desktop Chrome. No build step, no network.",
    screens: [
      "Arena / live duel: pick bot A, bot B and a seed; play, pause, step forward and back order by order with bids, winner, capacity and running score visible.",
      "Replay: open any finished duel from its seed, step through every order, read why each order was won or lost; seed and short log hash shown.",
      "Leaderboard: round-robin of all built-in bots (each pair, both seat orders) with wins, draws, losses, league points (3/1/0) and average score.",
      "Version comparison: version X vs version Y against the same three opponents on the same seeds, with the score difference and every order whose result changed.",
      "Developer page: the bot interface (bid(state) -> integer bid or null), how to add a bot, JSON export and import of a full duel log.",
    ],
    rules: {
      ordersPerDuel: E.ORDERS_PER_DUEL,
      orderSize: "1..5 capacity units",
      priceCeiling: "8..28 points",
      startCapacity: E.START_CAPACITY,
      costPerUnit: E.COST_PER_UNIT,
      validBid: "integer, above cost, at most the ceiling, enough capacity left",
      winner: "lowest valid bid; equal bids decided by fixed seat priority",
      profit: "winner earns bid - cost and spends the capacity",
      legs: "the same 30 orders are played twice with seats swapped; higher total wins, equal totals draw",
    },
    bots: E.BOTS.map((b) => ({
      id: b.id, name: b.name + " " + b.version,
      tagline: b.tagline, leaderboard: !b.hidden,
    })),
    determinism: {
      statement: "Same seed and same two bots always produce exactly the same duel log.",
      showcaseSeed: showcase.seed,
      showcaseBots: showcase.bots,
      showcaseTotals: showcase.totals,
      showcaseWinner: showcase.winner,
      logHash: showcase.hash,
      shortHash: showcase.shortHash,
      rerunHashMatches: replayCheck.hash === showcase.hash,
    },
    leaderboardSample: {
      baseSeed: board.baseSeed, duelsPerPair: board.seedsPerPair,
      rows: board.rows,
    },
    versionComparisonSample: {
      x: cmp.x, y: cmp.y, opponents: cmp.opponents, seeds: cmp.seeds,
      scoreDelta: cmp.scoreDelta,
      changedOrderCount: cmp.changedOrders.length,
      changedOrdersPreview: cmp.changedOrders.slice(0, 10),
    },
    screenshots: [
      "screenshots/01-live-duel.png",
      "screenshots/02-replay.png",
      "screenshots/03-leaderboard.png",
      "screenshots/04-version-comparison.png",
    ],
    files: [
      "game/index.html — the app (all five screens)",
      "game/engine.js — rules, bots, determinism; shared by app, CLI and tests",
      "main.ts — this entrypoint: builds /output and provides the CLI",
      "test/selftest.mjs — deterministic self-tests",
      "README.md — how to open, bot interface, how to add a bot",
      "LICENSE — MIT",
    ],
  };
}

// The scorer's own caps (reference/gate.json), as in the kit starter.
const caps = {
  text_max_bytes: 163840,
  screenshots: { max: 4, max_bytes: 262144 },
  game_max_files: 993,
  game_max_bytes: 50331648,
  game_path_max_bytes: 1000,
};

function build(outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  copyTree(path.join(here, "game"), path.join(outDir, "game"));
  copyTree(path.join(here, "screenshots"), path.join(outDir, "screenshots"));
  // dossier.json is written by the vendored make.fun library so the gate's
  // rebuild matches byte for byte. dossierSummary() above documents the
  // entry for humans; the library derives the scored dossier from the tree.
  void dossierSummary;
  const dossierPath = path.join(outDir, "dossier.json");
  fs.writeFileSync(dossierPath, buildDossier(outDir, caps));
  fs.chmodSync(dossierPath, 0o644);
  console.log("BotArena built into " + outDir);
  console.log("  game/index.html (+ engine.js), screenshots/, dossier.json");
}

function printTable(rows) {
  const head = ["#", "Bot", "P", "W", "D", "L", "Pts", "Avg", "Win%"];
  const body = rows.map((r, i) => [
    String(i + 1), r.name, String(r.played), String(r.wins), String(r.draws),
    String(r.losses), String(r.points), String(r.avgScore), String(r.winRate),
  ]);
  const widths = head.map((h, c) =>
    Math.max(h.length, ...body.map((row) => row[c].length)));
  const fmt = (row) =>
    row.map((v, c) => (c === 1 ? v.padEnd(widths[c]) : v.padStart(widths[c]))).join("  ");
  console.log(fmt(head));
  console.log(widths.map((w) => "-".repeat(w)).join("  "));
  body.forEach((row) => console.log(fmt(row)));
}

function main(argv) {
  const cmd = argv[0];
  if (cmd === "--help" || cmd === "-h" || cmd === "help") {
    console.log(HELP);
    return;
  }
  if (cmd === "bots") {
    for (const b of E.BOTS) console.log(`${b.id}\t${b.name} ${b.version}\t${b.tagline}`);
    return;
  }
  if (cmd === "duel") {
    const seed = arg(argv, "seed", "42");
    const a = arg(argv, "a", "taktik");
    const b = arg(argv, "b", "sprint");
    const duel = E.runDuel(seed, a, b);
    const out = arg(argv, "out", null);
    if (out) {
      fs.writeFileSync(out, JSON.stringify(duel, null, 2) + "\n");
      console.log(
        `${duel.botNames[a]} ${duel.totals[a]} : ${duel.totals[b]} ${duel.botNames[b]} ` +
        `(seed ${duel.seed}, log hash ${duel.shortHash}) -> ${out}`);
    } else {
      console.log(JSON.stringify(duel, null, 2));
    }
    return;
  }
  if (cmd === "leaderboard") {
    const board = E.leaderboard(arg(argv, "seed", "arena"),
      Number(arg(argv, "per-pair", "10")));
    printTable(board.rows);
    console.log(JSON.stringify(board, null, 2));
    return;
  }
  if (cmd === "compare") {
    const x = arg(argv, "x", "taktik-v1");
    const y = arg(argv, "y", "taktik");
    const seeds = arg(argv, "seeds", "1,2,3,4,5").split(",").map((s) => s.trim()).filter(Boolean);
    const opponents = ["sprint", "marge", "zufall-fix"].filter((id) => id !== x && id !== y);
    // Keep exactly three opponents even if X or Y is one of the defaults.
    for (const b of E.publicBots()) {
      if (opponents.length >= 3) break;
      if (b.id !== x && b.id !== y && !opponents.includes(b.id)) opponents.push(b.id);
    }
    const cmp = E.compareVersions(x, y, opponents, seeds);
    console.log(JSON.stringify(cmp, null, 2));
    return;
  }
  if (cmd === undefined || cmd === "--out") {
    build(arg(argv, "out", process.env.MAKEFUN_OUTPUT_DIR ?? "/output"));
    return;
  }
  console.error("Unknown command: " + cmd + "\n");
  console.error(HELP);
  process.exitCode = 2;
}

main(process.argv.slice(2));
