import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, lstatSync, mkdtempSync, mkdirSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';

export const STATE_DIR = '.lendario-os';

export class LosError extends Error {
  constructor(code, message, next) {
    super(message);
    this.code = code;
    this.next = next;
  }
}

export function project_environment(extra = {}) {
  const env = { ...process.env, ...extra };
  delete env.COMPANY_BRAIN_TOKEN;
  delete env.LOS_LEASE_TOKEN;
  return env;
}

export function index_tree_hash(root) {
  try {
    return git(root, ['write-tree']);
  } catch {
    return null;
  }
}

export function git(cwd, args, env = {}) {
  const output = execFileSync('git', args, {
    cwd,
    env: project_environment(env),
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 64 * 1024 * 1024,
  });
  return args.includes('-z') ? output : output.trim();
}

export function repoRoot(cwd = process.cwd()) {
  try {
    return realpathSync(git(cwd, ['rev-parse', '--show-toplevel']));
  } catch {
    throw new LosError('not_a_repository', 'Abra o LendárioOS dentro de um repositório Git.', 'Entre na pasta do projeto ou inicialize o Git em um projeto novo.');
  }
}

/** Shared by every linked worktree of the same clone, so one brain connection covers all of them. */
export function repoKey(root) {
  return realpathSync(path.resolve(root, git(root, ['rev-parse', '--git-common-dir'])));
}

export function resolveCommit(root, ref = 'HEAD') {
  try {
    return git(root, ['rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`]);
  } catch {
    return null;
  }
}

/** Only a resolved commit may reach git. Text such as `--empty` or `--force` is an option, not a revision. */
export function requireCommit(root, ref) {
  const commit = resolveCommit(root, ref);
  if (!commit) throw new LosError('unknown_commit', 'A referência informada não é um commit deste repositório.', 'Informe um commit existente.');
  return commit;
}

export const has_conflicts = root => git(root, ['ls-files', '-u']) !== '';

export const project_files = root => git(root, ['ls-files', '--cached', '--others', '--exclude-standard', '-z'])
  .split('\0').filter(name => name && !name.startsWith(STATE_DIR + '/'));

export function work_diff(root, base) {
  const ref = base && requireCommit(root, base);
  const exclude = ':(exclude,top)' + STATE_DIR;
  const stat = ref ? git(root, ['diff', '--stat', '--no-ext-diff', ref, '--', '.', exclude]) : '';
  const patch = ref ? git(root, ['diff', '--no-ext-diff', ref, '--', '.', exclude]) : '';
  const untracked = git(root, ['ls-files', '--others', '--exclude-standard', '-z', '--', '.', exclude])
    .split('\0').filter(Boolean);
  return { stat, patch, untracked };
}

// Ignored fixtures can change a test result. Never read their contents or put them in Git.
function record_ignored(root, hash) {
  const files = git(root, ['ls-files', '--others', '--ignored', '--exclude-standard', '-z',
    '--', '.', ':(exclude,top)' + STATE_DIR, ':(exclude,glob)**/node_modules/**']);
  for (const name of files.split('\0')) {
    if (!name) continue;
    const info = lstatSync(path.join(root, name), { bigint: true, throwIfNoEntry: false });
    if (info) hash.update(`${path.join(root, name)}\0${info.ino}:${info.size}:${info.ctimeNs}:${info.mtimeNs}\0`);
  }
}

export function test_snapshot(root, changes = []) {
  const ignored = createHash('sha256');
  const tree = fingerprint(root, undefined, changes, ignored);
  return { tree, ignored_stamp: ignored.digest('hex') };
}

/**
 * Content hash of the project as Git stores it, without LendárioOS state. Committing does not change it.
 * Repositories inside the project count by content too. Ignored files do not count, so `finish` runs the checks again.
 * With `ref`, hashes that commit. Without it, hashes the working tree, including untracked files that are not ignored.
 * Uses a temporary index and object folder: the user's staging area and repository stay untouched.
 */
export function fingerprint(root, ref, exclude_files = [], ignored) {
  if (ignored) record_ignored(root, ignored);
  const tmp = mkdtempSync(path.join(tmpdir(), 'los-'));
  try {
    const index = path.join(tmp, 'index');
    const objects = path.join(tmp, 'objects');
    mkdirSync(path.join(objects, 'info'), { recursive: true });
    // A file, not GIT_ALTERNATE_OBJECT_DIRECTORIES: the variable breaks on paths with a colon.
    writeFileSync(path.join(objects, 'info', 'alternates'), `${path.resolve(root, git(root, ['rev-parse', '--git-path', 'objects']))}\n`);
    const env = {
      GIT_INDEX_FILE: index,
      GIT_OBJECT_DIRECTORY: objects,
    };
    if (ref) {
      git(root, ['read-tree', requireCommit(root, ref)], env);
    } else {
      const current = path.resolve(root, git(root, ['rev-parse', '--git-path', 'index']));
      if (existsSync(current)) {
        const { mtimeMs } = statSync(current);
        copyFileSync(current, index);
        // Git compares this time with each file to notice edits made in the same second. A newer copy would hide them.
        utimesSync(index, Math.floor(mtimeMs / 1000), Math.floor(mtimeMs / 1000));
      }
      git(root, ['add', '-A', '--', '.'], env);
    }
    git(root, ['rm', '-r', '-q', '--cached', '--ignore-unmatch', '--', STATE_DIR], env);
    if (exclude_files.length) {
      git(root, ['rm', '-q', '-f', '--cached', '--ignore-unmatch', '--', ...exclude_files.map(name => ':(literal)' + name)], env);
    }
    const nested = git(root, ['ls-files', '-s', '-z'], env).split('\0').filter(row => row.startsWith('160000 ')).flatMap(row => {
      const [, commit, name] = row.match(/^160000 (\w+) \d\t([\s\S]*)$/);
      const folder = path.join(root, name);
      if (!existsSync(path.join(folder, '.git')) || (ref && !resolveCommit(folder, commit))) return [];
      git(root, ['rm', '-q', '-f', '--cached', '--', `:(literal)${name}`], env); // Its content replaces its commit id.
      return [[name, fingerprint(folder, ref ? commit : undefined, [], ignored)]];
    });
    const tree = git(root, ['write-tree'], env);
    return nested.length ? createHash('sha256').update(JSON.stringify([tree, nested])).digest('hex') : tree;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
