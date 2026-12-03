// Demo mode (marketing) must never ship: it lives in app/demo/, which the
// electron-builder file list does not include, and the real renderer never
// references it.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import path from 'node:path';

const root = path.join(import.meta.dirname, '..');
test('demo mode is not packaged and the real renderer never loads it', async () => {
  const yml = await fs.readFile(path.join(root, 'electron-builder.yml'), 'utf8');
  const files = yml.split(/\r?\n/).slice(yml.split(/\r?\n/).indexOf('files:') + 1).filter(l => /^\s+- /.test(l)).map(l => l.trim().slice(2).replace(/"/g, ''));
  assert.ok(files.length && files.every(f => !/demo|scripts/.test(f) && !['**', '**/*'].includes(f)), `packaged files: ${files.join(', ')}`);
  for (const f of ['index.html', 'app.js']) assert.doesNotMatch(await fs.readFile(path.join(root, 'renderer', f), 'utf8'), /demo\/|GOBDEMO|fake-api/);
});
