// Drive lab safety guard (Sam's rules, 2 Dec 2026):
//  - at most ONE real download attempt per Drive file per 24 h (UTC),
//  - never more than 50 GB of real Drive downloads per UTC day.
// The ledger stores a hash of the file id, never the id or a share link.
//
//   node lab/drive-guard.mjs check  <fileId> <bytes> [label]
//   node lab/drive-guard.mjs record <fileId> <bytes> [label]   (check + record, exit 1 if refused)
//   node lab/drive-guard.mjs status
import {createHash} from 'node:crypto';
import * as fs from 'node:fs';
import path from 'node:path';

const LEDGER = path.join(import.meta.dirname, 'drive-ledger.json');
const DAY_MS = 24 * 3600 * 1000;
const DAILY_LIMIT = 50e9;

export const idHash = id => createHash('sha256').update(`gob-drive-lab:${id}`).digest('hex').slice(0, 16);
export const load = (file = LEDGER) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {entries: []}; } };

export function verdict(ledger, id, bytes, now = Date.now()) {
  const h = idHash(id);
  const last = ledger.entries.filter(e => e.hash === h).map(e => Date.parse(e.at)).sort((a, b) => b - a)[0];
  const day = new Date(now).toISOString().slice(0, 10);
  const today = ledger.entries.filter(e => e.at.slice(0, 10) === day).reduce((n, e) => n + e.bytes, 0);
  const reasons = [];
  if (last !== undefined && now - last < DAY_MS) reasons.push(`file was last downloaded ${new Date(last).toISOString()}; next allowed ${new Date(last + DAY_MS).toISOString()}`);
  if (today + bytes > DAILY_LIMIT) reasons.push(`today ${(today / 1e9).toFixed(2)} GB + ${(bytes / 1e9).toFixed(2)} GB would pass 50 GB`);
  return {ok: reasons.length === 0, hash: h, now: new Date(now).toISOString(), last: last === undefined ? null : new Date(last).toISOString(), todayGB: +(today / 1e9).toFixed(2), reasons};
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const [cmd, id, bytesArg, label = ''] = process.argv.slice(2);
  const ledger = load();
  if (cmd === 'status') {
    for (const e of ledger.entries.slice(-20)) console.log(`${e.at}  ${e.hash}  ${(e.bytes / 1e9).toFixed(2)} GB  ${e.label}`);
    process.exit(0);
  }
  if (!['check', 'record'].includes(cmd) || !id || !Number.isFinite(Number(bytesArg))) { console.error('usage: check|record <fileId> <bytes> [label] | status'); process.exit(2); }
  const v = verdict(ledger, id, Number(bytesArg));
  console.log(`UTC now: ${v.now}\nLast real download of this file: ${v.last || 'never (in ledger)'}\nReal Drive GB today: ${v.todayGB}`);
  if (!v.ok) { console.log(`REFUSED: ${v.reasons.join('; ')}`); process.exit(1); }
  console.log('ALLOWED');
  if (cmd === 'record') {
    ledger.entries.push({at: v.now, hash: v.hash, bytes: Number(bytesArg), label: String(label).slice(0, 60)});
    fs.writeFileSync(LEDGER, JSON.stringify(ledger, null, 2) + '\n');
    console.log('Recorded.');
  }
}
