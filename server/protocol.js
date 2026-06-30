'use strict';
// DEADFALL // protocol.js
// Wire contract. Every frame carries a `type` field (NEVER `t` — that was a
// different build's bug). See PROTOCOL.md.

const PROTOCOL_VERSION = 1;

// Parse a raw socket payload into { msg } or { error }.
function parse(raw) {
  let msg;
  try {
    msg = JSON.parse(raw);
  } catch (_e) {
    return { error: 'BAD_JSON' };
  }
  if (typeof msg !== 'object' || msg === null || Array.isArray(msg)) {
    return { error: 'BAD_JSON' };
  }
  if (typeof msg.type !== 'string') {
    return { error: 'NO_TYPE' };
  }
  return { msg };
}

function makeError(code, detail) {
  return { v: PROTOCOL_VERSION, type: 'error', code, detail: detail || null };
}

function makeAck(name, ok, detail) {
  return { v: PROTOCOL_VERSION, type: 'ack', name, ok: ok !== false, detail: detail || null };
}

function makePong(ts) {
  return { v: PROTOCOL_VERSION, type: 'pong', ts: ts || Date.now() };
}

function makeTaunt(text, from) {
  return { v: PROTOCOL_VERSION, type: 'taunt', text: String(text || ''), from: from || 'OPERATOR' };
}

module.exports = {
  PROTOCOL_VERSION,
  parse,
  makeError,
  makeAck,
  makePong,
  makeTaunt,
};
