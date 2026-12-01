// Job and settings persistence: one folder per job with job.json (atomic
// writes) and a plain-text download log with links and keys redacted.
import * as fs from 'node:fs/promises';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {iso, redact} from './util.mjs';

export const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;

export async function writeJsonAtomic(file, value) {
  const temporary = `${file}.${process.pid}.${Math.random().toString(16).slice(2)}.tmp`;
  await fs.writeFile(temporary, JSON.stringify(value), {mode: 0o600});
  for (let i = 0; ; i++) {
    try { await fs.rename(temporary, file); return; }
    catch (error) {
      // Windows: the target may be briefly locked by antivirus or indexer.
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(error.code) || i >= 20) {
        await fs.unlink(temporary).catch(() => {});
        throw error;
      }
      await delay(50);
    }
  }
}

export async function readJson(file, fallback = null) {
  try { return JSON.parse(await fs.readFile(file, 'utf8')); }
  catch { return fallback; }
}

export class JobStore {
  constructor(root) { this.root = root; this.queues = new Map(); }
  dir(id) { return path.join(this.root, id); }
  file(id, name) { return path.join(this.root, id, name); }
  async init() { await fs.mkdir(this.root, {recursive: true, mode: 0o700}); }
  async create(job) { await fs.mkdir(this.dir(job.id), {recursive: true, mode: 0o700}); await this.save(job); }
  // Serialise writes per job so a slow disk never reorders saves.
  save(job) {
    const previous = this.queues.get(job.id) || Promise.resolve();
    const next = previous.catch(() => {}).then(() => writeJsonAtomic(this.file(job.id, 'job.json'), job));
    this.queues.set(job.id, next);
    return next;
  }
  async loadAll() {
    const jobs = [];
    let names = [];
    try { names = await fs.readdir(this.root); } catch { return jobs; }
    for (const id of names) {
      if (!UUID.test(id)) continue;
      const job = await readJson(this.file(id, 'job.json'));
      if (job?.id === id) jobs.push(job);
    }
    return jobs;
  }
  async log(id, message) {
    try { await fs.appendFile(this.file(id, 'download.log.txt'), `[${iso()}] ${redact(message)}\n`, {mode: 0o600}); }
    catch { /* history is tracked separately; a log failure never stops a transfer */ }
  }
  async archive(id) {
    const removed = path.join(this.root, '..', 'removed');
    await fs.mkdir(removed, {recursive: true, mode: 0o700});
    await fs.rename(this.dir(id), path.join(removed, id)).catch(async () => {
      await fs.rm(this.dir(id), {recursive: true, force: true});
    });
  }
}
