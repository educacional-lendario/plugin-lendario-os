import { closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import path from 'node:path';
import { LosError, STATE_DIR } from './git.mjs';
import { authorship } from './signature.mjs';

export const SCHEMA_VERSION = 1;
export const SLUG = /^(?=.{1,64}$)[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const sha256 = text => createHash('sha256').update(text).digest('hex');
export const now = () => new Date().toISOString();

export function readJson(file, fallback) {
  if (!existsSync(file)) return fallback;
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    throw new LosError('invalid_json', `JSON inválido em ${file}.`, 'Confira o arquivo e o histórico do Git.');
  }
}

export function writeJson(file, value, mode) {
  write_atomic(file, `${JSON.stringify(value, null, 2)}\n`, mode);
}

const DARWIN_SYSTEM_LINKS = new Set(['/var', '/tmp', '/etc']);

function assert_no_symlink_chain(target) {
  const resolved = path.resolve(target);
  const parts = resolved.split(path.sep);
  let cur = resolved.startsWith(path.sep) ? path.sep : '';
  for (const part of parts) {
    if (!part) continue;
    cur = path.join(cur, part);
    if (process.platform === 'darwin' && DARWIN_SYSTEM_LINKS.has(cur)) continue;
    const stat = lstatSync(cur, { throwIfNoEntry: false });
    if (stat?.isSymbolicLink()) {
      throw new LosError('unsafe_path', `Confira o link simbólico em ${cur} antes de continuar.`);
    }
  }
}

export function write_atomic(file, content, mode) {
  assert_no_symlink_chain(file);
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${randomUUID()}.tmp`;
  let fd;
  try {
    fd = openSync(tmp, 'wx', mode);
    writeFileSync(fd, content);
    fsyncSync(fd);
    closeSync(fd);
    fd = null;
    renameSync(tmp, file);
  } catch (error) {
    if (fd !== null && fd !== undefined) {
      try { closeSync(fd); } catch {}
    }
    rmSync(tmp, { force: true });
    throw error;
  }
}

// Work records can arrive from a clone. A symlink in any component could point at an unrelated file.
export function state_path(root, ...parts) {
  return project_path(root, STATE_DIR, ...parts);
}

export function project_path(root, ...parts) {
  let file = root;
  for (const part of parts) {
    if (!part || path.basename(part) !== part || part === '.' || part === '..') throw new LosError('unsafe_path', 'Caminho de entrega inválido.');
    file = path.join(file, part);
    if (lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()) {
      throw new LosError('unsafe_path', `Confira o link simbólico em ${file} antes de continuar.`);
    }
  }
  return file;
}

export const projectConfigFile = root => state_path(root, 'config.json');
export function readProjectConfig(root) {
  const stored = readJson(projectConfigFile(root), {});
  const { schema_version = SCHEMA_VERSION, checks = [], brain_project_id = null } = stored ?? {};
  if (!stored || typeof stored !== 'object' || Array.isArray(stored) || schema_version !== SCHEMA_VERSION ||
      !Array.isArray(checks) || checks.some(value => typeof value !== 'string' || !value.trim()) ||
      (brain_project_id !== null && (typeof brain_project_id !== 'string' || !brain_project_id.trim()))) {
    throw new LosError('invalid_config', 'Confira a versão, os comandos de teste e o projeto em .lendario-os/config.json.');
  }
  return { schema_version, checks, brain_project_id };
}

/** Machine settings stay outside every repository, so a cloned project cannot redirect a token or a program. */
export const machineConfigFile = (env = process.env) =>
  path.join(env.LOS_HOME || path.join(homedir(), '.lendario-os'), 'config.json');
export const readMachineConfig = env => ({ repositories: {}, ...readJson(machineConfigFile(env), {}) });
export const council_file = () => path.join(path.dirname(machineConfigFile()), 'council.json');
export const council_enabled = () => readJson(council_file(), {})?.enabled === true;

export function update_connections(env, change) {
  const file = machineConfigFile(env);
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  return with_lock(file + '.lock', () => {
    const config = readMachineConfig(env);
    change(config.repositories);
    writeJson(file, config, 0o600);
  });
}

export function workDir(root, slug, ...parts) {
  if (!SLUG.test(slug || '')) {
    throw new LosError('invalid_slug', 'Use letras minúsculas, números e hífens no identificador, como invoice-export.');
  }
  return state_path(root, 'work', slug, ...parts);
}

function valid_activity({ activity, priority, status, previous_cycles }) {
  if (priority !== undefined && (!Number.isSafeInteger(priority) || priority < 1)) return false;
  const text = value => typeof value === 'string' && Boolean(value.trim());
  const time = value => text(value) && Number.isFinite(Date.parse(value));
  if (previous_cycles !== undefined && (!Array.isArray(previous_cycles) ||
    !previous_cycles.every(cycle => time(cycle?.done_at) && valid_activity({ activity: cycle, status: 'done' })))) return false;
  if (activity === undefined) return true;
  if (!text(activity?.owner) || !time(activity.started_at) || !Array.isArray(activity.waits)) return false;
  return activity.waits.every((wait, i) => text(wait?.by) && text(wait.reason) && time(wait.started_at)
    && (wait.resumed_at === undefined ? status === 'open' && i === activity.waits.length - 1 : time(wait.resumed_at)));
}

export function readWork(root, slug) {
  const state = readJson(workDir(root, slug, 'state.json'), null);
  if (!state) throw new LosError('unknown_work', `Entrega ${slug} não encontrada.`, 'los status');
  if (state.schema_version !== SCHEMA_VERSION) {
    throw new LosError('unsupported_schema', `Outra versão do LendárioOS gravou ${slug}.`, 'Confira a versão do plugin.');
  }
  const ids = new Set();
  const valid_tickets = Array.isArray(state.tickets) && state.tickets.every((ticket, index) => {
    if (ticket?.id !== String(index + 1).padStart(2, '0') || !['open', 'done'].includes(ticket.status) || !valid_activity(ticket) ||
        !Array.isArray(ticket.blocked_by) || !ticket.blocked_by.every(id => ids.has(id))) return false;
    ids.add(ticket.id);
    return true;
  });
  if (!valid_tickets || state.slug !== slug || !['quick', 'full'].includes(state.route) ||
      (state.wip_limit != null && (!Number.isSafeInteger(state.wip_limit) || state.wip_limit < 1)) ||
      !['open', 'done', 'abandoned'].includes(state.status) || !Array.isArray(state.verifications) ||
      !Array.isArray(state.reviews) || state.reviews.some(review => !['pass', 'changes'].includes(review?.verdict))) {
    throw new LosError('invalid_state', `O registro de ${slug} contém dados inconsistentes.`, 'Confira state.json e o histórico do Git.');
  }
  return state;
}

export function listWork(root) {
  const base = state_path(root, 'work');
  if (!existsSync(base)) return [];
  return readdirSync(base, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && SLUG.test(entry.name) && existsSync(path.join(base, entry.name, 'state.json')))
    .map(entry => entry.name)
    .sort();
}

function owner_is_gone(lock) {
  try {
    const pid = Number(readFileSync(lock, 'utf8'));
    if (!pid) return false;
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return error.code === 'ESRCH';
  }
}

/** One writer at a time. `change` receives the state just read from disk, so parallel calls do not lose updates. */
export function with_lock(lock, change) {
  const deadline = Date.now() + 5000;
  for (;;) {
    try {
      const file = openSync(lock, 'wx');
      writeFileSync(file, String(process.pid));
      closeSync(file);
      break;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (Date.now() > deadline) {
        if (owner_is_gone(lock)) throw new LosError('stale_lock', 'A gravação anterior foi interrompida.', `Apague ${lock} e repita.`);
        throw new LosError('locked', 'Outro processo está gravando. Confira o estado antes de tentar novamente.', lock);
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
    }
  }
  try {
    return change();
  } finally {
    rmSync(lock, { force: true });
  }
}

export function receipt_path(root, file) {
  const base = path.dirname(machineConfigFile());
  return project_path(base, 'provenance', sha256(path.resolve(root)), sha256(path.relative(root, file)) + '.json');
}

export function record_artifact(root, file, content, step, inputs = [], author) {
  const target = receipt_path(root, file);
  const digest = sha256(content);
  const declared = Boolean(author);
  const signature = author ?? authorship(root, {}, process.env, true);
  mkdirSync(path.dirname(target), { recursive:true, mode:0o700 });
  return with_lock(target + '.lock', () => {
    const rows = readJson(target, []);
    const previous = rows.at(-1);
    if (previous?.content_sha256 === digest) {
      if (declared && (previous.model !== signature.model || previous.harness !== signature.harness ||
          previous.generated_at !== signature.generated_at || previous.step !== step || JSON.stringify(previous.inputs) !== JSON.stringify(inputs))) {
        throw new LosError('attribution_conflict','Esta edição já possui autoria e fontes. Preserve a versão anterior.');
      }
      return;
    }
    rows.push({ ...signature, step, content_sha256:digest, inputs, previous_sha256:previous?.content_sha256 ?? null });
    writeJson(target, rows, 0o600);
  });
}

export function write_record(root, file, value, step, inputs) {
  const body = JSON.stringify(value, null, 2) + '\n';
  write_atomic(file, body);
  record_artifact(root, file, body, step, inputs);
}

export function updateWork(root, slug, change) {
  const dir = workDir(root, slug);
  if (!existsSync(dir)) throw new LosError('unknown_work', 'Entrega não encontrada.', 'los status');
  return with_lock(path.join(dir, '.lock'), () => {
    const state = readWork(root, slug);
    const result = change(state);
    state.updated_at = now();
    const inputs = ['spec.md', ...state.tickets.map(ticket => 'tickets/' + ticket.id + '.md')].flatMap(name => {
      const source = project_path(dir, ...name.split('/'));
      return existsSync(source) ? [{ source:path.relative(root, source), sha256:sha256(readFileSync(source)) }] : [];
    });
    write_record(root, path.join(dir, 'state.json'), state, 'work_state', inputs);
    return result ?? state;
  });
}
