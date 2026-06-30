# DEADFALL // PROTOCOL.md — wire contract v1

All frames are JSON objects with a **`type`** field (never `t`) and a version
`v` (currently `1`). The server is the single source of truth; clients send
input intent only and render snapshots.

```
PROTOCOL_VERSION = 1
WebSocket endpoint: ws://<host>/   (same socket for students, operator, wscat)
```

---

## CLIENT → SERVER

| type | shape | notes |
|------|-------|-------|
| `join` | `{type:"join", opId:"CALLSIGN"}` or `{type:"join", token:"…"}` | First contact. `opId` form lands teamless in the lobby. `token` form reconnects. |
| `input` | `{type:"input", left, right, jump, fire, aim}` | Booleans + `aim` (radians). Sent ~30 Hz. Applied only to a spawned player. |
| `consent` | `{type:"consent", ok:true}` | Parallax research notice acknowledgement. Acked. |
| `auth` | `{type:"auth", password:"…"}` | Operator authentication. Wrong key → `error NOT_AUTHORIZED`. |
| `cmd` | `{type:"cmd", name:"…", args:{…}}` | Operator-only. See command table. |
| `ping` | `{type:"ping", ts}` | Heartbeat → `pong`. |

### Operator `cmd.name`
`startSession`, `admitAll`, `startRound`, `pause`, `resume`, `dropZone {x,y}`,
`clearZone`, `broadcastTaunt {text}`, `setConfig {…}`, `setArena {id}`,
`extendMatch {seconds}`, `endMatch`, `assign {opId,team}`, `unassign {opId}`,
`lock {locked}`, `kick {opId}`.

---

## SERVER → CLIENT

| type | shape | notes |
|------|-------|-------|
| `init` | `{type:"init", you, token, geometry, meta}` | Sent to a joining player. `token` for reconnect. |
| `init_observer` | `{type:"init_observer", geometry, meta, operatorKeyOk}` | Sent on successful operator auth. |
| `map` | `{type:"map", geometry, meta}` | Broadcast on arena switch — clients re-render the new arena live. |
| `snapshot` | see below | Broadcast at 30 Hz. |
| `taunt` | `{type:"taunt", text, from}` | Operator broadcast banner. |
| `ack` | `{type:"ack", name, ok, detail}` | Reply to an operator `cmd`. |
| `error` | `{type:"error", code, detail}` | See error codes. |
| `pong` | `{type:"pong", ts}` | Heartbeat reply. |

### Geometry block (`init`, `init_observer`, `map`)
```
geometry: {
  arenaId, name,
  arena:    { w, h, floorY },
  spawns:   { PHANTOM:[{x,y}], SPECTER:[{x,y}] },
  terminals:[ {id,x,y} ],          // id ∈ A|B|C
  shelters: [ {x,y,w,h} ],         // block hitscan line-of-sight (cover)
  platforms:[ {x,y,w} ]            // one-way: jump up through, land on top
}
```

### Snapshot
```
{
  type:"snapshot", v:1,
  meta: {
    phase,          // boot|standby|warmup|round|scorecard|match_end
    paused,         // boot=true; operator-only changes (SACRED gate)
    live,           // derived: movement permitted right now
    round, arenaId, countdown, roundTime,
    score:      { PHANTOM, SPECTER },     // hold-seconds
    teamCounts: { PHANTOM, SPECTER },
    locked, scoreTarget,
    rec: { recording, sessionId, positions, events }   // PARALLAX recorder status
  },
  players: [ {opId,team,x,y,vx,vy,alive,hp,aim,facing,kills,deaths} ],  // spawned only
  lobby:   [ {opId,team,spawned,consented} ],                            // everyone connected
  terminals:[ {id,x,y,owner,cap} ],     // owner ∈ null|PHANTOM|SPECTER; cap ∈ [-100,100]
  zone:    { active,x,y,r, bombs:[{x,y}] },
  kills:   [ {killer,victim,team,cause} ],   // transient (this broadcast)
  shots:   [ {x1,y1,x2,y2,team,by,target,hit,dmg} ]  // transient; by/target = shooter/victim opId
}
```

### Error codes
`VERSION_MISMATCH`, `NAME_REQUIRED`, `NAME_TAKEN`, `SESSION_LOCKED`, `KICKED`,
`TOKEN_INVALID`, `NOT_AUTHORIZED`, `BAD_COMMAND`.

---

## The movement gate (the one rule that matters)
`meta.live` is the single source of truth for "can players move". It is:
```
live = (phase === 'warmup' || (phase === 'round' && countdown <= 0)) && paused === false
```
`paused` is hard-coded `true` at boot and changes **only** via the operator
`pause`/`resume` commands. There is no player-count auto-unpause anywhere.
