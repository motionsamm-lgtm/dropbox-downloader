// Speed comparison: GOB 1.2.4 engine (legacy/mac/Sources/engine.mjs, the
// same algorithm the 1.2.4 apps use) vs the 2.0 engine, same link, same PC,
// same aria2 binary.  node scripts/compare-124.mjs <dest> <dropbox-folder-link> [--brutal]
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {Downloader as Legacy} from '../../legacy/mac/Sources/engine.mjs';
import {Aria2} from '../main/engine/aria2.mjs';
import {Engine} from '../main/engine/downloader.mjs';

const [dest, link, flag] = process.argv.slice(2);
const brutal = flag === '--brutal';
const ariaPath = path.join(import.meta.dirname, '..', 'resources', 'bin', 'win', 'aria2c.exe');
const results = [];

async function run124() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'gob124-'));
  const out = path.join(dest, `v124-${brutal ? 'brutal' : 'normal'}`);
  await fs.rm(out, {recursive: true, force: true}); await fs.mkdir(out, {recursive: true});
  const app = new Legacy({root, aria: ariaPath, emit: () => {}, publish: (a, b) => fs.rename(a, b), version: 'GOB 1.2.4 engine'});
  await app.load();
  const t = Date.now();
  await app.start({link, destination: out, name: 'Folder', brutal});
  while (app.active) await app.active.task;
  const job = [...app.jobs.values()][0];
  results.push({engine: '1.2.4', status: job.status, seconds: (Date.now() - t) / 1000, bytes: job.metrics?.total});
}

async function run200() {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'gob200-'));
  const out = path.join(dest, `v200-${brutal ? 'brutal' : 'normal'}`);
  await fs.rm(out, {recursive: true, force: true}); await fs.mkdir(out, {recursive: true});
  const aria = new Aria2({binary: ariaPath});
  const engine = new Engine({dataDir, aria, settings: () => ({})});
  await engine.load();
  const t = Date.now();
  const id = await engine.start({link, destination: out, name: 'Folder', brutal});
  while (engine.running.has(id) || engine.jobs.get(id).status === 'Queued') await delay(200);
  const job = engine.jobs.get(id);
  results.push({engine: '2.0.0', status: job.status, seconds: (Date.now() - t) / 1000, bytes: job.metrics?.total});
  await engine.shutdown(); await aria.stop();
}

for (let round = 0; round < 3; round++) { await run124(); await run200(); }
console.table(results);
for (const e of ['1.2.4', '2.0.0']) {
  const r = results.filter(x => x.engine === e && x.status === 'Completed');
  const avg = r.reduce((s, x) => s + x.seconds, 0) / Math.max(1, r.length);
  console.log(`${e}${brutal ? ' brutal' : ''}: ${r.length}/3 completed, average ${avg.toFixed(1)} s`);
}
