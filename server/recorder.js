'use strict';
// DEADFALL // recorder.js  — the PARALLAX behavioral instrument (Slice 2)
//
// Records one research log per SIGNAL (match) as newline-delimited JSON (JSONL).
// Zero dependencies, append-only (crash-safe), buffered. Positions are sampled
// at ~10 Hz; every event (shot, kill, capture, operator command, join) is
// recorded at full fidelity. Export to CSV with scripts/export.js.
//
// Why JSONL and not SQLite: keeps the VM deploy a single flat directory with no
// native modules to compile. Analysis happens offline after export.sh pulls the
// data off the box, so on-VM querying buys us nothing. One file per session,
// trivially backed up before the ~6-day VM reset.

const fs = require('fs');
const path = require('path');

const DATA_DIR = process.env.DEADFALL_DATA || path.join(__dirname, '..', 'sessions');

class Recorder {
  constructor(dir) {
    this.dir = dir || DATA_DIR;
    fs.mkdirSync(this.dir, { recursive: true });
    this.stream = null;
    this.file = null;
    this.sessionId = null;
    this.startedAt = null;
    this.counts = { positions: 0, events: 0 };
    this.buf = [];
    this.flushTimer = null;
  }

  get active() { return !!this.stream; }

  // Begin a fresh session log. Closes any prior one first.
  start(meta) {
    this.stop();
    const now = new Date();
    const stamp = now.toISOString().replace(/[:.]/g, '-');
    this.sessionId = 'parallax_' + stamp;
    this.file = path.join(this.dir, this.sessionId + '.jsonl');
    this.stream = fs.createWriteStream(this.file, { flags: 'a' });
    this.startedAt = now.toISOString();
    this.counts = { positions: 0, events: 0 };
    this._line({ k: 'session_start', sessionId: this.sessionId, at: this.startedAt,
      arena: meta ? meta.arenaId : null });
    this.flushTimer = setInterval(() => this.flush(), 1000);
    return this.sessionId;
  }

  _line(obj) {
    if (!this.stream) return;
    if (obj.t === undefined) obj.t = Date.now();
    this.buf.push(JSON.stringify(obj));
    if (obj.k === 'pos_sample') this.counts.positions += 1; else this.counts.events += 1;
    if (this.buf.length >= 256) this.flush();
  }

  flush() {
    if (!this.stream || this.buf.length === 0) return;
    this.stream.write(this.buf.join('\n') + '\n');
    this.buf.length = 0;
  }

  // One row capturing every spawned operative's position/health this frame.
  samplePositions(snap) {
    if (!this.stream || !snap.players.length) return;
    this._line({
      k: 'pos_sample', t: Date.now(),
      phase: snap.meta.phase, round: snap.meta.round, arena: snap.meta.arenaId,
      live: snap.meta.live ? 1 : 0,
      players: snap.players.map((p) => ({ o: p.opId, tm: p.team, x: p.x, y: p.y, hp: p.hp, a: p.alive ? 1 : 0 })),
    });
  }

  // Full-fidelity events from a broadcast snapshot (shots + kills this tick).
  recordEvents(snap) {
    if (!this.stream) return;
    const r = snap.meta.round, a = snap.meta.arenaId;
    for (const s of snap.shots) {
      this._line({ k: 'shot', t: Date.now(), team: s.team, by: s.by, target: s.target,
        x1: s.x1, y1: s.y1, x2: s.x2, y2: s.y2, hit: s.hit ? 1 : 0, dmg: s.dmg, round: r, arena: a });
    }
    for (const k of snap.kills) {
      this._line({ k: 'kill', t: Date.now(), killer: k.killer, victim: k.victim, team: k.team,
        cause: k.cause, round: r, arena: a });
    }
  }

  // Discrete tagged event (join, assign, admit, phase change, zone, taunt …).
  event(kind, data) { this._line(Object.assign({ k: kind, t: Date.now() }, data || {})); }

  status() {
    return { recording: this.active, sessionId: this.sessionId,
      positions: this.counts.positions, events: this.counts.events };
  }

  // Returns a promise that resolves once the log is flushed and closed.
  stop() {
    if (this.flushTimer) { clearInterval(this.flushTimer); this.flushTimer = null; }
    if (!this.stream) return Promise.resolve();
    this._line({ k: 'session_end', sessionId: this.sessionId, at: new Date().toISOString() });
    this.flush();
    const s = this.stream;
    this.stream = null;
    return new Promise((resolve) => s.end(resolve));
  }
}

module.exports = { Recorder, DATA_DIR };
