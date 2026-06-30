'use strict';
// DEADFALL // scripts/selftest.js
// Live handshake + integration check. Connects real WebSocket clients to the
// running server (default ws://127.0.0.1:8080/, override with SELFTEST_URL — in
// production deploy.sh points this through nginx). Verifies the TEAMLESS lobby
// join, operator auth, assign/admit, and the SACRED movement gate.
//
// Exits 0 on all-pass, 1 on any failure. Run by deploy.sh step 7.

const WebSocket = require('ws');

const URL = process.env.SELFTEST_URL || 'ws://127.0.0.1:8080/';
const KEY = process.env.DEADFALL_KEY || 'deadfall2026';

let passed = 0, failed = 0;
const log = (...a) => console.log(...a);
function check(cond, label) {
  if (cond) { passed += 1; log(`  ok   ${label}`); }
  else { failed += 1; log(`  FAIL ${label}`); }
}

function open(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.on('open', () => resolve(ws));
    ws.on('error', reject);
  });
}
function nextOf(ws, type, timeout = 2000) {
  return new Promise((resolve, reject) => {
    const to = setTimeout(() => reject(new Error(`timeout waiting for ${type}`)), timeout);
    function onMsg(raw) {
      const m = JSON.parse(raw.toString());
      if (m.type === type) { clearTimeout(to); ws.off('message', onMsg); resolve(m); }
    }
    ws.on('message', onMsg);
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  log(`DEADFALL selftest -> ${URL}`);

  // 1) Player joins -> init, lands TEAMLESS in the lobby.
  const player = await open(URL);
  player.send(JSON.stringify({ v: 1, type: 'join', opId: 'SELFTEST_ALPHA' }));
  const init = await nextOf(player, 'init');
  check(init.you === 'SELFTEST_ALPHA', 'join returns init with you=opId');
  check(init.token && init.token.length > 0, 'init carries reconnect token');
  check(init.geometry && init.geometry.arenaId === 1, 'init geometry is arena 1 BASELINE');
  check(Array.isArray(init.geometry.terminals) && init.geometry.terminals.length === 3, 'arena has 3 terminals');
  check(init.meta && init.meta.paused === true, 'movement gate: paused=true at boot');

  // A snapshot should show the player teamless and not spawned.
  const snap1 = await nextOf(player, 'snapshot');
  const me1 = snap1.lobby.find((l) => l.opId === 'SELFTEST_ALPHA');
  check(me1 && me1.team === null, 'joined player is TEAMLESS in lobby (team=null)');
  check(me1 && me1.spawned === false, 'joined player is NOT spawned yet');
  check(snap1.players.length === 0, 'no arena entities before admit');

  // 2) Operator auth -> init_observer.
  const op = await open(URL);
  op.send(JSON.stringify({ v: 1, type: 'auth', password: KEY }));
  const obs = await nextOf(op, 'init_observer');
  check(obs.operatorKeyOk === true, 'operator auth succeeds with key');

  // Bad key rejected.
  const bad = await open(URL);
  bad.send(JSON.stringify({ v: 1, type: 'auth', password: 'wrong' }));
  const err = await nextOf(bad, 'error');
  check(err.code === 'NOT_AUTHORIZED', 'wrong operator key -> NOT_AUTHORIZED');
  bad.close();

  // 3) startSession, assign, admitAll.
  op.send(JSON.stringify({ v: 1, type: 'cmd', name: 'startSession' }));
  await nextOf(op, 'ack');
  op.send(JSON.stringify({ v: 1, type: 'cmd', name: 'assign', args: { opId: 'SELFTEST_ALPHA', team: 'PHANTOM' } }));
  const ackAssign = await nextOf(op, 'ack');
  check(ackAssign.ok === true, 'assign PHANTOM acked');
  op.send(JSON.stringify({ v: 1, type: 'cmd', name: 'admitAll' }));
  await nextOf(op, 'ack');

  await sleep(120);
  const snap2 = await nextOf(player, 'snapshot');
  const meArena = snap2.players.find((p) => p.opId === 'SELFTEST_ALPHA');
  check(!!meArena, 'admitted player now has an arena entity');
  check(meArena && meArena.team === 'PHANTOM', 'arena entity is on PHANTOM');
  check(snap2.meta.phase === 'warmup', 'phase advanced to warmup after admit');

  // 4) THE MOVEMENT GATE.
  check(snap2.meta.paused === true, 'still paused after admit (no auto-unpause)');
  check(snap2.meta.live === false, 'movement NOT live while paused');
  op.send(JSON.stringify({ v: 1, type: 'cmd', name: 'resume' }));
  await nextOf(op, 'ack');
  await sleep(120);
  const snap3 = await nextOf(player, 'snapshot');
  check(snap3.meta.paused === false, 'resume sets paused=false');
  check(snap3.meta.live === true, 'movement live in warmup after explicit resume');

  // 5) Arena switch pushes a map frame.
  op.send(JSON.stringify({ v: 1, type: 'cmd', name: 'setArena', args: { id: 2 } }));
  const mapFrame = await nextOf(player, 'map');
  check(mapFrame.geometry.arenaId === 2, 'setArena 2 broadcasts a map frame (STACKS)');
  check(mapFrame.geometry.platforms.length > 0, 'STACKS has one-way platforms');

  player.close(); op.close();
  log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((e) => { console.error('selftest crashed:', e.message); process.exit(1); });
