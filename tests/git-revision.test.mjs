import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fingerprint, LosError } from '../lib/git.mjs';
import { create_isolated_worktree, remove_isolated_worktree } from '../lib/delegate.mjs';

const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

function repo() {
  const dir = mkdtempSync(path.join(tmpdir(), 'los-rev-'));
  execFileSync('git', ['init', '-q'], { cwd: dir });
  execFileSync('git', ['config', 'user.email', 't@t'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 't'], { cwd: dir });
  writeFileSync(path.join(dir, 'a.txt'), 'hello\n');
  execFileSync('git', ['add', '.'], { cwd: dir });
  execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: dir });
  return dir;
}

test('fingerprint hashes the named commit, and refuses text Git would read as an option', () => {
  const dir = repo();
  try {
    const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim();
    const working = fingerprint(dir);
    assert.equal(fingerprint(dir, head), working);
    assert.equal(fingerprint(dir, 'HEAD'), working);
    assert.throws(() => fingerprint(dir, '--empty'), error => error instanceof LosError && error.code === 'unknown_commit');
    assert.notEqual(working, EMPTY_TREE);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('an isolated worktree starts at a resolved commit, never at a Git option', () => {
  const dir = repo();
  let created = null;
  try {
    const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim();
    created = create_isolated_worktree(dir, 'ok', 'HEAD');
    assert.equal(execFileSync('git', ['rev-parse', 'HEAD'], { cwd: created, encoding: 'utf8' }).trim(), head);
    remove_isolated_worktree(dir, created);
    created = null;
    assert.throws(
      () => { created = create_isolated_worktree(dir, 'force', '--force'); },
      error => error instanceof LosError && error.code === 'unknown_commit',
    );
  } finally {
    if (created) remove_isolated_worktree(dir, created);
    rmSync(dir, { recursive: true, force: true });
  }
});
