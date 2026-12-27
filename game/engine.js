/*
 * BotArena engine — sealed-bid delivery-order duels.
 * Zero dependencies. Runs in the browser (window.BotArena) and in Node
 * (module.exports), so the app, the CLI in main.ts and the tests all share
 * exactly one implementation of the rules.
 *
 * Rules (from the bounty brief):
 *   - A duel has exactly 30 delivery orders. Each order needs 1..5 capacity
 *     units and pays at most 8..28 points (its price ceiling).
 *   - Each bot starts with 24 capacity units. Fulfilling an order costs
 *     3 points per capacity unit.
 *   - On every order both bots see the order size, the price ceiling and
 *     their own remaining capacity. Each submits one hidden integer bid,
 *     or passes (null).
 *   - A bid is valid only if it is above the bot's cost, not above the
 *     ceiling, and the bot has enough capacity left.
 *   - The lowest valid bid wins. Equal bids: fixed seat priority decides
 *     (the bot seated first wins the tie).
 *   - The winner spends the capacity and earns bid - cost.
 *   - Every order sequence is played twice with the seats swapped.
 *     The higher total score wins the duel; equal totals are a draw.
 *   - Determinism: the same seed and the same two bots always produce
 *     exactly the same duel log (and therefore the same log hash).
 */
(function (root, factory) {
  var api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.BotArena = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var ORDERS_PER_DUEL = 30;
  var START_CAPACITY = 24;
  var COST_PER_UNIT = 3;
  var MIN_SIZE = 1, MAX_SIZE = 5;
  var MIN_CEILING = 8, MAX_CEILING = 28;

  /* ---------- deterministic RNG ---------- */

  // Hash any seed (number or string) to a uint32.
  function seedToInt(seed) {
    var s = String(seed);
    var h = 2166136261 >>> 0; // FNV-1a offset basis
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  // mulberry32: small, fast, fully deterministic PRNG.
  function makeRng(seed) {
    var a = seedToInt(seed);
    return function () {
      a = (a + 0x6d2b79f5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // cyrb53 string hash -> stable hex. Used as the duel-log fingerprint.
  function hashString(str) {
    var h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (var i = 0; i < str.length; i++) {
      var ch = str.charCodeAt(i);
      h1 = Math.imul(h1 ^ ch, 2654435761);
      h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    var n = 4294967296 * (2097151 & h2) + (h1 >>> 0);
    return ("0000000000000" + n.toString(16)).slice(-13);
  }

  /* ---------- orders ---------- */

  function generateOrders(seed) {
    var rng = makeRng("orders:" + seed);
    var orders = [];
    for (var i = 0; i < ORDERS_PER_DUEL; i++) {
      var size = MIN_SIZE + Math.floor(rng() * (MAX_SIZE - MIN_SIZE + 1));
      var cost = COST_PER_UNIT * size;
      // Ceiling in [8, 28] and always above cost, so a valid bid exists.
      var lo = Math.max(MIN_CEILING, cost + 1);
      var ceiling = lo + Math.floor(rng() * (MAX_CEILING - lo + 1));
      orders.push({ index: i, size: size, ceiling: ceiling, cost: cost });
    }
    return orders;
  }

  /* ---------- bots ----------
   * Bot interface: a bot is an object { id, name, tagline, bid(state) }.
   * bid(state) returns an integer bid, or null to pass.
   * state = {
   *   orderIndex, ordersLeft (including this one), size, ceiling, cost,
   *   capacityLeft, score, rng  // rng: seeded [0,1) stream, deterministic
   * }
   * The engine validates every bid; an invalid bid counts as a pass and
   * the log records why.
   */

  function clampBid(state, bid) {
    if (bid === null || bid === undefined) return null;
    bid = Math.round(bid);
    if (state.capacityLeft < state.size) return null;
    if (bid <= state.cost) bid = state.cost + 1;
    if (bid > state.ceiling) return null; // no profitable room at this price
    return bid;
  }

  // Profit-margin fraction of the available headroom (ceiling - cost).
  function marginBid(state, frac) {
    var headroom = state.ceiling - state.cost;
    if (headroom < 1) return null;
    return clampBid(state, state.cost + Math.max(1, Math.round(headroom * frac)));
  }

  var BOTS = [
    {
      id: "sprint", name: "Sprint", version: "v1",
      tagline: "Bids low to win volume: takes almost every order at a thin margin.",
      bid: function (s) {
        // Volume, but not suicide: skip bulky orders with thin headroom
        // while there is still plenty of sequence left.
        if (s.size >= 4 && (s.ceiling - s.cost) / s.size < 1.4 && s.ordersLeft > 8) return null;
        return marginBid(s, 0.36);
      }
    },
    {
      id: "marge", name: "Marge", version: "v1",
      tagline: "Bids for margin: only plays when the headroom is fat, and keeps most of it.",
      bid: function (s) {
        if (s.ceiling - s.cost < 6) return null;
        return marginBid(s, 0.72);
      }
    },
    {
      id: "taktik", name: "Taktik", version: "v2",
      tagline: "Adapts to remaining capacity and orders left: spends capacity where it earns most.",
      bid: function (s) {
        // Scarcity: how much capacity we hold vs. what the rest of the
        // sequence is likely to demand (~3 units/order on average).
        var expectedDemand = s.ordersLeft * 3;
        var scarcity = expectedDemand / Math.max(1, s.capacityLeft);
        var headroom = s.ceiling - s.cost;
        var perUnit = headroom / s.size;
        // Skip poor value per unit when capacity is scarce.
        if (scarcity > 1.6 && perUnit < 2.2) return null;
        if (s.capacityLeft < s.size) return null;
        // Late game with capacity to burn: bid to win. Early and scarce:
        // ask for more margin.
        var frac = scarcity > 2 ? 0.55 : scarcity > 1.2 ? 0.38 : 0.22;
        if (s.ordersLeft <= 4 && s.capacityLeft >= s.size) frac = 0.12;
        return marginBid(s, frac);
      }
    },
    {
      id: "taktik-v1", name: "Taktik", version: "v1",
      tagline: "Earlier Taktik: fixed margin, ignores scarcity. Kept for version comparison.",
      hidden: true,
      bid: function (s) { return marginBid(s, 0.45); }
    },
    {
      id: "zufall-fix", name: "Zufall-fix", version: "v1",
      tagline: "Seeded pseudo-random: same seed, same bids — chaos you can replay.",
      bid: function (s) {
        if (s.rng() < 0.18) return null;
        return marginBid(s, 0.25 + s.rng() * 0.55);
      }
    },
    {
      id: "sniper", name: "Sniper", version: "v1",
      tagline: "Waits for small orders with a high ceiling, then undercuts hard.",
      bid: function (s) {
        var perUnit = (s.ceiling - s.cost) / s.size;
        if (s.size > 3 && s.ordersLeft > 6) return null;
        if (perUnit < 3 && s.ordersLeft > 5) return null;
        return marginBid(s, 0.3);
      }
    },
    {
      id: "sparfuchs", name: "Sparfuchs", version: "v1",
      tagline: "Frugal fox: hoards capacity for the best value-per-unit orders.",
      bid: function (s) {
        var perUnit = (s.ceiling - s.cost) / s.size;
        var reserve = s.ordersLeft > 10 ? 8 : s.ordersLeft > 4 ? 4 : 0;
        if (s.capacityLeft - s.size < reserve && perUnit < 4) return null;
        if (perUnit < 1.8 && s.ordersLeft > 3) return null;
        return marginBid(s, 0.5);
      }
    }
  ];

  function botById(id) {
    for (var i = 0; i < BOTS.length; i++) if (BOTS[i].id === id) return BOTS[i];
    return null;
  }
  function publicBots() { return BOTS.filter(function (b) { return !b.hidden; }); }

  /* ---------- duel ---------- */

  function validateBid(bid, state) {
    if (bid === null || bid === undefined) return { valid: false, reason: "pass" };
    if (!Number.isInteger(bid)) return { valid: false, reason: "bid is not an integer" };
    if (state.capacityLeft < state.size) return { valid: false, reason: "not enough capacity" };
    if (bid <= state.cost) return { valid: false, reason: "bid not above cost (" + state.cost + ")" };
    if (bid > state.ceiling) return { valid: false, reason: "bid above ceiling (" + state.ceiling + ")" };
    return { valid: true, reason: "valid" };
  }

  // One leg: botFirst is seated first (wins ties), botSecond seated second.
  function playLeg(seed, leg, orders, botFirst, botSecond, ids) {
    var cap = {}, score = {}, rngs = {};
    [botFirst, botSecond].forEach(function (b) {
      cap[b.id] = START_CAPACITY; score[b.id] = 0;
      rngs[b.id] = makeRng("bot:" + seed + ":leg" + leg + ":" + b.id);
    });
    var entries = [];
    orders.forEach(function (order) {
      var bids = {}, checks = {};
      [botFirst, botSecond].forEach(function (b) {
        var state = {
          orderIndex: order.index,
          ordersLeft: ORDERS_PER_DUEL - order.index,
          size: order.size, ceiling: order.ceiling, cost: order.cost,
          capacityLeft: cap[b.id], score: score[b.id], rng: rngs[b.id]
        };
        var bid = null;
        try { bid = b.bid(state); } catch (e) { bid = null; }
        bids[b.id] = (bid === undefined ? null : bid);
        checks[b.id] = validateBid(bids[b.id], state);
      });
      var f = botFirst.id, s = botSecond.id;
      var winner = null, reason;
      if (checks[f].valid && checks[s].valid) {
        if (bids[f] < bids[s]) { winner = f; reason = botFirst.name + " bid lower (" + bids[f] + " < " + bids[s] + ")"; }
        else if (bids[s] < bids[f]) { winner = s; reason = botSecond.name + " bid lower (" + bids[s] + " < " + bids[f] + ")"; }
        else { winner = f; reason = "equal bids (" + bids[f] + ") — seat priority: " + botFirst.name + " seated first"; }
      } else if (checks[f].valid) {
        winner = f; reason = "only valid bid (" + botSecond.name + ": " + checks[s].reason + ")";
      } else if (checks[s].valid) {
        winner = s; reason = "only valid bid (" + botFirst.name + ": " + checks[f].reason + ")";
      } else {
        reason = "no valid bid (" + botFirst.name + ": " + checks[f].reason + "; " + botSecond.name + ": " + checks[s].reason + ")";
      }
      var profit = 0;
      if (winner) {
        profit = bids[winner] - order.cost;
        cap[winner] -= order.size;
        score[winner] += profit;
      }
      entries.push({
        leg: leg, index: order.index, size: order.size,
        ceiling: order.ceiling, cost: order.cost,
        seatFirst: f,
        bids: pick(bids, ids), valid: pickValid(checks, ids),
        winner: winner, reason: reason, profit: profit,
        capacityAfter: pick(cap, ids), scoreAfter: pick(score, ids)
      });
    });
    return { entries: entries, score: pick(score, ids), capacityLeft: pick(cap, ids) };
  }
  function pick(obj, ids) { var o = {}; ids.forEach(function (id) { o[id] = obj[id]; }); return o; }
  function pickValid(checks, ids) { var o = {}; ids.forEach(function (id) { o[id] = checks[id].valid; }); return o; }

  function runDuel(seed, botAId, botBId) {
    var a = botById(botAId), b = botById(botBId);
    if (!a) throw new Error("unknown bot: " + botAId);
    if (!b) throw new Error("unknown bot: " + botBId);
    if (a.id === b.id) throw new Error("a duel needs two different bots");
    var orders = generateOrders(seed);
    var ids = [a.id, b.id];
    var leg1 = playLeg(seed, 1, orders, a, b, ids); // A seated first
    var leg2 = playLeg(seed, 2, orders, b, a, ids); // seats swapped
    var totals = {};
    ids.forEach(function (id) { totals[id] = leg1.score[id] + leg2.score[id]; });
    var winner = totals[a.id] > totals[b.id] ? a.id
      : totals[b.id] > totals[a.id] ? b.id : null;
    var log = {
      game: "BotArena", version: 1, seed: String(seed),
      bots: ids.slice(),
      botNames: { }, orders: orders,
      legs: [leg1, leg2], totals: totals, winner: winner,
      rules: {
        ordersPerDuel: ORDERS_PER_DUEL, startCapacity: START_CAPACITY,
        costPerUnit: COST_PER_UNIT
      }
    };
    log.botNames[a.id] = a.name + " " + a.version;
    log.botNames[b.id] = b.name + " " + b.version;
    log.hash = hashString(canonical(log));
    log.shortHash = log.hash.slice(0, 8);
    return log;
  }

  // Canonical JSON (stable key order) so hashes match across runs/machines.
  function canonical(value) {
    if (value === null || typeof value !== "object") return JSON.stringify(value);
    if (Array.isArray(value)) return "[" + value.map(canonical).join(",") + "]";
    var keys = Object.keys(value).filter(function (k) { return k !== "hash" && k !== "shortHash"; }).sort();
    return "{" + keys.map(function (k) { return JSON.stringify(k) + ":" + canonical(value[k]); }).join(",") + "}";
  }

  /* ---------- leaderboard ---------- */

  // Round-robin: every pair of public bots, `seeds` duels per pair.
  // Each duel already plays both seat orders (two legs).
  function leaderboard(baseSeed, seedsPerPair) {
    var bots = publicBots();
    var table = {};
    bots.forEach(function (b) {
      table[b.id] = { id: b.id, name: b.name + " " + b.version, played: 0, wins: 0, draws: 0, losses: 0, points: 0, scoreFor: 0, scoreAgainst: 0 };
    });
    var matches = [];
    for (var i = 0; i < bots.length; i++) {
      for (var j = i + 1; j < bots.length; j++) {
        for (var k = 0; k < seedsPerPair; k++) {
          var seed = String(baseSeed) + "-" + (k + 1);
          var duel = runDuel(seed, bots[i].id, bots[j].id);
          matches.push({ seed: seed, a: bots[i].id, b: bots[j].id, totals: duel.totals, winner: duel.winner, hash: duel.shortHash });
          [bots[i].id, bots[j].id].forEach(function (id) {
            var other = id === bots[i].id ? bots[j].id : bots[i].id;
            var row = table[id];
            row.played++;
            row.scoreFor += duel.totals[id];
            row.scoreAgainst += duel.totals[other];
            if (duel.winner === id) { row.wins++; row.points += 3; }
            else if (duel.winner === null) { row.draws++; row.points += 1; }
            else row.losses++;
          });
        }
      }
    }
    var rows = Object.keys(table).map(function (id) {
      var r = table[id];
      r.avgScore = r.played ? Math.round((r.scoreFor / r.played) * 100) / 100 : 0;
      r.winRate = r.played ? Math.round((r.wins / r.played) * 1000) / 10 : 0;
      return r;
    }).sort(function (x, y) {
      return y.points - x.points || y.avgScore - x.avgScore || (x.id < y.id ? -1 : 1);
    });
    return { baseSeed: String(baseSeed), seedsPerPair: seedsPerPair, rows: rows, matches: matches };
  }

  /* ---------- version comparison ---------- */

  // Run version X and version Y against the same opponents on the same
  // seeds; report the score difference and every order whose outcome
  // (winner side or challenger profit) changed.
  function compareVersions(idX, idY, opponentIds, seeds) {
    function runSide(challengerId) {
      var perOpponent = [], totalFor = 0, totalAgainst = 0, wins = 0, draws = 0, losses = 0, duels = [];
      opponentIds.forEach(function (oppId) {
        var oppFor = 0, oppAgainst = 0;
        seeds.forEach(function (seed) {
          var duel = runDuel(seed, challengerId, oppId);
          duels.push(duel);
          oppFor += duel.totals[challengerId];
          oppAgainst += duel.totals[oppId];
          if (duel.winner === challengerId) wins++;
          else if (duel.winner === null) draws++;
          else losses++;
        });
        perOpponent.push({ opponent: oppId, scoreFor: oppFor, scoreAgainst: oppAgainst, diff: oppFor - oppAgainst });
        totalFor += oppFor; totalAgainst += oppAgainst;
      });
      return { id: challengerId, perOpponent: perOpponent, totalFor: totalFor, totalAgainst: totalAgainst, diff: totalFor - totalAgainst, wins: wins, draws: draws, losses: losses, duels: duels };
    }
    var x = runSide(idX), y = runSide(idY);
    var changed = [];
    x.duels.forEach(function (dx, di) {
      var dy = y.duels[di];
      dx.legs.forEach(function (legX, li) {
        legX.entries.forEach(function (ex, ei) {
          var ey = dy.legs[li].entries[ei];
          var sideX = ex.winner === null ? "none" : ex.winner === idX ? "challenger" : "opponent";
          var sideY = ey.winner === null ? "none" : ey.winner === idY ? "challenger" : "opponent";
          var profitX = sideX === "challenger" ? ex.profit : 0;
          var profitY = sideY === "challenger" ? ey.profit : 0;
          if (sideX !== sideY || profitX !== profitY) {
            changed.push({
              opponent: dx.bots[1], seed: dx.seed, leg: ex.leg, index: ex.index,
              size: ex.size, ceiling: ex.ceiling,
              x: { bid: ex.bids[idX], outcome: sideX, profit: profitX },
              y: { bid: ey.bids[idY], outcome: sideY, profit: profitY }
            });
          }
        });
      });
    });
    function strip(side) {
      var copy = {}; Object.keys(side).forEach(function (k) { if (k !== "duels") copy[k] = side[k]; });
      return copy;
    }
    return {
      x: strip(x), y: strip(y), opponents: opponentIds.slice(), seeds: seeds.slice(),
      scoreDelta: y.diff - x.diff, changedOrders: changed
    };
  }

  return {
    ORDERS_PER_DUEL: ORDERS_PER_DUEL, START_CAPACITY: START_CAPACITY,
    COST_PER_UNIT: COST_PER_UNIT,
    makeRng: makeRng, seedToInt: seedToInt, hashString: hashString,
    generateOrders: generateOrders, BOTS: BOTS, botById: botById,
    publicBots: publicBots, validateBid: validateBid, runDuel: runDuel,
    leaderboard: leaderboard, compareVersions: compareVersions, canonical: canonical
  };
});
