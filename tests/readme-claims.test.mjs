import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function doctor() {
  try {
    return JSON.parse(execFileSync('node', ['scripts/los.mjs', 'doctor'], { cwd: root, encoding: 'utf8' }));
  } catch (error) {
    return JSON.parse(error.stdout);
  }
}

test('README names only the conflict that doctor actually checks', () => {
  const readme = readFileSync(path.join(root, 'README.md'), 'utf8');
  const names = doctor().checks.map(check => check.name);
  assert.ok(names.includes('aiox'));
  assert.equal(names.includes('sinkra'), false);
  assert.match(readme, /los doctor` aponta o AIOX/);
  assert.doesNotMatch(readme, /detecta conflitos/);
  assert.doesNotMatch(readme, /Sinkra[^\n]*detecta/);
});
