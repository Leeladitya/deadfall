'use strict';
// DEADFALL // scripts/rectest.js
// Headless proof of the PARALLAX recorder + export pipeline. Drives a real
// Game + Recorder into a temp dir (no sockets), forces combat, then verifies
// the JSONL captured positions + events and that export.js emits CSV rows.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { Game, DT, constants } = require('../server/game');
const { Recorder } = require('../server/recorder');

let passed = 0, failed = 0;
function check(c, label) { if (c) { passed++; console.log('  ok   ' + label); } else { failed++; console.log('  FAIL ' + label); } }

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'parallax-'));
console.log('DEADFALL rectest -> ' + dir);

async function main() {
const g = new Game();
const rec = new Recorder(dir);
g.addToLobby('P1'); g.assign('P1', 'PHANTOM');
g.addToLobby('S1'); g.assign('S1', 'SPECTER');
g.startSession();
const sid = rec.start({ arenaId: g.arenaId });
check(typeof sid === 'string' && sid.startsWith('parallax_'), 'recorder.start returns a session id');
check(rec.active === true, 'recorder is active after start');

g.admitAll(); g.resume(); g.startRound();
g.countdown = 0; // skip the freeze for the test

const a = g.players.get('P1'), b = g.players.get('S1');
g.geo.shelters = [];
a.x = 200; a.y = g.geo.arena.floorY - constants.PLAYER_H; a.aim = 0;
b.x = 320; b.y = g.geo.arena.floorY - constants.PLAYER_H;

let sampleCtr = 0;
for (let i = 0; i < 240; i++) {            // ~4s of sim
  a.input.fire = true; a.lastShotAt = -999; // force a shot every step
  g.step(DT);
  if (i % 2 === 0) {                        // ~30 Hz broadcast cadence
    const snap = g.snapshot();
    rec.recordEvents(snap);
    sampleCtr = (sampleCtr + 1) % 3;        // ~10 Hz positions
    if (sampleCtr === 0) rec.samplePositions(snap);
  }
}
const st = rec.status();
check(st.positions > 0, 'position samples were recorded (' + st.positions + ')');
check(st.events > 0, 'events were recorded (' + st.events + ')');
await rec.stop();   // wait for the stream to flush + close before reading
check(rec.active === false, 'recorder closed after stop');

// Inspect the raw JSONL
const file = path.join(dir, sid + '.jsonl');
const lines = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const kinds = {};
for (const r of lines) kinds[r.k] = (kinds[r.k] || 0) + 1;
check(kinds.session_start === 1, 'log has exactly one session_start');
check(kinds.session_end === 1, 'log has a session_end');
check(kinds.pos_sample > 0, 'log has pos_sample rows');
check(kinds.shot > 0, 'log has shot events');
check(kinds.kill > 0, 'log has kill events (forced combat landed)');

// Run the exporter against the temp data dir
let out = '';
try {
  out = execFileSync('node', [path.join(__dirname, 'export.js')],
    { env: Object.assign({}, process.env, { DEADFALL_DATA: dir, PRINT_OUTDIR: '1' }) }).toString();
} catch (e) { out = (e.stdout ? e.stdout.toString() : '') + (e.message || ''); }
const m = out.match(/(\d+) position rows, (\d+) event rows/);
check(!!m, 'export.js reported row counts');
check(m && Number(m[1]) > 0, 'export produced position rows');
check(m && Number(m[2]) > 0, 'export produced event rows');
const outdir = (out.match(/OUTDIR=(.+)/) || [])[1];
if (outdir && fs.existsSync(outdir)) {
  check(fs.existsSync(path.join(outdir, 'positions.csv')), 'positions.csv exists');
  check(fs.existsSync(path.join(outdir, 'events.csv')), 'events.csv exists');
  const posHead = fs.readFileSync(path.join(outdir, 'positions.csv'), 'utf8').split('\n')[0];
  check(posHead.startsWith('t,sessionId,phase'), 'positions.csv has the expected header');
  fs.rmSync(outdir, { recursive: true, force: true }); // clean up test export
}

fs.rmSync(dir, { recursive: true, force: true });
console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed === 0 ? 0 : 1);
}

main().catch((e) => { console.error('rectest crashed:', e); process.exit(1); });
