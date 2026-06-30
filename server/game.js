'use strict';
// DEADFALL // game.js
// AUTHORITATIVE SIMULATION. Single source of truth. Clients send input intent
// only; the server moves everything. 60 Hz sim, 30 Hz broadcast (driven by
// index.js).
//
// LOCKED DESIGN RULES honoured here:
//  - Identical operatives. No roles/powers/weapon variety. Every player is the
//    same: same hp, same gun, same speed.
//  - No flight. Vertical play is one-way platforms only (jump up through, land
//    on top when descending). Implemented in _move().
//  - The movement gate is sacred. `paused` starts true at boot and only changes
//    via explicit operator action. There is NO player-count auto-unpause.
//    movementAllowed() is the single chokepoint.

// ------------------------------------------------------------------ tunables
const TICK_HZ = 60;
const DT = 1 / TICK_HZ;

const GRAVITY = 2200;       // px/s^2
const MOVE_SPEED = 270;     // px/s
const JUMP_V = 760;         // px/s (one-way-platform reachable, never flight)
const PLAYER_W = 24;
const PLAYER_H = 36;
const MAX_HP = 100;
const FIRE_COOLDOWN = 0.16; // s between shots (identical for all)
const SHOT_RANGE = 1000;    // px
const SHOT_DMG = 20;
const RESPAWN_TIME = 3.0;   // s
const CAP_RADIUS = 100;     // px capture radius around a terminal
const CAP_RATE = 34;        // cap points / s at net +1 presence (0..100 scale)
const ROUND_TIME = 180;     // s per round
const COUNTDOWN_TIME = 3;   // s freeze at round start
const SCORE_TARGET = 600;   // hold-seconds to win outright
const ZONE_RADIUS = 170;    // px red-zone blast radius
const ZONE_DMG = 34;        // damage per bomb detonation in radius
const ZONE_BOMB_EVERY = 0.55; // s between bomb spawns while zone active
const ZONE_BOMB_FALL = 520; // px/s bomb fall speed

const TEAMS = ['PHANTOM', 'SPECTER'];
const OPERATOR_KEY = process.env.DEADFALL_KEY || 'deadfall2026';

// ------------------------------------------------------------------- arenas
// All arenas share identical RULES. Geometry differs. Arena 1 BASELINE is the
// clean research baseline — DO NOT ALTER its layout.
//
// Coordinate space: x right, y down. floorY is the top of the ground.
// Platforms are one-way segments {x, y, w}. Shelters {x,y,w,h} block hitscan
// line-of-sight (cover) but not movement. Terminals {id,x,y} are capture points.
function arenaDef(id) {
  if (id === 2) {
    // STACKS — three tiers. B high+exposed center, A/C on mid ledges.
    const W = 2200, H = 720, floorY = 660;
    return {
      arenaId: 2, name: 'STACKS',
      arena: { w: W, h: H, floorY },
      spawns: { PHANTOM: [{ x: 120, y: floorY - PLAYER_H }, { x: 220, y: floorY - PLAYER_H }],
                SPECTER: [{ x: W - 144, y: floorY - PLAYER_H }, { x: W - 244, y: floorY - PLAYER_H }] },
      platforms: [
        { x: 360, y: 520, w: 360 },   // low-left ledge
        { x: 1480, y: 520, w: 360 },  // low-right ledge
        { x: 760, y: 400, w: 320 },   // mid-left
        { x: 1120, y: 400, w: 320 },  // mid-right
        { x: 940, y: 250, w: 320 },   // top center (under B)
      ],
      terminals: [
        { id: 'A', x: 540, y: 520 - PLAYER_H },    // on low-left ledge
        { id: 'B', x: 1100, y: 250 - PLAYER_H },   // high center, exposed
        { id: 'C', x: 1660, y: 520 - PLAYER_H },   // on low-right ledge
      ],
      shelters: [
        { x: 600, y: floorY - 90, w: 70, h: 90 },
        { x: 1530, y: floorY - 90, w: 70, h: 90 },
      ],
    };
  }
  if (id === 3) {
    // TRENCHES — central high bridge (B), flank perches (A/C), two nests,
    // shelter tunnel under the bridge.
    const W = 2400, H = 760, floorY = 700;
    return {
      arenaId: 3, name: 'TRENCHES',
      arena: { w: W, h: H, floorY },
      spawns: { PHANTOM: [{ x: 120, y: floorY - PLAYER_H }, { x: 220, y: floorY - PLAYER_H }],
                SPECTER: [{ x: W - 144, y: floorY - PLAYER_H }, { x: W - 244, y: floorY - PLAYER_H }] },
      platforms: [
        { x: 300, y: 470, w: 300 },    // left flank perch
        { x: 1800, y: 470, w: 300 },   // right flank perch
        { x: 820, y: 320, w: 760 },    // central high bridge (B)
        { x: 560, y: 560, w: 200 },    // left nest step
        { x: 1640, y: 560, w: 200 },   // right nest step
      ],
      terminals: [
        { id: 'A', x: 420, y: 470 - PLAYER_H },    // left perch
        { id: 'B', x: 1170, y: 320 - PLAYER_H },   // center bridge
        { id: 'C', x: 1950, y: 470 - PLAYER_H },   // right perch
      ],
      shelters: [
        { x: 1080, y: floorY - 110, w: 90, h: 110 },   // tunnel pillars under bridge
        { x: 1230, y: floorY - 110, w: 90, h: 110 },
        { x: 660, y: floorY - 80, w: 60, h: 80 },
        { x: 1680, y: floorY - 80, w: 60, h: 80 },
      ],
    };
  }
  // BASELINE (id 1) — flat floor, 2 shelters. The clean baseline. DO NOT ALTER.
  const W = 1600, H = 640, floorY = 580;
  return {
    arenaId: 1, name: 'BASELINE',
    arena: { w: W, h: H, floorY },
    spawns: { PHANTOM: [{ x: 120, y: floorY - PLAYER_H }, { x: 220, y: floorY - PLAYER_H }],
              SPECTER: [{ x: W - 144, y: floorY - PLAYER_H }, { x: W - 244, y: floorY - PLAYER_H }] },
    platforms: [],
    terminals: [
      { id: 'A', x: 360, y: floorY - PLAYER_H },
      { id: 'B', x: W / 2 - PLAYER_W / 2, y: floorY - PLAYER_H },
      { id: 'C', x: W - 384, y: floorY - PLAYER_H },
    ],
    shelters: [
      { x: 560, y: floorY - 110, w: 80, h: 110 },
      { x: 960, y: floorY - 110, w: 80, h: 110 },
    ],
  };
}

// ----------------------------------------------------------- math utilities
// Ray vs axis-aligned box (slab method). Returns nearest entry distance t>=0
// along a unit direction, within maxT, or null if no hit.
function rayAABB(ox, oy, dx, dy, bx, by, bw, bh, maxT) {
  let tmin = 0, tmax = maxT;
  // X slab
  if (Math.abs(dx) < 1e-9) {
    if (ox < bx || ox > bx + bw) return null;
  } else {
    let t1 = (bx - ox) / dx;
    let t2 = (bx + bw - ox) / dx;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return null;
  }
  // Y slab
  if (Math.abs(dy) < 1e-9) {
    if (oy < by || oy > by + bh) return null;
  } else {
    let t1 = (by - oy) / dy;
    let t2 = (by + bh - oy) / dy;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    tmin = Math.max(tmin, t1);
    tmax = Math.min(tmax, t2);
    if (tmin > tmax) return null;
  }
  if (tmax < 0) return null;
  return tmin;
}

// ------------------------------------------------------------------- engine
class Game {
  constructor() {
    // phase: boot -> standby -> warmup -> round -> scorecard -> match_end
    this.phase = 'boot';
    this.paused = true;             // SACRED: true at boot, operator-only changes
    this.round = 0;
    this.countdown = 0;             // freeze timer at round start
    this.roundTime = 0;
    this.score = { PHANTOM: 0, SPECTER: 0 };
    this.locked = false;            // mirror of roster lock for snapshots

    this.lobby = new Map();         // opId -> { opId, team, spawned, consented }
    this.players = new Map();       // opId -> arena entity (only when spawned)

    this.recentShots = [];          // drained into each snapshot
    this.recentKills = [];

    this.zone = { active: false, x: 0, y: 0, r: ZONE_RADIUS, bombs: [], _acc: 0 };

    this.config = { friendlyFire: false };

    this.arenaId = 1;
    this._loadArena(1);
  }

  _loadArena(id) {
    const def = arenaDef(id);
    this.arenaId = def.arenaId;
    this.geo = def;
    // Terminal runtime state. cap in [-100,100]; -100 => SPECTER, +100 => PHANTOM.
    this.terminals = def.terminals.map((t) => ({
      id: t.id, x: t.x, y: t.y, owner: null, cap: 0,
    }));
  }

  // -------------------------------------------------- geometry block (frames)
  geometry() {
    return {
      arenaId: this.geo.arenaId,
      name: this.geo.name,
      arena: this.geo.arena,
      spawns: this.geo.spawns,
      terminals: this.geo.terminals.map((t) => ({ id: t.id, x: t.x, y: t.y })),
      shelters: this.geo.shelters,
      platforms: this.geo.platforms,
    };
  }

  // ------------------------------------------------------------ lobby model
  addToLobby(opId) {
    if (!this.lobby.has(opId)) {
      this.lobby.set(opId, { opId, team: null, spawned: false, consented: false });
    }
    return this.lobby.get(opId);
  }

  setConsent(opId) {
    const l = this.lobby.get(opId);
    if (l) l.consented = true;
  }

  hasPlayer(opId) {
    return this.lobby.has(opId);
  }

  removePlayer(opId) {
    this.lobby.delete(opId);
    this.players.delete(opId);
  }

  assign(opId, team) {
    if (!TEAMS.includes(team)) return { ok: false, detail: 'BAD_TEAM' };
    const l = this.lobby.get(opId);
    if (!l) return { ok: false, detail: 'NO_SUCH_OP' };
    l.team = team;
    // If a round/warmup is live and they were already spawned, move their entity.
    const p = this.players.get(opId);
    if (p) { p.team = team; this._respawn(p); }
    return { ok: true };
  }

  unassign(opId) {
    const l = this.lobby.get(opId);
    if (!l) return { ok: false, detail: 'NO_SUCH_OP' };
    l.team = null;
    l.spawned = false;
    this.players.delete(opId);
    return { ok: true };
  }

  kick(opId) {
    this.removePlayer(opId);
    return { ok: true };
  }

  setLocked(v) {
    this.locked = !!v;
    return { ok: true };
  }

  // --------------------------------------------------------- phase controls
  startSession() {
    if (this.phase === 'boot') this.phase = 'standby';
    return { ok: true, detail: this.phase };
  }

  // ADMIT ALL: spawn every ASSIGNED lobby player. Unassigned stay in lobby.
  // Moves standby -> warmup. Does NOT touch `paused` (movement gate is sacred).
  admitAll() {
    let admitted = 0;
    for (const l of this.lobby.values()) {
      if (l.team && !l.spawned) {
        this._spawn(l);
        admitted += 1;
      }
    }
    if (this.phase === 'standby' || this.phase === 'boot') this.phase = 'warmup';
    return { ok: true, detail: `admitted ${admitted}` };
  }

  startRound() {
    // Only from warmup or scorecard.
    if (this.phase !== 'warmup' && this.phase !== 'scorecard') {
      return { ok: false, detail: 'NOT_READY' };
    }
    this.round += 1;
    this.phase = 'round';
    this.countdown = COUNTDOWN_TIME;
    this.roundTime = ROUND_TIME;
    this.score = { PHANTOM: 0, SPECTER: 0 };
    for (const t of this.terminals) { t.owner = null; t.cap = 0; }
    for (const p of this.players.values()) this._respawn(p);
    return { ok: true };
  }

  pause() { this.paused = true; return { ok: true }; }
  resume() { this.paused = false; return { ok: true }; }

  dropZone(x, y) {
    this.zone.active = true;
    this.zone.x = x;
    this.zone.y = y;
    this.zone.r = ZONE_RADIUS;
    this.zone.bombs = [];
    this.zone._acc = 0;
    return { ok: true };
  }

  clearZone() {
    this.zone.active = false;
    this.zone.bombs = [];
    return { ok: true };
  }

  // Arena switching is only allowed OUTSIDE an active round.
  setArena(id) {
    id = Number(id);
    if (![1, 2, 3].includes(id)) return { ok: false, detail: 'BAD_ARENA' };
    if (this.phase === 'round') return { ok: false, detail: 'ROUND_ACTIVE' };
    this._loadArena(id);
    this.clearZone();
    // Re-place any already-spawned players at the new arena's spawns.
    for (const p of this.players.values()) this._respawn(p);
    return { ok: true, detail: `arena ${id}` };
  }

  extendMatch(seconds) {
    const s = Number(seconds) || 60;
    if (this.phase === 'round') this.roundTime += s;
    return { ok: true, detail: `+${s}s` };
  }

  endMatch() {
    this.phase = 'match_end';
    return { ok: true };
  }

  setConfig(cfg) {
    if (cfg && typeof cfg === 'object') {
      if (typeof cfg.friendlyFire === 'boolean') this.config.friendlyFire = cfg.friendlyFire;
    }
    return { ok: true };
  }

  // --------------------------------------------------------- spawn / respawn
  _spawnPoint(team, n) {
    const arr = this.geo.spawns[team] || this.geo.spawns.PHANTOM;
    return arr[n % arr.length];
  }

  _spawn(lobbyEntry) {
    const team = lobbyEntry.team;
    const teamCount = [...this.players.values()].filter((p) => p.team === team).length;
    const sp = this._spawnPoint(team, teamCount);
    const p = {
      opId: lobbyEntry.opId,
      team,
      x: sp.x, y: sp.y,
      vx: 0, vy: 0,
      onGround: false,
      alive: true,
      hp: MAX_HP,
      aim: team === 'PHANTOM' ? 0 : Math.PI, // face inward
      facing: team === 'PHANTOM' ? 1 : -1,
      kills: 0, deaths: 0,
      respawnAt: 0,
      lastShotAt: -1,
      input: { left: false, right: false, jump: false, fire: false, aim: 0 },
    };
    this.players.set(lobbyEntry.opId, p);
    lobbyEntry.spawned = true;
    return p;
  }

  _respawn(p) {
    const teamMates = [...this.players.values()].filter((q) => q.team === p.team);
    const idx = teamMates.indexOf(p);
    const sp = this._spawnPoint(p.team, idx < 0 ? 0 : idx);
    p.x = sp.x; p.y = sp.y;
    p.vx = 0; p.vy = 0;
    p.onGround = false;
    p.alive = true;
    p.hp = MAX_HP;
    p.respawnAt = 0;
    p.aim = p.team === 'PHANTOM' ? 0 : Math.PI;
  }

  // --------------------------------------------------------------- input
  setInput(opId, intent) {
    const p = this.players.get(opId);
    if (!p) return;
    const i = p.input;
    if (typeof intent.left === 'boolean') i.left = intent.left;
    if (typeof intent.right === 'boolean') i.right = intent.right;
    if (typeof intent.jump === 'boolean') i.jump = intent.jump;
    if (typeof intent.fire === 'boolean') i.fire = intent.fire;
    if (typeof intent.aim === 'number' && isFinite(intent.aim)) i.aim = intent.aim;
  }

  // --------------------------------------------------- THE MOVEMENT GATE
  // Movement (and combat) is permitted ONLY when this returns true.
  movementAllowed() {
    if (this.paused !== false) return false; // sacred: explicit unpause only
    if (this.phase === 'warmup') return true;
    if (this.phase === 'round' && this.countdown <= 0) return true;
    return false;
  }

  // ------------------------------------------------------------- main step
  step(dt) {
    dt = dt || DT;
    const now = Date.now() / 1000;

    // Countdown ticks during round even while frozen.
    if (this.phase === 'round' && this.countdown > 0) {
      this.countdown = Math.max(0, this.countdown - dt);
    }

    const live = this.movementAllowed();

    if (live) {
      // Respawns
      for (const p of this.players.values()) {
        if (!p.alive && now >= p.respawnAt) this._respawn(p);
      }
      // Movement
      for (const p of this.players.values()) {
        if (p.alive) this._move(p, dt);
      }
      // Combat (after movement so positions are current)
      for (const p of this.players.values()) {
        if (p.alive && p.input.fire) this._fire(p, now);
      }
      // Terminal capture + scoring
      this._capture(dt);
      if (this.phase === 'round') this._score(dt, now);
      // Red zone
      this._zoneStep(dt, now);

      // Round timer
      if (this.phase === 'round') {
        this.roundTime = Math.max(0, this.roundTime - dt);
        if (this.roundTime <= 0) this._endRound();
      }
    }
  }

  _endRound() {
    this.phase = 'scorecard';
    this.clearZone();
  }

  // --------------------------------------------------------------- movement
  // One-way platform physics: jump UP through a platform; land on TOP when
  // descending. No flight — vertical comes only from jump + gravity.
  _move(p, dt) {
    const i = p.input;
    const floorY = this.geo.arena.floorY;
    const W = this.geo.arena.w;

    // Horizontal
    p.vx = ((i.right ? 1 : 0) - (i.left ? 1 : 0)) * MOVE_SPEED;
    p.x += p.vx * dt;
    if (p.x < 0) p.x = 0;
    if (p.x + PLAYER_W > W) p.x = W - PLAYER_W;
    if (p.vx > 0) p.facing = 1; else if (p.vx < 0) p.facing = -1;

    // Jump (only when grounded — no double jump, no flight)
    if (i.jump && p.onGround) {
      p.vy = -JUMP_V;
      p.onGround = false;
    }

    // Vertical
    p.vy += GRAVITY * dt;
    const feetPrev = p.y + PLAYER_H;
    p.y += p.vy * dt;
    const feetNew = p.y + PLAYER_H;

    p.onGround = false;

    // Ground floor
    if (feetNew >= floorY) {
      p.y = floorY - PLAYER_H;
      p.vy = 0;
      p.onGround = true;
    }

    // One-way platforms: only collide when descending and feet cross the top.
    if (p.vy >= 0) {
      for (const pl of this.geo.platforms) {
        const top = pl.y;
        if (feetPrev <= top + 1 && feetNew >= top &&
            p.x + PLAYER_W > pl.x && p.x < pl.x + pl.w) {
          p.y = top - PLAYER_H;
          p.vy = 0;
          p.onGround = true;
          break;
        }
      }
    }

    // Keep aim from latest input
    p.aim = i.aim;
    p.facing = Math.cos(i.aim) >= 0 ? 1 : -1;
  }

  // --------------------------------------------------------------- combat
  // Hitscan. Identical gun for everyone. Shelters block line of sight (cover).
  _fire(p, now) {
    if (now - p.lastShotAt < FIRE_COOLDOWN) return;
    p.lastShotAt = now;

    const ox = p.x + PLAYER_W / 2;
    const oy = p.y + PLAYER_H * 0.38; // shoulder height
    const dx = Math.cos(p.aim);
    const dy = Math.sin(p.aim);

    let bestT = SHOT_RANGE;
    let target = null;

    // Enemy players
    for (const q of this.players.values()) {
      if (q === p || !q.alive) continue;
      if (q.team === p.team && !this.config.friendlyFire) continue;
      const t = rayAABB(ox, oy, dx, dy, q.x, q.y, PLAYER_W, PLAYER_H, bestT);
      if (t !== null && t < bestT) { bestT = t; target = q; }
    }
    // Shelters can block the shot before it reaches the target (cover).
    for (const s of this.geo.shelters) {
      const t = rayAABB(ox, oy, dx, dy, s.x, s.y, s.w, s.h, bestT);
      if (t !== null && t < bestT) { bestT = t; target = null; } // blocked by cover
    }

    const ex = ox + dx * bestT;
    const ey = oy + dy * bestT;
    const hit = target !== null;

    if (hit) {
      target.hp -= SHOT_DMG;
      if (target.hp <= 0) {
        target.hp = 0;
        target.alive = false;
        target.deaths += 1;
        target.respawnAt = now + RESPAWN_TIME;
        p.kills += 1;
        this.recentKills.push({ killer: p.opId, victim: target.opId, team: p.team, cause: 'shot' });
      }
    }

    this.recentShots.push({
      x1: Math.round(ox), y1: Math.round(oy),
      x2: Math.round(ex), y2: Math.round(ey),
      team: p.team, by: p.opId, target: hit ? target.opId : null,
      hit, dmg: hit ? SHOT_DMG : 0,
    });
  }

  // ------------------------------------------------------- terminal capture
  _capture(dt) {
    for (const t of this.terminals) {
      const cx = t.x + PLAYER_W / 2;
      const cy = t.y + PLAYER_H / 2;
      let ph = 0, sp = 0;
      for (const p of this.players.values()) {
        if (!p.alive) continue;
        const px = p.x + PLAYER_W / 2;
        const py = p.y + PLAYER_H / 2;
        if (Math.hypot(px - cx, py - cy) <= CAP_RADIUS) {
          if (p.team === 'PHANTOM') ph += 1; else sp += 1;
        }
      }
      const net = ph - sp;
      if (net !== 0) {
        const dir = net > 0 ? 1 : -1;
        const mag = Math.min(Math.abs(net), 3); // diminishing returns past 3
        t.cap += dir * CAP_RATE * mag * dt;
        t.cap = Math.max(-100, Math.min(100, t.cap));
        if (t.cap >= 100) t.owner = 'PHANTOM';
        else if (t.cap <= -100) t.owner = 'SPECTER';
      }
    }
  }

  _score(dt, _now) {
    let pCount = 0, sCount = 0;
    for (const t of this.terminals) {
      if (t.owner === 'PHANTOM') pCount += 1;
      else if (t.owner === 'SPECTER') sCount += 1;
    }
    this.score.PHANTOM += pCount * dt;
    this.score.SPECTER += sCount * dt;
    if (this.score.PHANTOM >= SCORE_TARGET || this.score.SPECTER >= SCORE_TARGET) {
      this._endRound();
    }
  }

  // --------------------------------------------------------------- red zone
  _zoneStep(dt, _now) {
    const z = this.zone;
    if (!z.active) return;
    const floorY = this.geo.arena.floorY;
    z._acc += dt;
    if (z._acc >= ZONE_BOMB_EVERY) {
      z._acc = 0;
      const spread = z.r * 0.8;
      z.bombs.push({
        x: z.x + (Math.random() * 2 - 1) * spread,
        y: -20,
        vy: ZONE_BOMB_FALL,
      });
    }
    const surviving = [];
    for (const b of z.bombs) {
      b.y += b.vy * dt;
      let detonate = false;
      if (b.y >= floorY) detonate = true;
      // proximity detonation on a player
      for (const p of this.players.values()) {
        if (!p.alive) continue;
        const px = p.x + PLAYER_W / 2;
        const py = p.y + PLAYER_H / 2;
        if (Math.hypot(px - b.x, py - b.y) <= 26) { detonate = true; break; }
      }
      if (detonate) {
        const now2 = Date.now() / 1000;
        for (const p of this.players.values()) {
          if (!p.alive) continue;
          const px = p.x + PLAYER_W / 2;
          const py = p.y + PLAYER_H / 2;
          if (Math.hypot(px - b.x, py - Math.min(b.y, floorY)) <= ZONE_RADIUS * 0.55) {
            p.hp -= ZONE_DMG;
            if (p.hp <= 0) {
              p.hp = 0; p.alive = false; p.deaths += 1; p.respawnAt = now2 + RESPAWN_TIME;
              this.recentKills.push({ killer: 'ZONE', victim: p.opId, team: 'ZONE', cause: 'zone' });
            }
          }
        }
      } else {
        surviving.push(b);
      }
    }
    z.bombs = surviving;
  }

  // ------------------------------------------------------------- snapshot
  teamCounts() {
    const c = { PHANTOM: 0, SPECTER: 0 };
    for (const l of this.lobby.values()) {
      if (l.team === 'PHANTOM') c.PHANTOM += 1;
      else if (l.team === 'SPECTER') c.SPECTER += 1;
    }
    return c;
  }

  snapshot() {
    const players = [];
    for (const p of this.players.values()) {
      players.push({
        opId: p.opId, team: p.team,
        x: Math.round(p.x), y: Math.round(p.y),
        vx: Math.round(p.vx), vy: Math.round(p.vy),
        alive: p.alive, hp: Math.round(p.hp),
        aim: +p.aim.toFixed(3), facing: p.facing,
        kills: p.kills, deaths: p.deaths,
      });
    }
    const lobby = [];
    for (const l of this.lobby.values()) {
      lobby.push({ opId: l.opId, team: l.team, spawned: l.spawned, consented: l.consented });
    }
    const snap = {
      v: 1, type: 'snapshot',
      meta: {
        phase: this.phase,
        paused: this.paused,
        round: this.round,
        arenaId: this.arenaId,
        countdown: +this.countdown.toFixed(2),
        roundTime: Math.round(this.roundTime),
        score: { PHANTOM: Math.round(this.score.PHANTOM), SPECTER: Math.round(this.score.SPECTER) },
        teamCounts: this.teamCounts(),
        locked: this.locked,
        live: this.movementAllowed(),
        scoreTarget: SCORE_TARGET,
      },
      players,
      lobby,
      terminals: this.terminals.map((t) => ({ id: t.id, x: t.x, y: t.y, owner: t.owner, cap: Math.round(t.cap) })),
      zone: {
        active: this.zone.active, x: Math.round(this.zone.x), y: Math.round(this.zone.y), r: this.zone.r,
        bombs: this.zone.bombs.map((b) => ({ x: Math.round(b.x), y: Math.round(b.y) })),
      },
      kills: this.recentKills.slice(),
      shots: this.recentShots.slice(),
    };
    // Drain transient event buffers each broadcast.
    this.recentShots.length = 0;
    this.recentKills.length = 0;
    return snap;
  }
}

module.exports = {
  Game,
  arenaDef,
  OPERATOR_KEY,
  TICK_HZ,
  DT,
  TEAMS,
  constants: {
    PLAYER_W, PLAYER_H, MAX_HP, MOVE_SPEED, JUMP_V, GRAVITY,
    SHOT_RANGE, SHOT_DMG, FIRE_COOLDOWN, RESPAWN_TIME, CAP_RADIUS,
    ROUND_TIME, COUNTDOWN_TIME, SCORE_TARGET, ZONE_RADIUS,
  },
};
