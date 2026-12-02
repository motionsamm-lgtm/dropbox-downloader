import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {Aria2} from '../main/engine/aria2.mjs';
import {Engine} from '../main/engine/downloader.mjs';
import {ProviderGate} from '../main/engine/scheduler.mjs';
import {startFixture} from './fixture-server.mjs';

export const ariaBinary = process.env.GOB_ARIA2 || path.join(import.meta.dirname, '..', 'resources', 'bin',
  process.platform === 'win32' ? 'win' : `mac-${process.arch}`, process.platform === 'win32' ? 'aria2c.exe' : 'aria2c');

let sharedAria;
export async function aria() {
  sharedAria ||= new Aria2({binary: ariaBinary});
  await sharedAria.start();
  return sharedAria;
}
export async function stopAria() { await sharedAria?.stop(); sharedAria = null; }

// Fixture URLs act as direct Dropbox links in tests.
export const testParse = link => {
  const u = new URL(link);
  return {provider: 'dropbox', original: link, urls: [link], name: decodeURIComponent(u.pathname.split('/').pop()), folder: u.pathname.startsWith('/folder/'), key: link};
};

export async function setup(t, {files = {}, settings = {}, gate, manifest, apiKey = 'AIzaTESTKEY0123456789abcdefgh', fast = 20, trash, driveCookies, labDeleteVerified} = {}) {
  const fx = await startFixture({files});
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'gob-test-'));
  const dest = path.join(root, 'saved');
  await fs.mkdir(dest);
  const events = [];
  const trashed = [];
  const make = async () => {
    const engine = new Engine({
      dataDir: path.join(root, 'data'), aria: await aria(), emit: e => events.push(e),
      trash: trash || (async file => { trashed.push(file); await fs.rm(file, {force: true}); }),
      settings: () => settings, sleep: (ms, v, o) => delay(Math.max(1, ms / fast), v, o),
      driveApiKey: apiKey,
      ...(driveCookies ? {driveCookies} : {}),
      ...(labDeleteVerified ? {labDeleteVerified} : {}),
      gate: gate || new ProviderGate({unitMs: 200, spacing: [5, 10]}),
      providers: {
        dropbox: {parse: testParse, allow: () => true, list: async () => manifest(fx)},
        drive: {apiBase: `${fx.base}/drive/v3`, usercontent: `${fx.base}/drive/download`, allow: () => true}
      }
    });
    await engine.load();
    return engine;
  };
  let engine;
  try { engine = await make(); } catch (error) {
    await fx.close();
    await fs.rm(root, {recursive: true, force: true}).catch(() => {});
    throw error;
  }
  t.after(async () => {
    await engine.shutdown();
    await fx.close();
    await fs.rm(root, {recursive: true, force: true}).catch(() => {});
  });
  return {fx, root, dest, engine, events, trashed, make};
}

export async function until(fn, {timeout = 60000, every = 50} = {}) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const value = await fn();
    if (value) return value;
    await delay(every);
  }
  throw new Error('Timed out waiting for condition.');
}

export const settled = async (engine, id, timeout) => {
  try {
    return await until(() => {
      const job = engine.jobs.get(id);
      return job && !engine.running.has(id) && ['Completed', 'Failed', 'Paused', 'Quota', 'Interrupted'].includes(job.status) && job;
    }, {timeout});
  } catch (error) {
    const job = engine.jobs.get(id);
    const log = await fs.readFile(path.join(engine.dataDir, 'jobs', id, 'download.log.txt'), 'utf8').catch(() => '');
    throw new Error(`Timed out: ${job?.status} ${job?.message} ${JSON.stringify(job?.metrics)}
${log.slice(-3000)}`);
  }
};

export const readLog = async (root, id) => fs.readFile(path.join(root, 'data', 'jobs', id, 'download.log.txt'), 'utf8').catch(() => '');
