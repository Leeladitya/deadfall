'use strict';
// DEADFALL // roster.js
// Session identity: reconnect tokens + a lock flag.
// There is NO pre-loaded roster. Anyone may join with any opId and lands
// teamless in the lobby (the lobby pivot removed the old roster gate that
// silently rejected every join).

const crypto = require('crypto');

class Roster {
  constructor() {
    this.tokenToOp = new Map(); // token -> opId
    this.opToToken = new Map(); // opId -> token
    this.locked = false;
  }

  // Issue (or return existing) reconnect token for an opId.
  issue(opId) {
    if (this.opToToken.has(opId)) return this.opToToken.get(opId);
    const token = crypto.randomBytes(16).toString('hex');
    this.tokenToOp.set(token, opId);
    this.opToToken.set(opId, token);
    return token;
  }

  // Resolve a reconnect token back to an opId, or null.
  resolve(token) {
    if (!token) return null;
    return this.tokenToOp.get(token) || null;
  }

  setLocked(v) {
    this.locked = !!v;
  }

  isLocked() {
    return this.locked;
  }

  release(opId) {
    const t = this.opToToken.get(opId);
    if (t) this.tokenToOp.delete(t);
    this.opToToken.delete(opId);
  }
}

module.exports = { Roster };
