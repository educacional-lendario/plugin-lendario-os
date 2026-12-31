import { execFileSync } from 'node:child_process';
import { appendFileSync, closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { randomBytes, randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import path from 'node:path';
import { LosError, fingerprint, index_tree_hash, resolveCommit } from './git.mjs';
import { now, readJson, sha256, state_path, workDir, writeJson, write_atomic } from './store.mjs';

export const DEFAULT_LEASE_TTL_MS = 15 * 60_000;
export const DEFAULT_MAX_ATTEMPTS = 6;
export const DEFAULT_MAX_WALL_MS = 30 * 60_000;
export const DEFAULT_MAX_TRANSPORT_RETRIES = 2;

export const runtime_path = (root, ...parts) => state_path(root, 'runtime', ...parts);
export const checkout_lock_file = root => runtime_path(root, 'checkout.lock');
export const checkout_epoch_file = root => runtime_path(root, 'checkout.epoch');
export const checkout_lease_file = root => runtime_path(root, 'checkout.lease.json');
export const patch_journal_file = root => runtime_path(root, 'patch.journal.json');

function process_start_time(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return null;
  if (process.platform === 'win32') return null;
  try {
    const out = execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    return out || null;
  } catch {
    return null;
  }
}

function holder_is_proven_dead(meta) {
  if (!meta || !Number.isSafeInteger(meta.pid) || meta.pid <= 0) return false;
  try {
    process.kill(meta.pid, 0);
  } catch (error) {
    if (error.code === 'ESRCH') return true;
    return false;
  }
  // PID exists: on POSIX verify start_time to detect PID reuse after crash
  if (meta.start_time && process.platform !== 'win32') {
    const current = process_start_time(meta.pid);
    return current !== null && current !== meta.start_time;
  }
  return false;
}

function read_lock_meta(lockFile) {
  try {
    return JSON.parse(readFileSync(lockFile, 'utf8'));
  } catch {
    return null;
  }
}

/** Writing the holder takes milliseconds. A file still unreadable after this long was left by a crash between create and write. */
const UNREADABLE_LOCK_MS = 10_000;

function lock_is_abandoned(file, meta) {
  if (Number.isSafeInteger(meta?.pid)) return holder_is_proven_dead(meta);
  const info = statSync(file, { throwIfNoEntry: false });
  return Boolean(info) && Date.now() - info.mtimeMs > UNREADABLE_LOCK_MS;
}

function try_reclaim_dead_lock(lockFile) {
  const meta = read_lock_meta(lockFile);
  if (!lock_is_abandoned(lockFile, meta)) return false;
  const reclaimFile = `${lockFile}.reclaim`;
  let fd;
  try {
    fd = openSync(reclaimFile, 'wx');
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    // The process that was reclaiming may have died too. Clear its marker and let the next attempt start over.
    if (lock_is_abandoned(reclaimFile, read_lock_meta(reclaimFile))) rmSync(reclaimFile, { force: true });
    return false;
  }
  try {
    writeFileSync(fd, JSON.stringify({ pid: process.pid, start_time: process_start_time(process.pid), at: now() }));
    closeSync(fd);
    fd = null;
    // Re-read inside serialized reclaim lock and verify exact same dead token
    const fresh = read_lock_meta(lockFile);
    if (fresh?.token === meta?.token && lock_is_abandoned(lockFile, fresh)) {
      rmSync(lockFile, { force: true });
      return true;
    }
    return false;
  } finally {
    if (fd !== null && fd !== undefined) {
      try { closeSync(fd); } catch {}
    }
    rmSync(reclaimFile, { force: true });
  }
}

/**
 * Race-safe short-lived checkout mutex.
 * Never reclaims a lock from a live holder (no age-based theft).
 * Only reclaims when holder is proven dead (ESRCH or POSIX PID start_time mismatch) via serialized reclaim.
 */
export function with_checkout_mutex(root, fn, { timeoutMs = 5000 } = {}) {
  const runtimeDir = runtime_path(root);
  mkdirSync(runtimeDir, { recursive: true });
  // The lease belongs to this machine. Committed, it would lock every clone.
  const ignore = runtime_path(root, '.gitignore');
  if (!existsSync(ignore)) write_atomic(ignore, '*\n');
  const lockFile = checkout_lock_file(root);
  const myToken = randomUUID();
  const myMeta = {
    pid: process.pid,
    start_time: process_start_time(process.pid),
    token: myToken,
    acquired_at: now(),
  };
  const deadline = Date.now() + timeoutMs;

  for (;;) {
    let fd = null;
    try {
      fd = openSync(lockFile, 'wx');
      writeFileSync(fd, JSON.stringify(myMeta));
      closeSync(fd);
      fd = null;
      break;
    } catch (error) {
      if (fd !== null) {
        try { closeSync(fd); } catch {}
        rmSync(lockFile, { force: true });
      }
      if (error.code !== 'EEXIST') throw error;
      if (try_reclaim_dead_lock(lockFile)) continue;
      if (Date.now() > deadline) {
        throw new LosError('lock_busy', 'Outro processo ativo segura o mutex do checkout.', lockFile);
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    }
  }

  try {
    return fn();
  } finally {
    // Only remove if we still own the exact lock token
    const current = read_lock_meta(lockFile);
    if (current?.token === myToken) {
      rmSync(lockFile, { force: true });
    }
  }
}

export function capture_baseline(root) {
  return {
    head_sha: resolveCommit(root, 'HEAD'),
    index_tree_hash: index_tree_hash(root),
    code_tree_hash: fingerprint(root),
  };
}

function read_epoch(root) {
  const file = checkout_epoch_file(root);
  if (!existsSync(file)) return 0;
  const raw = readFileSync(file, 'utf8').trim();
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw new LosError('invalid_epoch', `Epoch corrompido em ${file}.`);
  }
  return parsed;
}

function next_epoch(root) {
  const next = read_epoch(root) + 1;
  write_atomic(checkout_epoch_file(root), `${next}\n`);
  return next;
}

function assert_no_pending_journal(root) {
  const file = patch_journal_file(root);
  if (existsSync(file)) {
    throw new LosError('recovery_required', 'Existe uma aplicação de patch interrompida pendente de recuperação.', file);
  }
}

export function lease_is_expired(lease, nowMs = Date.now()) {
  if (!lease) return true;
  const hb = Date.parse(lease.heartbeat_at || lease.started_at);
  const ttl = Number(lease.ttl_ms || DEFAULT_LEASE_TTL_MS);
  if (!Number.isFinite(hb) || !Number.isFinite(ttl) || ttl <= 0) return true;
  return nowMs - hb > ttl;
}

export function read_lease(root) {
  return readJson(checkout_lease_file(root), null);
}

export function lease_file_sha256(root) {
  const file = checkout_lease_file(root);
  if (!existsSync(file)) return null;
  return sha256(readFileSync(file, 'utf8'));
}

export function acquire_lease(root, { slug = null, host = hostname(), ttlMs = DEFAULT_LEASE_TTL_MS } = {}) {
  if (!Number.isFinite(ttlMs) || ttlMs <= 0) {
    throw new LosError('invalid_arguments', 'TTL do lease deve ser um número positivo em ms.');
  }
  return with_checkout_mutex(root, () => {
    assert_no_pending_journal(root);
    const existing = read_lease(root);
    if (existing && !lease_is_expired(existing)) {
      throw new LosError(
        'lease_held',
        `O checkout já possui lease ativo (epoch ${existing.fence_epoch}, dono ${existing.owner_id}, slug ${existing.slug || 'geral'}).`,
        'Use um git worktree separado ou aguarde a liberação/expiração do lease.',
      );
    }
    const fence_epoch = next_epoch(root);
    const token = randomBytes(32).toString('hex');
    const ts = now();
    const baseline = capture_baseline(root);
    const lease = {
      owner_id: `${host}:${randomUUID().slice(0, 8)}`,
      token_sha256: sha256(token),
      fence_epoch,
      host,
      started_at: ts,
      heartbeat_at: ts,
      ttl_ms: ttlMs,
      slug,
      ...baseline,
    };
    writeJson(checkout_lease_file(root), lease, 0o600);
    return { token, lease, lease_sha256: lease_file_sha256(root) };
  });
}

export function renew_lease(root, { token, slug, updateBaseline = true, expectedLeaseHash = null } = {}) {
  if (!token || typeof token !== 'string') {
    throw new LosError('lease_required', 'Informe LOS_LEASE_TOKEN (ou --token) para autenticar o lease do checkout.');
  }
  return with_checkout_mutex(root, () => {
    assert_no_pending_journal(root);
    const currentHash = lease_file_sha256(root);
    if (expectedLeaseHash && currentHash !== expectedLeaseHash) {
      throw new LosError('runtime_tampered', 'O arquivo de lease foi alterado fora do coordenador durante a execução.');
    }
    const lease = read_lease(root);
    if (!lease || lease.token_sha256 !== sha256(token)) {
      throw new LosError('stale_lease', 'O lease do checkout não pertence mais a esta sessão (dono deslocado ou token inválido).');
    }
    const expired = lease_is_expired(lease);
    const currentBaseline = capture_baseline(root);
    if (expired) {
      if (currentBaseline.head_sha !== lease.head_sha ||
          currentBaseline.index_tree_hash !== lease.index_tree_hash ||
          currentBaseline.code_tree_hash !== lease.code_tree_hash) {
        throw new LosError('baseline_drift', 'O lease expirou e a árvore mudou fora da sessão; adquira um novo lease e revalide.');
      }
    }
    const updated = {
      ...lease,
      heartbeat_at: now(),
      ...(slug !== undefined ? { slug } : {}),
      ...(updateBaseline ? currentBaseline : {}),
    };
    writeJson(checkout_lease_file(root), updated, 0o600);
    return { lease: updated, lease_sha256: lease_file_sha256(root) };
  });
}

export function assert_lease(root, { token, slug, updateBaseline = true, expectedLeaseHash = null } = {}) {
  return renew_lease(root, { token, slug, updateBaseline, expectedLeaseHash });
}

export function release_lease(root, { token } = {}) {
  if (!token || typeof token !== 'string') {
    throw new LosError('lease_required', 'Informe LOS_LEASE_TOKEN (ou --token) para liberar o lease.');
  }
  return with_checkout_mutex(root, () => {
    const lease = read_lease(root);
    if (!lease || lease.token_sha256 !== sha256(token)) {
      throw new LosError('stale_lease', 'Apenas o dono atual do lease pode liberá-lo.');
    }
    rmSync(checkout_lease_file(root), { force: true });
    return { released: true, fence_epoch: lease.fence_epoch };
  });
}

/**
 * Periodic heartbeat outside the mutex for long-running commands (verify, finish, review, delegate).
 * Tracks last coordinator-written lease hash so tampering before renewal is latched immediately.
 */
export function start_heartbeat(root, { token, slug, intervalMs = 30_000, onFailure } = {}) {
  let lastHash = lease_file_sha256(root);
  let tampered = null;
  let stopped = false;

  const timer = setInterval(() => {
    if (stopped) return;
    try {
      const res = renew_lease(root, { token, slug, updateBaseline: false, expectedLeaseHash: lastHash });
      lastHash = res.lease_sha256;
    } catch (error) {
      tampered = error;
      stopped = true;
      clearInterval(timer);
      if (onFailure) onFailure(error);
    }
  }, intervalMs);
  if (typeof timer.unref === 'function') timer.unref();

  return {
    get lastHash() { return lastHash; },
    get error() { return tampered; },
    stop() {
      stopped = true;
      clearInterval(timer);
    },
  };
}

// --- Persistent Hash-Independent Liveness Budget ---

export const liveness_file = (root, slug) => workDir(root, slug, 'runs', 'liveness.jsonl');

function read_liveness_entries(root, slug, stage) {
  const file = liveness_file(root, slug);
  if (!existsSync(file)) return [];
  const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean);
  const all = lines.map(line => JSON.parse(line)).filter(item => item.stage === stage);
  // Only count entries after the latest audited reset for this stage
  let startIdx = 0;
  for (let i = all.length - 1; i >= 0; i--) {
    if (all[i].type === 'reset') {
      startIdx = i + 1;
      break;
    }
  }
  return all.slice(startIdx);
}

export function check_liveness(root, slug, {
  stage,
  target,
  inputs_sha256,
  maxAttempts = DEFAULT_MAX_ATTEMPTS,
  maxWallMs = DEFAULT_MAX_WALL_MS,
  maxTransportRetries = DEFAULT_MAX_TRANSPORT_RETRIES,
} = {}) {
  return with_checkout_mutex(root, () => {
    const entries = read_liveness_entries(root, slug, stage);
    if (entries.length >= maxAttempts) {
      throw new LosError(
        'liveness_budget_exceeded',
        `Orçamento de tentativas (${maxAttempts}) esgotado para ${slug}/${stage}.`,
        `los liveness reset ${slug} --stage ${stage} --reason "<motivo>"`,
      );
    }
    const totalWall = entries.reduce((sum, item) => sum + (Number(item.duration_ms) || 0), 0);
    if (totalWall >= maxWallMs) {
      throw new LosError(
        'liveness_budget_exceeded',
        `Orçamento de tempo (${maxWallMs} ms) esgotado para ${slug}/${stage}.`,
        `los liveness reset ${slug} --stage ${stage} --reason "<motivo>"`,
      );
    }
    const matching = entries.filter(item => item.target === target && item.inputs_sha256 === inputs_sha256);
    if (matching.some(item => item.status === 'completed')) {
      throw new LosError(
        'liveness_tripped',
        `Execução idêntica já concluída para ${slug}/${stage}/${target} (inputs_sha256 ${inputs_sha256.slice(0, 12)}).`,
        'Altere a entrada ou use --reset-budget após revisar o motivo.',
      );
    }
    const transportFails = matching.filter(item => item.status === 'transport_error').length;
    if (transportFails >= maxTransportRetries) {
      throw new LosError(
        'liveness_budget_exceeded',
        `Limite de retries de transporte (${maxTransportRetries}) atingido para ${slug}/${stage}/${target}.`,
      );
    }
    return { ok: true, attempts: entries.length, total_wall_ms: totalWall };
  });
}

export function record_liveness(root, slug, { stage, target, inputs_sha256, status, duration_ms = 0 } = {}) {
  return with_checkout_mutex(root, () => {
    const file = liveness_file(root, slug);
    mkdirSync(path.dirname(file), { recursive: true });
    const entry = { type: 'run', at: now(), stage, target, inputs_sha256, status, duration_ms };
    appendFileSync(file, `${JSON.stringify(entry)}\n`, 'utf8');
    return entry;
  });
}

export function reset_liveness(root, slug, { stage, reason } = {}) {
  if (!stage || !reason?.trim()) {
    throw new LosError('invalid_arguments', 'Informe --stage e --reason para resetar o orçamento de liveness.');
  }
  return with_checkout_mutex(root, () => {
    const file = liveness_file(root, slug);
    mkdirSync(path.dirname(file), { recursive: true });
    const entry = { type: 'reset', at: now(), stage, reason: reason.trim() };
    appendFileSync(file, `${JSON.stringify(entry)}\n`, 'utf8');
    return entry;
  });
}
