// Real-world transfer test (build plan 8.3/8.4). Downloads public links with
// the 2.0 engine, optionally pausing mid-file and "restarting the app"
// (new engine instance) before resuming, then reports time, speed and MD5.
//   node scripts/real-test.mjs <dest> <link> [--pause-at=0.4] [--brutal] [--label=x]
import * as fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';
import {Aria2} from '../main/engine/aria2.mjs';
import {Engine} from '../main/engine/downloader.mjs';

const [dest, link, ...flags] = process.argv.slice(2);
const opt = Object.fromEntries(flags.map(f => f.replace(/^--/, '').split('=')).map(([k, v]) => [k, v ?? true]));
const pauseAt = opt['pause-at'] ? Number(opt['pause-at']) : 0;
const aria = new Aria2({binary: process.env.GOB_ARIA2 || path.join(import.meta.dirname, '..', 'resources', 'bin', process.platform === 'win32' ? 'win/aria2c.exe' : `mac-${process.arch}/aria2c`)});
const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'gob-real-'));
const make = () => new Engine({dataDir, aria, settings: () => ({}), driveApiKey: process.env.GOB_DRIVE_API_KEY || '', emit: () => {}});
const md5 = file => new Promise((resolve, reject) => {
  const h = createHash('md5');
  createReadStream(file, {highWaterMark: 8 << 20}).on('data', d => h.update(d)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
});
const wait = async (engine, id, until) => {
  let last = 0;
  while (true) {
    const j = engine.jobs.get(id);
    if (Date.now() - last > 10000) { last = Date.now(); console.log(`  ${j.status} ${((j.metrics?.done || 0) / 2 ** 20).toFixed(0)}/${((j.metrics?.total || 0) / 2 ** 20).toFixed(0)} MiB @ ${((j.metrics?.speed || 0) / 2 ** 20).toFixed(1)} MiB/s ${j.metrics?.connections || 0} conn ${j.status === 'Cooling' ? j.message : ''}`); }
    if (until && until(j)) return j;
    if (!engine.running.has(id) && ['Completed', 'Failed', 'Paused', 'Quota'].includes(j.status)) return j;
    await delay(500);
  }
};

await fs.mkdir(dest, {recursive: true});
let engine = make();
await engine.load();
const began = Date.now();
const id = await engine.start({link, destination: dest, brutal: Boolean(opt.brutal), name: opt.name || ''});
let job;
if (pauseAt) {
  job = await wait(engine, id, j => j.metrics?.total && j.metrics.done / j.metrics.total >= pauseAt);
  console.log(`Pausing at ${(job.metrics.done / job.metrics.total * 100).toFixed(1)}% and restarting the engine (simulated app restart).`);
  await engine.pause(id);
  await engine.shutdown();
  engine = make();
  await engine.load();
  await engine.resume(id);
}
job = await wait(engine, id);
const seconds = (Date.now() - began) / 1000;
const total = job.metrics?.total || 0;
console.log(`RESULT ${opt.label || ''}: ${job.status} — ${job.message}`);
console.log(`TIME ${seconds.toFixed(1)} s, ${(total / 2 ** 20).toFixed(1)} MiB, average ${(total / 2 ** 20 / seconds).toFixed(1)} MiB/s`);
const files = job.kind === 'folder' ? [] : [job.target];
if (job.kind === 'folder' && job.status === 'Completed') {
  const walk = async d => { for (const e of await fs.readdir(d, {withFileTypes: true})) e.isDirectory() ? await walk(path.join(d, e.name)) : files.push(path.join(d, e.name)); };
  await walk(job.target);
}
for (const f of files) if (job.status === 'Completed') console.log(`MD5 ${await md5(f)}  ${path.basename(f)}`);
const log = await fs.readFile(path.join(dataDir, 'jobs', id, 'download.log.txt'), 'utf8').catch(() => '');
console.log('--- log (redacted) ---\n' + log.split('\n').slice(-25).join('\n'));
await engine.shutdown();
await aria.stop();
if (opt.expect && job.status !== opt.expect) { console.error(`Expected ${opt.expect}, got ${job.status}`); process.exitCode = 1; }
