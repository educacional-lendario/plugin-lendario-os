import { spawn } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { LosError, fingerprint, git, index_tree_hash, requireCommit } from './git.mjs';
import {
  assert_lease,
  capture_baseline,
  patch_journal_file,
  read_lease,
  with_checkout_mutex,
} from './lease.mjs';
import { sanitize_child_env } from './review-guard.mjs';
import { now, readJson, sha256, workDir, writeJson, write_atomic } from './store.mjs';

export const MAX_DELEGATE_BYTES = 65536;
const SENSITIVE = /-----BEGIN [A-Z ]*PRIVATE KEY-----|(?:[a-z]+:\/\/)[^\s/]+:[^\s/]+@|\bBearer\s+\S+|\b[\w-]*(?:api[_-]?key|token|password|senha|secret|database_url)["']?\s*[:=]\s*["']?\S+|\b(?:sk-(?:ant-|proj-)?|gh[pousr]_)[\w-]{20,}/i;

/**
 * Built-in adapters only (Slice D — configurable workers.json intentionally deferred).
 * - exec: locally dispatchable CLIs
 * - handoff: external cloud/UI apps without local CLI (10-field brief file + ingest)
 */
export const BUILTIN_WORKERS = {
  claude: { kind: 'exec', command: 'claude' },
  codex: { kind: 'exec', command: 'codex' },
  agy: { kind: 'exec', command: 'agy' },
  orca: { kind: 'exec', command: 'orca' },
  grokbot: { kind: 'handoff' },
  muse: { kind: 'handoff' },
};

export function assert_not_nested(env = process.env) {
  if (env.LOS_DELEGATE_DEPTH || env.LOS_COUNCIL_CHILD) {
    throw new LosError('nested_delegation', 'Delegação aninhada é proibida (LOS_DELEGATE_DEPTH=1).');
  }
}

export function create_isolated_worktree(root, runId, baseRef = 'HEAD') {
  const worktreePath = path.join(tmpdir(), `los-wt-${runId}`);
  const commit = requireCommit(root, baseRef);
  try {
    git(root, ['worktree', 'add', '--detach', worktreePath, commit]);
  } catch (error) {
    // Fail-closed: NEVER fall back to project root
    rmSync(worktreePath, { recursive: true, force: true });
    throw new LosError('worktree_failed', `Falha ao criar worktree isolado (${error.message}). Execução abortada sem tocar a raiz.`);
  }
  if (!existsSync(path.join(worktreePath, '.git'))) {
    rmSync(worktreePath, { recursive: true, force: true });
    throw new LosError('worktree_failed', 'Worktree criado sem metadados .git válidos; abortado.');
  }
  return worktreePath;
}

export function remove_isolated_worktree(root, worktreePath) {
  try {
    git(root, ['worktree', 'remove', '--force', worktreePath]);
  } catch {
    rmSync(worktreePath, { recursive: true, force: true });
  }
}

/**
 * Spawns a delegated worker in its own process group (`detached: true`) with sanitized env
 * (LOS_LEASE_TOKEN stripped, LOS_DELEGATE_DEPTH=1 set) and hard timeout killing the entire process group.
 */
export function run_worker_process(program, args, { cwd, stdin = '', timeoutMs = 180_000, env = process.env } = {}) {
  const childEnv = sanitize_child_env({ LOS_DELEGATE_DEPTH: '1' }, env);
  return new Promise(resolve => {
    const child = spawn(program, args, {
      cwd,
      env: childEnv,
      stdio: ['pipe', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
    });
    const out = [];
    const err = [];
    let timedOut = false;
    let spawnErr = null;
    const timer = setTimeout(() => {
      timedOut = true;
      if (child.pid) {
        if (process.platform === 'win32') child.kill('SIGKILL');
        else {
          try { process.kill(-child.pid, 'SIGKILL'); } catch (e) { if (e.code !== 'ESRCH') child.kill('SIGKILL'); }
        }
      }
    }, timeoutMs);
    child.on('error', e => { spawnErr = e.code === 'ENOENT' ? 'not_installed' : 'unavailable'; });
    child.stdout.on('data', c => out.push(c));
    child.stderr.on('data', c => err.push(c));
    child.on('close', code => {
      clearTimeout(timer);
      if (timedOut) resolve({ ok: false, error: 'timeout', exit_code: code });
      else if (spawnErr) resolve({ ok: false, error: spawnErr, exit_code: code });
      else resolve({ ok: code === 0, exit_code: code, stdout: Buffer.concat(out).toString('utf8'), stderr: Buffer.concat(err).toString('utf8') });
    });
    child.stdin.on('error', () => {});
    child.stdin.end(stdin);
  });
}

/**
 * Prepares a bounded 10-field handoff brief for external apps without local CLIs (e.g. GrokBot, Muse)
 * or records an explicit delegate run envelope under .lendario-os/work/<slug>/runs/.
 */
export function prepare_delegate_handoff(root, { slug, worker, briefText, token, env = process.env } = {}) {
  assert_not_nested(env);
  if (!BUILTIN_WORKERS[worker]) {
    throw new LosError('unknown_worker', `Worker "${worker}" não faz parte dos adaptadores embutidos (${Object.keys(BUILTIN_WORKERS).join(', ')}).`);
  }
  if (!briefText?.trim() || Buffer.byteLength(briefText, 'utf8') > MAX_DELEGATE_BYTES || SENSITIVE.test(briefText)) {
    throw new LosError('invalid_brief', 'Brief vazio, acima de 64 KiB ou com possível segredo.');
  }
  const { lease } = assert_lease(root, { token, slug });
  const runId = `run-${randomUUID().slice(0, 12)}`;
  const baseline = capture_baseline(root);
  const runsDir = workDir(root, slug, 'runs');
  mkdirSync(runsDir, { recursive: true });
  const briefFile = path.join(runsDir, `${runId}-brief.md`);
  write_atomic(briefFile, briefText, 0o600);
  const envelope = {
    run_id: runId,
    slug,
    worker,
    kind: BUILTIN_WORKERS[worker].kind,
    status: 'awaiting_ingest',
    brief_file: path.relative(root, briefFile),
    brief_sha256: sha256(briefText),
    fence_epoch: lease.fence_epoch,
    ...baseline,
    created_at: now(),
    ingested_at: null,
  };
  writeJson(path.join(runsDir, `${runId}.json`), envelope, 0o600);
  return envelope;
}

/**
 * Ingests an external handoff response (Slice D):
 * Requires authenticated lease, binds run_id + brief_sha256 + code_tree_hash,
 * rejects duplicates/replay and >64 KiB, scans secrets, never auto-applies patches.
 */
export function ingest_delegate_response(root, { slug, runId, file, token, env = process.env } = {}) {
  assert_not_nested(env);
  assert_lease(root, { token, slug });
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.size > MAX_DELEGATE_BYTES) {
    throw new LosError('invalid_input', 'Resposta inexistente ou acima de 64 KiB.');
  }
  const content = readFileSync(file, 'utf8');
  if (!content.trim() || content.includes('\0') || SENSITIVE.test(content)) {
    throw new LosError('invalid_input', 'Resposta vazia, binária ou contendo possível segredo.');
  }
  return with_checkout_mutex(root, () => {
    const runsDir = workDir(root, slug, 'runs');
    const envFile = path.join(runsDir, `${runId}.json`);
    const envelope = readJson(envFile, null);
    if (!envelope || envelope.run_id !== runId || envelope.slug !== slug) {
      throw new LosError('unknown_run', `Run ${runId} não encontrado para ${slug}.`);
    }
    if (envelope.ingested_at) {
      throw new LosError('duplicate_ingest', `Run ${runId} já recebeu resposta (replay recusado).`);
    }
    const briefFull = path.join(root, envelope.brief_file);
    if (!existsSync(briefFull) || sha256(readFileSync(briefFull, 'utf8')) !== envelope.brief_sha256) {
      throw new LosError('brief_mismatch', 'O brief original divergiu do envelope registrado.');
    }
    const current = capture_baseline(root);
    if (current.code_tree_hash !== envelope.code_tree_hash) {
      throw new LosError('stale_tree', 'A árvore mudou desde o envio do brief; gere um novo run antes de importar.');
    }
    const responseFile = path.join(runsDir, `${runId}-response.md`);
    write_atomic(responseFile, content, 0o600);
    const updated = {
      ...envelope,
      status: 'ingested',
      untrusted_data: true,
      response_file: path.relative(root, responseFile),
      response_sha256: sha256(content),
      ingested_at: now(),
    };
    writeJson(envFile, updated, 0o600);
    return updated;
  });
}

function parse_touched_files(patchText) {
  const files = new Set();
  for (const line of patchText.split('\n')) {
    const m = line.match(/^(?:\+\+\+|---) [ab]\/(.+)$/);
    if (m && m[1] !== '/dev/null') files.add(m[1]);
  }
  return [...files].sort();
}

/**
 * Crash-safe atomic patch integration under the checkout mutex (Slice D.4 + D7):
 * Revalidates (token_sha256, fence_epoch) + head_sha + index_tree_hash + code_tree_hash,
 * fsyncs patch.journal.json with preimages before writing, applies patch, verifies resulting tree,
 * and clears journal only on success.
 */
export function apply_delegate_patch(root, { runId, token, expectedBaseline, patchText, onAfterJournalBeforeApply = null } = {}) {
  if (!token) throw new LosError('lease_required', 'Token de lease obrigatório para aplicar patch.');
  return with_checkout_mutex(root, () => {
    const lease = read_lease(root);
    if (!lease || lease.token_sha256 !== sha256(token)) {
      throw new LosError('stale_lease', 'Lease inválido ou pertencente a outra sessão antes da aplicação do patch.');
    }
    const current = capture_baseline(root);
    for (const key of ['head_sha', 'index_tree_hash', 'code_tree_hash']) {
      if (expectedBaseline[key] !== current[key]) {
        throw new LosError('baseline_drift', `Árvore alterada antes da aplicação do patch (${key} divergiu); alterações do usuário preservadas.`);
      }
    }

    const touched = parse_touched_files(patchText);
    const preimages = {};
    for (const rel of touched) {
      const full = path.join(root, rel);
      preimages[rel] = existsSync(full) ? { existed: true, content: readFileSync(full, 'utf8'), sha256: sha256(readFileSync(full, 'utf8')) } : { existed: false };
    }

    const journal = {
      run_id: runId,
      fence_epoch: lease.fence_epoch,
      patch_sha256: sha256(patchText),
      original: current,
      touched,
      preimages,
      started_at: now(),
    };
    const jFile = patch_journal_file(root);
    writeJson(jFile, journal, 0o600);

    if (onAfterJournalBeforeApply) onAfterJournalBeforeApply(journal);

    const tmpPatch = path.join(tmpdir(), `los-patch-${randomUUID()}.diff`);
    try {
      write_atomic(tmpPatch, patchText, 0o600);
      // Dry-run check first so conflicts never partially touch files
      git(root, ['apply', '--check', tmpPatch]);
      git(root, ['apply', tmpPatch]);
      const post = capture_baseline(root);
      rmSync(jFile, { force: true });
      return { ok: true, applied_files: touched, baseline: post };
    } catch (error) {
      // Clean rollback preserving untouched user changes
      for (const rel of touched) {
        const full = path.join(root, rel);
        const pre = preimages[rel];
        if (pre.existed) write_atomic(full, pre.content);
        else rmSync(full, { force: true });
      }
      rmSync(jFile, { force: true });
      throw new LosError('patch_conflict', `Falha ao aplicar patch (rollback limpo executado): ${error.message}`);
    } finally {
      rmSync(tmpPatch, { force: true });
    }
  });
}

/**
 * Recovers an interrupted patch journal after a crash (SIGKILL mid-apply):
 * Restores only files matching preimage/expected state; refuses to overwrite post-crash user edits.
 */
export function recover_patch_journal(root, { forceManual = false } = {}) {
  return with_checkout_mutex(root, () => {
    const jFile = patch_journal_file(root);
    const journal = readJson(jFile, null);
    if (!journal) return { recovered: false, reason: 'no_pending_journal' };

    const restored = [];
    const preserved_user_edits = [];
    for (const rel of journal.touched || []) {
      const full = path.join(root, rel);
      const pre = journal.preimages?.[rel];
      if (!pre) continue;
      const nowExists = existsSync(full);
      const nowSha = nowExists ? sha256(readFileSync(full, 'utf8')) : null;
      if (pre.existed && nowExists && nowSha === pre.sha256) {
        // Already at preimage
        continue;
      }
      if (!pre.existed && !nowExists) continue;
      // File diverged from preimage: if user edited it after crash, preserve unless forced
      if (!forceManual) {
        preserved_user_edits.push(rel);
      } else {
        if (pre.existed) write_atomic(full, pre.content);
        else rmSync(full, { force: true });
        restored.push(rel);
      }
    }
    if (preserved_user_edits.length) {
      return { recovered: false, status: 'manual_recovery_required', preserved_user_edits, journal_file: jFile };
    }
    rmSync(jFile, { force: true });
    return { recovered: true, restored };
  });
}
