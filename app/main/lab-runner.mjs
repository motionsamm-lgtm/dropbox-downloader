// Drive lab, dev builds only (never in packaged GOB): run ONE real Google
// Drive single-file download with the lab data folder's Google session, record
// the result, then delete the downloaded file (it is permanently removed with
// fs.rm, not sent to the Recycle Bin, to free disk space).
//
// The caller must have run `node lab/drive-guard.mjs record <id> <bytes>` first;
// this runner refuses without a matching fresh guard token file.
// Input JSON (GOB_LAB_RUN): {link, destination, guardToken, resultFile}
// The result file never contains the link or the cookies.
import * as fs from 'node:fs/promises';
import path from 'node:path';
import {parseGoogleDriveLink} from './engine/gdrive.mjs';
import {idHash} from '../../lab/drive-guard.mjs';

export async function runLab({engine, google, file, exit}) {
  const spec = JSON.parse(await fs.readFile(file, 'utf8'));
  const result = {startedUtc: new Date().toISOString(), signedIn: google.status().signedIn, source: google.status().source};
  const write = async extra => fs.writeFile(spec.resultFile, JSON.stringify({...result, ...extra}, null, 2));
  try {
    const token = JSON.parse(await fs.readFile(spec.guardToken, 'utf8'));
    if (Date.now() - Date.parse(token.at) > 10 * 60000) throw new Error('Guard token is older than 10 minutes. Run drive-guard record again.');
    const fileId = parseGoogleDriveLink(spec.link).id;
    if (parseGoogleDriveLink(spec.link).folder) throw new Error('The lab runner does single files only (folders re-download missing files on resume).');
    if (token.hash !== idHash(fileId)) throw new Error('Guard token is for a different file.');
    await fs.rm(spec.guardToken, {force: true});   // one token = one attempt
    await fs.mkdir(spec.destination, {recursive: true});
    const id = await engine.start({link: spec.link, destination: spec.destination});
    for (;;) {
      await new Promise(r => setTimeout(r, 5000));
      const job = engine.jobs.get(id);
      if (!job) throw new Error('Job disappeared.');
      if (engine.running.has(id) || ['Queued', 'Checking', 'Listing', 'Downloading', 'Verifying'].includes(job.status)) continue;
      const log = await fs.readFile(path.join(engine.dataDir, 'jobs', id, 'download.log.txt'), 'utf8').catch(() => '');
      const md5ok = /Google Drive MD5 matched/.test(log);
      const out = {finishedUtc: new Date().toISOString(), status: job.status, message: job.message, bytes: job.metrics?.total || 0, md5ok,
        signedInUsed: /Google sign-in used: yes/.test(log) || undefined};
      // Free the disk: only a verified, completed file is deleted, and the
      // job leaves the list so it can never resume or re-download.
      if (job.status === 'Completed' && md5ok && job.target) { await fs.rm(job.target, {force: true}); out.deleted = true; }
      // Cooling counts as the end of this attempt: no automatic retries
      // against Google in a real lab run.
      if (job.status !== 'Completed') await engine.pause(id).catch(() => {});
      await engine.remove(id, {deleteFiles: false}).catch(() => {});
      await write(out);
      break;
    }
  } catch (error) {
    await write({error: error.message});
  }
  exit();
}
