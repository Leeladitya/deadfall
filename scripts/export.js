'use strict';
// DEADFALL // scripts/export.js
// Converts PARALLAX JSONL session logs (sessions/*.jsonl) into analysis-ready
// CSVs. Zero dependencies — opens directly in Excel, pandas, R, etc.
//
//   node scripts/export.js                 -> all sessions  -> exports/<stamp>/
//   node scripts/export.js parallax_X.jsonl -> one session
//
// Produces: positions.csv, events.csv, sessions.csv (manifest).

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SRC = process.env.DEADFALL_DATA || path.join(ROOT, 'sessions');
const OUTROOT = path.join(ROOT, 'exports');

function csvCell(v) {
  if (v === undefined || v === null) return '';
  const s = String(v);
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}
function csvRow(cols) { return cols.map(csvCell).join(','); }

function listSessions(arg) {
  if (!fs.existsSync(SRC)) return [];
  let files = fs.readdirSync(SRC).filter((f) => f.endsWith('.jsonl'));
  if (arg) files = files.filter((f) => f === arg || f === arg + '.jsonl');
  return files.map((f) => path.join(SRC, f));
}

function main() {
  const arg = process.argv[2];
  const files = listSessions(arg);
  if (!files.length) { console.error('no session logs found in ' + SRC); process.exit(2); }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const outDir = path.join(OUTROOT, 'parallax_export_' + stamp);
  fs.mkdirSync(outDir, { recursive: true });

  const posCols = ['t', 'sessionId', 'phase', 'round', 'arena', 'live', 'opId', 'team', 'x', 'y', 'hp', 'alive'];
  const evCols = ['t', 'sessionId', 'kind', 'round', 'arena', 'team', 'by', 'target', 'killer', 'victim', 'cause',
    'x1', 'y1', 'x2', 'y2', 'hit', 'dmg', 'detail'];
  const pos = fs.createWriteStream(path.join(outDir, 'positions.csv'));
  const ev = fs.createWriteStream(path.join(outDir, 'events.csv'));
  pos.write(csvRow(posCols) + '\n');
  ev.write(csvRow(evCols) + '\n');

  const manifest = [];
  let totalPos = 0, totalEv = 0;

  for (const file of files) {
    const sessionId = path.basename(file, '.jsonl');
    let started = '', ended = '', arena = '', posN = 0, evN = 0;
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    for (const line of lines) {
      if (!line.trim()) continue;
      let r; try { r = JSON.parse(line); } catch (_e) { continue; }
      if (r.k === 'session_start') { started = r.at || ''; arena = r.arena; }
      else if (r.k === 'session_end') { ended = r.at || ''; }
      else if (r.k === 'pos_sample') {
        for (const p of r.players) {
          pos.write(csvRow([r.t, sessionId, r.phase, r.round, r.arena, r.live, p.o, p.tm, p.x, p.y, p.hp, p.a]) + '\n');
          posN += 1;
        }
      } else {
        // any non-position record is an "event" row (shot, kill, cmd, join, …)
        const detail = (r.k === 'cmd') ? JSON.stringify(r.args || {}) : '';
        ev.write(csvRow([r.t, sessionId, r.k, r.round, r.arena, r.team, r.by, r.target, r.killer, r.victim, r.cause,
          r.x1, r.y1, r.x2, r.y2, r.hit, r.dmg, detail]) + '\n');
        evN += 1;
      }
    }
    manifest.push({ sessionId, started, ended, arena, posN, evN });
    totalPos += posN; totalEv += evN;
  }
  pos.end(); ev.end();

  const man = fs.createWriteStream(path.join(outDir, 'sessions.csv'));
  man.write(csvRow(['sessionId', 'started', 'ended', 'arena', 'positionRows', 'eventRows']) + '\n');
  for (const m of manifest) man.write(csvRow([m.sessionId, m.started, m.ended, m.arena, m.posN, m.evN]) + '\n');
  man.end();

  console.log('exported ' + files.length + ' session(s): ' + totalPos + ' position rows, ' + totalEv + ' event rows');
  console.log('  -> ' + outDir);
  // Print the dir so export.sh can pick it up.
  if (process.env.PRINT_OUTDIR) process.stdout.write('OUTDIR=' + outDir + '\n');
}

main();
