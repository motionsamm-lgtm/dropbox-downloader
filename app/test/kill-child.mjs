// Child process for the hard-kill test: start a download, then die abruptly
// (no pause, no shutdown) once some bytes have arrived.
import {setTimeout as delay} from 'node:timers/promises';
import {Aria2} from '../main/engine/aria2.mjs';
import {Engine} from '../main/engine/downloader.mjs';
import {ariaBinary, testParse} from './helpers.mjs';

const [dataDir, dest, link] = process.argv.slice(2);
const aria = new Aria2({binary: ariaBinary});
const engine = new Engine({dataDir, aria, settings: () => ({}), providers: {dropbox: {parse: testParse, allow: () => true}}});
await engine.load();
const id = await engine.start({link, destination: dest});
while ((engine.jobs.get(id).metrics?.done || 0) < 3000000) await delay(50);
await delay(6000); // let aria2 write a checkpoint (auto-save every 5 s)
process.stdout.write(`KILL ${id}\n`);
process.exit(137);
