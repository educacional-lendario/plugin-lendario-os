import { existsSync, lstatSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { LosError, STATE_DIR, fingerprint, git, index_tree_hash, resolveCommit } from './git.mjs';
import { sha256, workDir } from './store.mjs';

export const DIFF_BYTE_LIMIT = 65536;
const DEFAULT_EXCLUDES = ['package-lock.json', 'yarn.lock', 'pnpm-lock.yaml'];

function is_excluded(file, excludePatterns) {
  const base = path.basename(file);
  return excludePatterns.some(pat => file === pat || base === pat || (pat.endsWith('/') && file.startsWith(pat)));
}

/** A base comes from a flag or from state.json. Only a resolved commit may reach git, never text it could read as an option. */
function resolved_base(root, base) {
  const commit = resolveCommit(root, base);
  if (!commit) throw new LosError('unknown_commit', 'A base informada não é um commit deste repositório.', 'Informe --base com um commit existente.');
  return commit;
}

/**
 * Captures a coherent snapshot (Slice C):
 * head_sha, index_tree_hash, code_tree_hash, spec_sha256, and diff (staged + unstaged + untracked,
 * plus detection of staged edits masked by opposite unstaged edits).
 * Re-verifies hashes after capture; fails closed on >65,536 bytes (diff_too_large).
 */
export function capture_coherent_code_snapshot(root, { slug, baseCommit, excludePatterns = DEFAULT_EXCLUDES } = {}) {
  const before = {
    head_sha: resolveCommit(root, 'HEAD'),
    index_tree_hash: index_tree_hash(root),
    code_tree_hash: fingerprint(root),
  };

  const base = baseCommit ? resolved_base(root, baseCommit) : before.head_sha;
  const specFile = slug ? workDir(root, slug, 'spec.md') : null;
  const specText = specFile && existsSync(specFile) ? readFileSync(specFile, 'utf8') : '';
  const spec_sha256 = specText ? sha256(specText) : null;

  const pathspec = ['--', '.', `:(exclude,top)${STATE_DIR}`];
  const stagedPatch = base ? git(root, ['diff', '--cached', base, ...pathspec]) : '';
  const workingPatch = base ? git(root, ['diff', base, ...pathspec]) : '';
  const stagedOnlyDiff = git(root, ['diff', '--cached', ...pathspec]);
  const unstagedDiff = git(root, ['diff', ...pathspec]);

  // Detect staged edits masked by opposite unstaged edits (index differs from HEAD, working tree matches HEAD)
  const masked_staged = Boolean(stagedOnlyDiff && unstagedDiff && !workingPatch);

  const untracked = git(root, ['ls-files', '--others', '--exclude-standard', '-z', '--', '.', `:(exclude,top)${STATE_DIR}`])
    .split('\0').filter(Boolean).sort();

  const excluded_files = [];
  const included_untracked = [];
  for (const name of untracked) {
    if (is_excluded(name, excludePatterns)) {
      excluded_files.push({ file: name, reason: 'excluded_pattern' });
      continue;
    }
    const full = path.join(root, name);
    const info = lstatSync(full, { throwIfNoEntry: false });
    if (!info?.isFile()) continue;
    const raw = readFileSync(full);
    if (raw.includes(0)) {
      excluded_files.push({ file: name, reason: 'binary' });
      continue;
    }
    included_untracked.push(`### ${name}\n\n${raw.toString('utf8')}`);
  }

  const sections = [];
  if (workingPatch) sections.push(workingPatch);
  if (masked_staged) sections.push(`## Staged (masked by unstaged)\n\n${stagedPatch}`);
  if (included_untracked.length) sections.push(`## Untracked\n\n${included_untracked.join('\n\n')}`);
  const diff_text = sections.join('\n\n');
  const diff_bytes = Buffer.byteLength(diff_text, 'utf8');

  if (diff_bytes > DIFF_BYTE_LIMIT) {
    throw new LosError(
      'diff_too_large',
      `O diff excede o limite rígido de ${DIFF_BYTE_LIMIT} bytes (${diff_bytes} bytes). Fatie a entrega em partes menores.`,
      'Nunca truncar silenciosamente; divida a entrega em fatias menores.',
    );
  }

  const after = {
    head_sha: resolveCommit(root, 'HEAD'),
    index_tree_hash: index_tree_hash(root),
    code_tree_hash: fingerprint(root),
  };
  if (before.head_sha !== after.head_sha || before.index_tree_hash !== after.index_tree_hash || before.code_tree_hash !== after.code_tree_hash) {
    throw new LosError('snapshot_drift', 'A árvore mudou durante a captura do snapshot de código; repita a revisão.');
  }

  return {
    base_commit: base,
    head_sha: after.head_sha,
    index_tree_hash: after.index_tree_hash,
    code_tree_hash: after.code_tree_hash,
    spec_sha256,
    diff_sha256: sha256(diff_text),
    diff_bytes,
    diff_text,
    masked_staged,
    excluded_files,
  };
}

/**
 * Deterministic pre-LLM gate-diff (Slice C):
 * - Hard-blocks [skip ci] in diff content AND commit messages base_commit..HEAD
 * - Hard-blocks unapproved edits to .lendario-os/work/<slug>/spec.md on full (or when approvedSpecSha is set)
 * - Flags removed/skipped tests unless explicitly justified
 */
export function run_gate_diff(root, {
  slug = null,
  baseCommit = null,
  route = 'full',
  approvedSpecSha = null,
  diffText = '',
  justifiedTestRemovals = [],
} = {}) {
  const blockers = [];
  const warnings = [];

  if (/\[skip ci\]|\[ci skip\]/i.test(diffText)) {
    blockers.push({ code: 'RH_SKIP_CI_DIFF', message: 'Diretiva [skip ci] encontrada no conteúdo do diff.' });
  }

  if (baseCommit) {
    const msgs = git(root, ['log', '--format=%B', `${resolved_base(root, baseCommit)}..HEAD`]);
    if (/\[skip ci\]|\[ci skip\]/i.test(msgs)) {
      blockers.push({ code: 'RH_SKIP_CI_COMMIT', message: 'Diretiva [skip ci] encontrada em mensagem de commit desde base_commit.' });
    }
  }

  if (slug && (route === 'full' || approvedSpecSha)) {
    const specFile = workDir(root, slug, 'spec.md');
    const currentSpecSha = existsSync(specFile) ? sha256(readFileSync(specFile, 'utf8')) : null;
    if (approvedSpecSha && currentSpecSha !== approvedSpecSha) {
      blockers.push({ code: 'RH_SPEC_UNAPPROVED', message: 'spec.md foi alterado sem nova aprovação.' });
    }
  }

  // Detect added .skip() or removed test() lines
  const lines = diffText.split('\n');
  const testFlags = [];
  for (const line of lines) {
    if (/^\+.*\b(?:test|it|describe)\.skip\s*\(/.test(line)) {
      testFlags.push(line.slice(1).trim());
    } else if (/^-\s*(?:test|it)\s*\(/.test(line)) {
      testFlags.push(line.slice(1).trim());
    }
  }
  if (testFlags.length) {
    const justified = new Set(justifiedTestRemovals.map(s => s.trim()).filter(Boolean));
    const unjustified = testFlags.filter(item => !justified.has(item));
    if (unjustified.length) {
      blockers.push({
        code: 'RH_TEST_REMOVAL_UNJUSTIFIED',
        message: `Remoção/skip de testes exige justificativa explícita (${unjustified.length} ocorrência(s)).`,
        items: unjustified,
      });
    } else {
      warnings.push({ code: 'TEST_REMOVAL_JUSTIFIED', count: testFlags.length });
    }
  }

  return { ok: blockers.length === 0, blockers, warnings };
}

/**
 * Strict finish envelope verification (Slice C):
 * Called AFTER project checks run, inside the checkout mutex.
 * - Full (or approvedEnvelope present): verifies head_sha, base_commit, index_tree_hash, code_tree_hash, spec_sha256.
 * - Quick without external envelope: verifies zero mutation during checks + gate-diff passes.
 */
export function verify_finish_envelope(root, {
  slug = null,
  route = 'full',
  baseCommit = null,
  preCheckBaseline,
  approvedEnvelope = null,
  approvedSpecSha = null,
  diffText = '',
  justifiedTestRemovals = [],
} = {}) {
  const current = {
    head_sha: resolveCommit(root, 'HEAD'),
    index_tree_hash: index_tree_hash(root),
    code_tree_hash: fingerprint(root),
    spec_sha256: slug && existsSync(workDir(root, slug, 'spec.md')) ? sha256(readFileSync(workDir(root, slug, 'spec.md'), 'utf8')) : null,
  };

  if (preCheckBaseline) {
    for (const key of ['head_sha', 'index_tree_hash', 'code_tree_hash']) {
      if (preCheckBaseline[key] !== current[key]) {
        throw new LosError('check_mutated_tree', `Os checks finais alteraram o repositório (${key} divergiu durante finish).`);
      }
    }
  }

  if (route === 'full' || approvedEnvelope) {
    if (!approvedEnvelope) {
      throw new LosError('missing_review_envelope', 'Entrega full exige envelope de revisão aprovado antes de concluir.');
    }
    for (const key of ['head_sha', 'index_tree_hash', 'code_tree_hash', 'spec_sha256']) {
      if (approvedEnvelope[key] !== current[key]) {
        throw new LosError('review_envelope_drift', `A entrega divergiu do envelope revisado (${key} mudou após a revisão).`);
      }
    }
    if (baseCommit && approvedEnvelope.base_commit && approvedEnvelope.base_commit !== baseCommit) {
      throw new LosError('review_envelope_drift', 'base_commit divergiu do envelope revisado.');
    }
  }

  const gate = run_gate_diff(root, { slug, baseCommit, route, approvedSpecSha, diffText, justifiedTestRemovals });
  if (!gate.ok) {
    throw new LosError('gate_diff_blocked', gate.blockers.map(b => `${b.code}: ${b.message}`).join(' | '));
  }
  return { ok: true, current, gate };
}
