# DEADFALL × PARALLAX

> A browser-based tactical game built as a behavioral research instrument.
> Two teams. Three objectives. One classroom. Silent science underneath.

---

## What is this?

**DEADFALL** is a 2D side-scrolling multiplayer game you run live in a classroom.
Students pick callsigns, join two teams — **PHANTOM** (blue) vs **SPECTER** (red) —
and fight to capture three terminals (A, B, C) on a shared map.

But underneath the game is **Parallax** — a silent behavioral research layer
that records *exactly* how people move, cooperate, compete, and make decisions
under pressure. Nobody knows it's happening except the researcher.

This is a research instrument disguised as a game.

---

## Why does this exist?

Most classroom research on group behavior relies on surveys or observation.
Those methods are slow, biased, and miss the moment-to-moment detail that
actually matters.

DEADFALL creates a controlled environment where:
- Every student performs the **same role** with the **same tools** — so differences
  in behavior come from *the student*, not the game
- Position, movement, kills, deaths, and decisions are logged **10 times per second**
- The data is clean, timestamped, and ready for analysis the moment class ends

This is the behavioral equivalent of a flight simulator. Students think they're
playing a game. Researchers see a dataset.

---

## What does the data look like?

After each session, `export.sh` produces two CSVs:

**positions.csv** — where every student was, every 100ms:
```
t, sessionId, phase, round, arena, opId, team, x, y, hp, alive
```

**events.csv** — every meaningful action (shots, kills, captures, commands):
```
t, sessionId, kind, round, by, target, killer, victim, x1, y1, x2, y2, hit, dmg
```

That's enough to reconstruct the full match frame-by-frame, map clustering
patterns, identify risk-takers vs shelter-huggers, and trace trust/betrayal signals
across a team.

---

## The game itself

```
┌─────────────────────────────────────────────────────────┐
│  PHANTOM  [score]    ⬛ ROUND 1  02:45    [score]  SPECTER │
│                                                           │
│     ⬤ A              ⬤ B              ⬤ C               │
│   PHANTOM            NEUTRAL            SPECTER           │
└─────────────────────────────────────────────────────────┘
```

- **3 arenas:** BASELINE (flat), STACKS (3-tier platforms), TRENCHES (bridge + nests)
- **Hitscan combat:** shoot in any direction, cover blocks line-of-sight
- **Terminal capture:** stand near A/B/C to claim it, hold more terminals to score faster
- **One-way platforms:** jump up through them, land on top — vertical play without flight
- **Red zone:** operator can drop a bombing zone anywhere on the map mid-round
- **Taunts:** operator can broadcast messages to all players

The operator (teacher) controls everything from a separate console:
assign students to teams, start/stop rounds, switch arenas, pause the game,
drop the red zone, pull the research data.

---

## Design rules (non-negotiable)

These rules exist to protect the research signal. Violating them corrupts the data.

1. **Identical operatives.** No roles, no special abilities, no weapon differences.
   Any asymmetry becomes a confound.
2. **No flight.** Free vertical movement removes the terrain pressure the instrument
   measures. Platforms only.
3. **Server is the only truth.** Clients render. They never simulate. This prevents
   cheating and ensures every student's data comes from the same source.
4. **Movement gate is sacred.** The game starts frozen. Only the operator can
   unfreeze it. This is not a convenience feature — it is a research control.

---

## Technical stack

Built for a single Ubuntu VM. One command to deploy. No databases, no native
modules, no build step.

```
Node.js + ws          →  authoritative server, 60 Hz simulation, 30 Hz broadcast
Plain HTML + Canvas   →  student client + operator console (no frameworks)
JSONL flat files      →  Parallax behavioral logs (zero dependencies, crash-safe)
nginx                 →  reverse proxy + WebSocket upgrade
```

Everything in one flat directory. The research data never leaves the server
until you run `bash export.sh` — which tarballs the raw logs + CSVs and gives
you a single file to download.

---

## File structure

```
server/
  index.js      WebSocket + HTTP server
  game.js       All physics, combat, terminals, phase logic
  recorder.js   Parallax behavioral logger
  roster.js     Player identity + reconnect tokens
  protocol.js   Wire frame helpers

public/
  client.html    Student game view
  dashboard.html Operator console

scripts/
  selftest.js   20 live wire checks
  simtest.js    19 physics checks
  rectest.js    16 recorder/export checks

deploy.sh       One-command Ubuntu deploy
export.sh       Bundle research data before VM reset
```

55 automated checks passing (wire handshake + physics + recorder pipeline).

---

## Credits

Research concept and direction: **leed.guru** — [saatvix.com](https://saatvix.com)

Inspiration from behavioral instrumentation work at **devudaaaa lab**



---

## Status

> Active research instrument. 
> *what do people actually do when the pressure is real?*
© 2026 leed.guru — All rights reserved. No license granted.