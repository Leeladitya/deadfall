'use strict';
// DEADFALL // index.js
// HTTP + WebSocket server. Serves the two HTML pages, routes client/operator
// frames, runs the authoritative sim at 60 Hz and broadcasts snapshots at 30 Hz.
//
// The server is the single source of truth. Clients send input intent only.

const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');

const proto = require('./protocol');
const { Roster } = require('./roster');
const { Game, OPERATOR_KEY, DT } = require('./game');
const { Recorder } = require('./recorder');

const PORT = process.env.PORT || 8080;
const PUBLIC = path.join(__dirname, '..', 'public');

const game = new Game();
const roster = new Roster();
const recorder = new Recorder();   // PARALLAX behavioral instrument (Slice 2)
let sampleCtr = 0;                  // for ~10 Hz position sampling off the 30 Hz loop

// --------------------------------------------------------------- HTTP serve
const PAGES = {
  '/': 'client.html',
  '/operator': 'dashboard.html',
};

function serveFile(res, file, type) {
  fs.readFile(path.join(PUBLIC, file), (err, buf) => {
    if (err) { res.writeHead(404); res.end('not found'); return; }
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
    res.end(buf);
  });
}

const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  if (PAGES[url]) return serveFile(res, PAGES[url], 'text/html; charset=utf-8');
  if (url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ ok: true, phase: game.phase, players: game.players.size }));
  }
  // Allow direct file access for assets if ever added (none today).
  if (/^\/[a-zA-Z0-9._-]+\.(html|js|css)$/.test(url)) {
    const ext = url.split('.').pop();
    const type = ext === 'html' ? 'text/html; charset=utf-8'
      : ext === 'js' ? 'text/javascript' : 'text/css';
    return serveFile(res, url.slice(1), type);
  }
  res.writeHead(404); res.end('not found');
});

// --------------------------------------------------------------- WebSocket
const wss = new WebSocketServer({ server });

// client state: { ws, role:'player'|'operator'|'pending', opId, alive }
const clients = new Set();

function send(ws, obj) {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(obj));
}

function broadcast(obj) {
  const data = JSON.stringify(obj);
  for (const c of clients) {
    if (c.ws.readyState === c.ws.OPEN) c.ws.send(data);
  }
}

function validName(name) {
  return typeof name === 'string' && /^[\w .'-]{1,20}$/.test(name.trim()) ? name.trim() : null;
}

function nameTaken(opId, exceptWs) {
  for (const c of clients) {
    if (c.opId === opId && c.ws !== exceptWs) return true;
  }
  return false;
}

wss.on('connection', (ws) => {
  const client = { ws, role: 'pending', opId: null };
  clients.add(client);

  ws.on('message', (raw) => {
    const parsed = proto.parse(raw.toString());
    if (parsed.error) { send(ws, proto.makeError('BAD_COMMAND', parsed.error)); return; }
    const msg = parsed.msg;

    if (msg.v && msg.v !== proto.PROTOCOL_VERSION) {
      send(ws, proto.makeError('VERSION_MISMATCH', `server v${proto.PROTOCOL_VERSION}`));
      return;
    }

    switch (msg.type) {
      case 'join': return handleJoin(client, msg);
      case 'auth': return handleAuth(client, msg);
      case 'input': return handleInput(client, msg);
      case 'consent': return handleConsent(client, msg);
      case 'cmd': return handleCmd(client, msg);
      case 'ping': return send(ws, proto.makePong(msg.ts));
      default: return send(ws, proto.makeError('BAD_COMMAND', `unknown type ${msg.type}`));
    }
  });

  ws.on('close', () => {
    clients.delete(client);
    // Keep the lobby entry briefly? For simplicity, drop on disconnect. The
    // reconnect token lets them rejoin and reclaim their opId/team is not held.
    if (client.role === 'player' && client.opId) {
      // Only remove if no other socket holds this opId.
      if (!nameTaken(client.opId, ws)) game.removePlayer(client.opId);
    }
  });

  ws.on('error', () => { /* swallow; close handler cleans up */ });
});

// ------------------------------------------------------------- handlers
function handleJoin(client, msg) {
  // Reconnect path
  if (msg.token) {
    const opId = roster.resolve(msg.token);
    if (opId) {
      client.role = 'player';
      client.opId = opId;
      game.addToLobby(opId);
      recorder.event('rejoin', { opId });
      sendInit(client);
      return;
    }
    send(client.ws, proto.makeError('TOKEN_INVALID'));
    return;
  }

  const name = validName(msg.opId);
  if (!name) { send(client.ws, proto.makeError('NAME_REQUIRED')); return; }
  if (roster.isLocked() && !game.hasPlayer(name)) {
    send(client.ws, proto.makeError('SESSION_LOCKED'));
    return;
  }
  if (nameTaken(name, client.ws)) { send(client.ws, proto.makeError('NAME_TAKEN')); return; }

  client.role = 'player';
  client.opId = name;
  game.addToLobby(name);
  recorder.event('join', { opId: name });
  const token = roster.issue(name);
  client._token = token;
  sendInit(client);
}

function sendInit(client) {
  send(client.ws, {
    v: 1, type: 'init',
    you: client.opId,
    token: client._token || roster.issue(client.opId),
    geometry: game.geometry(),
    meta: game.snapshot().meta,
  });
}

function handleAuth(client, msg) {
  if (msg.password !== OPERATOR_KEY) {
    send(client.ws, proto.makeError('NOT_AUTHORIZED'));
    return;
  }
  client.role = 'operator';
  send(client.ws, {
    v: 1, type: 'init_observer',
    geometry: game.geometry(),
    meta: game.snapshot().meta,
    operatorKeyOk: true,
  });
}

function handleInput(client, msg) {
  if (client.role !== 'player' || !client.opId) return;
  game.setInput(client.opId, {
    left: msg.left, right: msg.right, jump: msg.jump, fire: msg.fire, aim: msg.aim,
  });
}

function handleConsent(client, msg) {
  if (client.role === 'player' && client.opId) game.setConsent(client.opId);
  send(client.ws, proto.makeAck('consent', true));
}

function handleCmd(client, msg) {
  if (client.role !== 'operator') {
    send(client.ws, proto.makeError('NOT_AUTHORIZED'));
    return;
  }
  const name = msg.name;
  const a = msg.args || {};
  let r = { ok: false, detail: 'BAD_COMMAND' };
  let mapChanged = false;

  switch (name) {
    case 'startSession': r = game.startSession(); if (r.ok) recorder.start({ arenaId: game.arenaId }); break;
    case 'admitAll': r = game.admitAll(); break;
    case 'startRound': r = game.startRound(); break;
    case 'pause': r = game.pause(); break;
    case 'resume': r = game.resume(); break;
    case 'dropZone': r = game.dropZone(Number(a.x) || 0, Number(a.y) || 0); break;
    case 'clearZone': r = game.clearZone(); break;
    case 'broadcastTaunt': broadcast(proto.makeTaunt(a.text, a.from || 'OPERATOR')); r = { ok: true }; break;
    case 'setConfig': r = game.setConfig(a); break;
    case 'setArena': r = game.setArena(a.id); mapChanged = r.ok; break;
    case 'extendMatch': r = game.extendMatch(a.seconds); break;
    case 'endMatch': r = game.endMatch(); recorder.stop(); break;
    case 'assign': r = game.assign(a.opId, a.team); break;
    case 'unassign': r = game.unassign(a.opId); break;
    case 'lock': r = (roster.setLocked(!!a.locked), game.setLocked(!!a.locked)); break;
    case 'kick': {
      r = game.kick(a.opId);
      // Force-disconnect the kicked socket(s).
      for (const c of clients) {
        if (c.opId === a.opId && c.role === 'player') {
          send(c.ws, proto.makeError('KICKED'));
          try { c.ws.close(); } catch (_e) { /* noop */ }
        }
      }
      break;
    }
    default: r = { ok: false, detail: `unknown cmd ${name}` };
  }

  recorder.event('cmd', { name, args: a, ok: r.ok !== false });
  send(client.ws, proto.makeAck(name, r.ok !== false, r.detail));

  // On arena switch, push a fresh geometry (map) frame to everyone so clients
  // re-render the new arena live.
  if (mapChanged) {
    broadcast({ v: 1, type: 'map', geometry: game.geometry(), meta: game.snapshot().meta });
  }
}

// ----------------------------------------------------------- loops
// Authoritative sim at 60 Hz.
setInterval(() => { game.step(DT); }, 1000 / 60);

// Snapshot broadcast at 30 Hz.
setInterval(() => {
  if (clients.size === 0) {
    // Still drain event buffers so they don't grow unbounded with no clients.
    game.snapshot();
    return;
  }
  const snap = game.snapshot();
  if (recorder.active) {
    recorder.recordEvents(snap);              // full-fidelity shots + kills
    sampleCtr = (sampleCtr + 1) % 3;          // 30 Hz / 3 ≈ 10 Hz position sampling
    if (sampleCtr === 0) recorder.samplePositions(snap);
  }
  snap.meta.rec = recorder.status();          // surface REC state to the operator
  broadcast(snap);
}, 1000 / 30);

server.listen(PORT, () => {
  // eslint-disable-next-line no-console
  console.log(`DEADFALL server listening on :${PORT}  (operator key: ${OPERATOR_KEY})`);
  console.log(`  student  : http://localhost:${PORT}/`);
  console.log(`  operator : http://localhost:${PORT}/operator`);
});
