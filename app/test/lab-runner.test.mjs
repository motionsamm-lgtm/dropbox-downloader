// Drive lab: the dev-only real-run harness, exercised against the fixture.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import path from 'node:path';
import {setup, stopAria} from './helpers.mjs';
import {runLab} from '../main/lab-runner.mjs';
import {idHash} from '../../lab/drive-guard.mjs';

test.after(stopAria);
const link = id => `https://drive.google.com/file/d/${id}/view`;
const google = {status: () => ({signedIn: true, source: 'window'})};

async function run(t, {id, mode, tokenFor = id, folder = false}) {
  const files = {[id]: {name: `${id}.mp4`, size: 1300000, mode}};
  const ctx = await setup(t, {files, driveCookies: () => 'SID=fixture-signed-in'});
  const spec = {link: folder ? `https://drive.google.com/drive/folders/${id}` : link(id), destination: ctx.dest,
    guardToken: path.join(ctx.root, 'token.json'), resultFile: path.join(ctx.root, 'result.json')};
  await fs.writeFile(spec.guardToken, JSON.stringify({at: new Date().toISOString(), hash: idHash(tokenFor)}));
  await fs.writeFile(path.join(ctx.root, 'spec.json'), JSON.stringify(spec));
  await new Promise(resolve => runLab({engine: ctx.engine, google, file: path.join(ctx.root, 'spec.json'), exit: resolve}));
  return {...ctx, result: JSON.parse(await fs.readFile(spec.resultFile, 'utf8')), token: spec.guardToken};
}

test('lab run: verified file is deleted, job removed, token used up, no link in the result', async t => {
  const {result, dest, engine, token} = await run(t, {id: 'labfile0001', mode: 'signedin'});
  assert.equal(result.status, 'Completed', result.message);
  assert.equal(result.md5ok, true);
  assert.equal(result.deleted, true);
  await assert.rejects(fs.stat(path.join(dest, 'labfile0001.mp4')));
  assert.equal(engine.jobs.size, 0);
  await assert.rejects(fs.stat(token));
  assert.doesNotMatch(JSON.stringify(result), /labfile0001|drive\.google|SID=/);
});

test('lab run: refuses a token for another file, and folders', async t => {
  assert.match((await run(t, {id: 'labfile0002', mode: 'signedin', tokenFor: 'other'})).result.error, /different file/);
  assert.match((await run(t, {id: 'labfold0003', mode: 'signedin', folder: true})).result.error, /single files only/);
});
