import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { STATE_DIR, LosError, git, resolveCommit } from './git.mjs';

const LARGE_BYTES = 5 * 1024 * 1024;
const SCAN_BYTES = 1024 * 1024;
const SAMPLE = /\.(?:example|sample|template|dist)$/i;
const SECRET_FILE = /^(?:\.env(?:\..+)?|.+\.(?:pem|p12|pfx|key|keystore)|id_(?:rsa|dsa|ecdsa|ed25519)|credentials\.json|service[-_]account.*\.json|\.netrc|\.pgpass)$/i;
const SECRET_TEXT = [
  ['private_key', /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----/],
  ['aws_key', /\bAKIA[0-9A-Z]{16}\b/],
  ['github_token', /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})/],
  ['api_key', /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{32,}/],
  ['google_key', /\bAIza[0-9A-Za-z_-]{35}/],
  ['slack_token', /\bxox[abprs]-[0-9A-Za-z-]{20,}/],
  ['supabase_token', /\bsbp_[0-9a-f]{40}/],
  ['database_url', /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\/[^\s:/@]+:(?!\$|<|\*|password@|senha@)[^\s:/@]{6,}@(?!localhost|127\.0\.0\.1)/i],
];
const OPERATIONS = { merge: ['MERGE_HEAD'], rebase: ['rebase-merge', 'rebase-apply'], cherry_pick: ['CHERRY_PICK_HEAD'], revert: ['REVERT_HEAD'], bisect: ['BISECT_LOG'] };
const DEPLOY_FILES = ['vercel.json', '.vercel', 'netlify.toml', 'fly.toml', 'render.yaml', 'railway.json', 'wrangler.toml', 'wrangler.jsonc', 'app.yaml', 'Procfile'];

const attempt = (root, args) => { try { return git(root, args); } catch { return null; } };

function changes(root, paths) {
  const parts = git(root, ['status', '--porcelain=v1', '-z', '-uall', '--', ...paths]).split('\0');
  const files = [];
  for (let i = 0; i < parts.length; i++) {
    if (!parts[i]) continue;
    const [index, tree] = parts[i];
    const file = { path: parts[i].slice(3), index: index.trim() || null, worktree: tree.trim() || null };
    if (index === 'R' || index === 'C') file.from = parts[++i];
    file.untracked = index === '?';
    file.partial = !file.untracked && index !== ' ' && tree !== ' ';
    files.push(file);
  }
  return files;
}

function added_text(root, file, base) {
  if (file.untracked || !base) return readFileSync(path.join(root, file.path), 'utf8');
  return git(root, ['diff', '--no-ext-diff', '--no-textconv', '--no-color', '-U0', base, '--', file.path])
    .split('\n').filter(line => line.startsWith('+') && !line.startsWith('+++')).map(line => line.slice(1)).join('\n');
}

// Reports the kind and the path. The value never leaves the file.
function warnings(root, file, base) {
  const info = lstatSync(path.join(root, file.path), { throwIfNoEntry: false });
  if (!info) return [];
  if (info.isDirectory()) return [{ code: 'nested_repository', path: file.path }];
  const found = [];
  const name = path.basename(file.path);
  if (SECRET_FILE.test(name) && !SAMPLE.test(name)) found.push({ code: 'secret_file', path: file.path });
  if (info.size > LARGE_BYTES) found.push({ code: 'large_file', path: file.path, bytes: info.size });
  if (!info.isFile()) return found;
  if (info.size > SCAN_BYTES) return [...found, { code: 'not_scanned', path: file.path }];
  const text = added_text(root, file, base);
  if (text.includes('\0')) return found;
  for (const [kind, pattern] of SECRET_TEXT) if (pattern.test(text)) found.push({ code: 'secret_text', kind, path: file.path });
  if (/^<{7} .*$/m.test(text) && /^>{7} .*$/m.test(text)) found.push({ code: 'conflict_marker', path: file.path });
  return found;
}

function push_effects(root) {
  const dir = path.join(root, '.github', 'workflows');
  const workflows = existsSync(dir) ? readdirSync(dir).filter(name => /\.ya?ml$/.test(name)).filter(name =>
    /^\s*(?:push\s*:|-\s*push\s*$|on\s*:\s*(?:push\b|\[[^\]]*\bpush\b))/m.test(readFileSync(path.join(dir, name), 'utf8'))) : [];
  return {
    workflows_on_push: workflows.sort().map(name => '.github/workflows/' + name),
    deploy_files: DEPLOY_FILES.filter(name => existsSync(path.join(root, name))),
  };
}

export function inspect_commit(root, paths = []) {
  const base = resolveCommit(root);
  const branch = attempt(root, ['symbolic-ref', '--quiet', '--short', 'HEAD']);
  const upstream = attempt(root, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}']);
  const counts = upstream && base ? git(root, ['rev-list', '--left-right', '--count', 'HEAD...@{upstream}']).split(/\s+/).map(Number) : null;
  const operation = Object.entries(OPERATIONS).find(([, names]) =>
    names.some(name => existsSync(path.resolve(root, git(root, ['rev-parse', '--git-path', name])))))?.[0] ?? null;
  const files = changes(root, paths.map(name => {
    const relative = path.relative(root, path.resolve(name));
    if (relative.startsWith('..') || path.isAbsolute(relative)) throw new LosError('invalid_path', `“${name}” fica fora do repositório.`, 'Informe uma pasta ou arquivo deste projeto.');
    return ':(top,literal)' + (relative || '.');
  }));
  const conflicts = files.filter(file => /^(?:DD|AU|UD|UA|DU|AA|UU)$/.test((file.index ?? ' ') + (file.worktree ?? ' '))).map(file => file.path);
  const blocked = operation ? 'operation_in_progress' : conflicts.length ? 'conflicts' : !branch ? 'detached_head' : !files.length ? 'nothing_to_commit' : null;
  return {
    ready: blocked === null,
    blocked,
    operation,
    conflicts,
    branch,
    upstream,
    ahead: counts?.[0] ?? null,
    behind: counts?.[1] ?? null,
    remotes: git(root, ['remote']).split('\n').filter(Boolean),
    files: files.map(file => ({ ...file, los_state: file.path.startsWith(STATE_DIR + '/') })),
    warnings: files.filter(file => !conflicts.includes(file.path)).flatMap(file => warnings(root, file, base)),
    push: push_effects(root),
    recent_subjects: base ? git(root, ['log', '-8', '--format=%s']).split('\n') : [],
  };
}
