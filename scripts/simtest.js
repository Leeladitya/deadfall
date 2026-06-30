'use strict';
// DEADFALL // scripts/simtest.js
// Headless physics/combat check. Drives the authoritative Game class directly
// (no sockets) to verify movement, one-way platforms, hitscan + cover, and
// terminal capture. Fast deterministic proof of the core rules.

const { Game, constants, DT } = require('../server/game');
const C = constants;

let passed = 0, failed = 0;
function check(cond, label) {
  if (cond) { passed += 1; console.log(`  ok   ${label}`); }
  else { failed += 1; console.log(`  FAIL ${label}`); }
}
function tick(g, n) { for (let i = 0; i < n; i++) g.step(DT); }

// Build a live game with two opposing players admitted and movement unlocked.
function liveGame(arenaId) {
  const g = new Game();
  if (arenaId) g.setArena(arenaId);
  g.addToLobby('P1'); g.assign('P1', 'PHANTOM');
  g.addToLobby('S1'); g.assign('S1', 'SPECTER');
  g.startSession();
  g.admitAll();          // -> warmup
  g.resume();            // explicit unpause (sacred gate)
  return g;
}

console.log('DEADFALL simtest (headless physics)');

// --- movement gate is the only thing that lets physics run ----------------
(() => {
  const g = new Game();
  g.addToLobby('P1'); g.assign('P1', 'PHANTOM');
  g.startSession(); g.admitAll();
  const p = g.players.get('P1');
  const x0 = p.x;
  g.setInput('P1', { right: true });
  tick(g, 30);
  check(p.x === x0, 'frozen while paused: no movement even with input held');
  g.resume();
  tick(g, 30);
  check(p.x > x0, 'moves right once explicitly resumed');
})();

// --- horizontal movement + bounds -----------------------------------------
(() => {
  const g = liveGame(1);
  const p = g.players.get('P1');
  const x0 = p.x;
  g.setInput('P1', { right: true });
  tick(g, 30);
  check(p.x > x0, 'holding right increases x');
  g.setInput('P1', { right: false, left: true });
  tick(g, 120);
  check(p.x >= 0, 'cannot walk past left wall (x>=0)');
})();

// --- gravity + jump + return to floor -------------------------------------
(() => {
  const g = liveGame(1);
  const p = g.players.get('P1');
  const floorTop = g.geo.arena.floorY - C.PLAYER_H;
  check(Math.abs(p.y - floorTop) < 1.5, 'spawns resting on the floor');
  tick(g, 5); // settle: continuous sim grounds the player before any jump
  check(p.onGround === true, 'player registers grounded after settling');
  g.setInput('P1', { jump: true });
  g.step(DT);
  g.setInput('P1', { jump: false });
  tick(g, 6);
  check(p.y < floorTop - 10, 'jump lifts player off the floor');
  tick(g, 120);
  check(Math.abs(p.y - floorTop) < 2, 'gravity returns player to the floor (no flight)');
})();

// --- one-way platform: land from above, pass through from below -----------
(() => {
  const g = liveGame(2); // STACKS has platforms
  const plat = g.geo.platforms[0];
  const p = g.players.get('P1');
  // Place player above the platform, descending.
  p.x = plat.x + 40; p.y = plat.y - C.PLAYER_H - 60; p.vy = 100; p.onGround = false;
  g.setInput('P1', {});
  tick(g, 60);
  check(Math.abs((p.y + C.PLAYER_H) - plat.y) < 2, 'descending player LANDS on one-way platform top');

  // Place player just below platform, moving up hard: must pass through, not snap.
  p.x = plat.x + 40; p.y = plat.y + 8; p.vy = -600; p.onGround = false;
  g.setInput('P1', { jump: false });
  tick(g, 12);
  check(p.y < plat.y - 8, 'rising player passes UP THROUGH the platform (not blocked)');
})();

// --- hitscan: hits enemy in range, cover blocks ---------------------------
(() => {
  const g = liveGame(1);
  const a = g.players.get('P1');
  const b = g.players.get('S1');
  // Put them on a clear line, no shelter between (away from baseline shelters).
  a.x = 200; a.y = g.geo.arena.floorY - C.PLAYER_H;
  b.x = 360; b.y = g.geo.arena.floorY - C.PLAYER_H;
  a.aim = 0; // straight right toward b
  const hp0 = b.hp;
  g.setInput('P1', { fire: true });
  g.step(DT);
  check(b.hp < hp0, 'hitscan toward enemy in LOS reduces enemy hp');
  check(g.recentShots.length >= 1 && g.recentShots[0].hit === true, 'shot event recorded with hit=true');

  // Now block with a shelter directly between them.
  b.hp = C.MAX_HP;
  g.recentShots.length = 0;
  g.geo.shelters = [{ x: 280, y: g.geo.arena.floorY - 120, w: 40, h: 120 }];
  a.lastShotAt = -999;
  g.setInput('P1', { fire: true });
  g.step(DT);
  check(b.hp === C.MAX_HP, 'cover between shooter and target BLOCKS the shot');
})();

// --- kill + respawn --------------------------------------------------------
(() => {
  const g = liveGame(1);
  const a = g.players.get('P1');
  const b = g.players.get('S1');
  a.x = 200; a.y = g.geo.arena.floorY - C.PLAYER_H; a.aim = 0;
  b.x = 360; b.y = g.geo.arena.floorY - C.PLAYER_H; b.hp = C.MAX_HP;
  g.geo.shelters = [];
  let guard = 0;
  while (b.alive && guard < 600) { a.lastShotAt = -999; g.setInput('P1', { fire: true }); g.step(DT); guard++; }
  check(!b.alive, 'sustained fire eventually kills the enemy');
  check(a.kills >= 1, 'killer credited with a kill');
  check(g.recentKills.length >= 1, 'kill event recorded');
})();

// --- terminal capture ------------------------------------------------------
(() => {
  const g = liveGame(1);
  const a = g.players.get('P1');
  const term = g.terminals[0];
  g.players.delete('S1'); // remove the contesting enemy
  a.x = term.x; a.y = term.y;
  g.setInput('P1', {});
  check(term.owner === null, 'terminal starts unowned');
  tick(g, 60 * 6); // ~6s standing on it
  check(term.cap > 0, 'standing on terminal pushes capture toward PHANTOM');
  check(term.owner === 'PHANTOM', 'terminal flips to PHANTOM ownership');
})();

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
