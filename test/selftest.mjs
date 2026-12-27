// BotArena self-tests. Run: node test/selftest.mjs
// Exits non-zero on the first failed check; prints one line per check.
import { createRequire } from "node:module";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, "..");
const E = require(path.join(root, "game", "engine.js"));

let passed = 0;
function check(name, cond, detail = "") {
  if (!cond) {
    console.error(`FAIL ${name} ${detail}`);
    process.exit(1);
  }
  passed++;
  console.log(`ok   ${name}${detail ? " — " + detail : ""}`);
}

// Rules shape
const orders = E.generateOrders("42");
check("30 orders", orders.length === 30);
check("order sizes 1..5, ceilings 8..28, ceiling above cost",
  orders.every((o) => o.size >= 1 && o.size <= 5 && o.ceiling >= 8 &&
    o.ceiling <= 28 && o.ceiling > o.cost && o.cost === 3 * o.size));

// Determinism: same seed + bots -> identical log and hash
const d1 = E.runDuel("42", "taktik", "sprint");
const d2 = E.runDuel("42", "taktik", "sprint");
check("same seed, same hash", d1.hash === d2.hash, d1.hash);
check("same seed, byte-identical log",
  E.canonical(d1) === E.canonical(d2));
const d3 = E.runDuel("43", "taktik", "sprint");
check("different seed, different log", d3.hash !== d1.hash, d3.hash);

// Log completeness: 2 legs x 30 orders, seats swapped
check("two legs of 30 entries",
  d1.legs.length === 2 && d1.legs.every((l) => l.entries.length === 30));
check("seats swapped in leg 2",
  d1.legs[0].entries[0].seatFirst === "taktik" &&
  d1.legs[1].entries[0].seatFirst === "sprint");
check("same order sequence in both legs",
  d1.legs[0].entries.every((e, i) =>
    e.size === d1.legs[1].entries[i].size &&
    e.ceiling === d1.legs[1].entries[i].ceiling));
check("every entry has bids, winner, reason, capacity and score",
  d1.legs.flatMap((l) => l.entries).every((e) =>
    "taktik" in e.bids && "sprint" in e.bids && "winner" in e &&
    typeof e.reason === "string" && e.reason.length > 0 &&
    e.capacityAfter.taktik >= 0 && e.capacityAfter.sprint >= 0));
check("totals are the sum of leg scores",
  d1.totals.taktik === d1.legs[0].score.taktik + d1.legs[1].score.taktik &&
  d1.totals.sprint === d1.legs[0].score.sprint + d1.legs[1].score.sprint);
check("winner matches totals",
  (d1.totals.taktik > d1.totals.sprint && d1.winner === "taktik") ||
  (d1.totals.sprint > d1.totals.taktik && d1.winner === "sprint") ||
  (d1.totals.taktik === d1.totals.sprint && d1.winner === null),
  `${d1.totals.taktik} : ${d1.totals.sprint}`);

// Bid validation rules
const st = { capacityLeft: 24, size: 2, cost: 6, ceiling: 20 };
check("bid at cost is invalid", !E.validateBid(6, st).valid);
check("bid above ceiling is invalid", !E.validateBid(21, st).valid);
check("bid without capacity is invalid",
  !E.validateBid(10, { ...st, capacityLeft: 1 }).valid);
check("legal bid is valid", E.validateBid(10, st).valid);
check("pass is not a valid bid", !E.validateBid(null, st).valid);

// All built-in bots duel deterministically (incl. seeded Zufall-fix)
for (const b of E.publicBots()) {
  if (b.id === "taktik") continue;
  const x = E.runDuel("seed-7", "taktik", b.id);
  const y = E.runDuel("seed-7", "taktik", b.id);
  check(`deterministic vs ${b.id}`, x.hash === y.hash, x.shortHash);
}
check("at least four public bots", E.publicBots().length >= 4,
  E.publicBots().map((b) => b.id).join(", "));

// Leaderboard: complete, points arithmetic, sorted
const lb = E.leaderboard("arena", 10);
check("leaderboard has every public bot", lb.rows.length === E.publicBots().length);
check("leaderboard points = 3W + D",
  lb.rows.every((r) => r.points === 3 * r.wins + r.draws));
check("leaderboard played = W + D + L",
  lb.rows.every((r) => r.played === r.wins + r.draws + r.losses));
check("leaderboard sorted by points then avg score",
  lb.rows.every((r, i) => i === 0 ||
    lb.rows[i - 1].points > r.points ||
    (lb.rows[i - 1].points === r.points && lb.rows[i - 1].avgScore >= r.avgScore)));
check("leaderboard is deterministic",
  E.canonical(E.leaderboard("arena", 10).rows) === E.canonical(lb.rows));

// Version comparison
const cmp = E.compareVersions("taktik-v1", "taktik",
  ["sprint", "marge", "zufall-fix"], ["1", "2", "3", "4", "5"]);
check("compare covers 3 opponents x 5 seeds per version",
  cmp.x.perOpponent.length === 3 && cmp.y.perOpponent.length === 3);
check("compare delta = Y diff - X diff",
  cmp.scoreDelta === cmp.y.diff - cmp.x.diff, String(cmp.scoreDelta));
check("compare lists changed orders", cmp.changedOrders.length > 0,
  cmp.changedOrders.length + " changed");

// Export/import round-trip (what the Developer screen does)
const exported = JSON.stringify(d1);
const imported = JSON.parse(exported);
check("export/import preserves hash",
  E.hashString(E.canonical(imported)) === d1.hash);

// Deliverable files exist and the app has all five screens
const html = fs.readFileSync(path.join(root, "game", "index.html"), "utf8");
for (const screen of ["arena", "replay", "leaderboard", "compare", "developer"]) {
  check(`app has ${screen} screen`, html.includes(`id="screen-${screen}"`));
}
check("app makes no network requests",
  !/https?:\/\//.test(html.replace(/<!--[\s\S]*?-->/g, "")));
for (const f of ["main.ts", "README.md", "LICENSE",
  "screenshots/01-live-duel.png", "screenshots/02-replay.png",
  "screenshots/03-leaderboard.png", "screenshots/04-version-comparison.png"]) {
  const p = path.join(root, f);
  check(`file exists: ${f}`, fs.existsSync(p) && fs.statSync(p).size > 0,
    fs.existsSync(p) ? fs.statSync(p).size + " bytes" : "missing");
}

console.log(`\nAll ${passed} checks passed.`);
