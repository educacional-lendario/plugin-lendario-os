import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { LosError, STATE_DIR, fingerprint, git, index_tree_hash, resolveCommit } from './git.mjs';
import { checkout_epoch_file, checkout_lease_file, liveness_file, runtime_path } from './lease.mjs';
import { sha256 } from './store.mjs';

export function sanitize_child_env(extra = {}, base = process.env) {
  const { HOME, USER, LANG, TMPDIR, PATH } = base;
  const paths = (PATH ?? '').split(path.delimiter).filter(dir => path.isAbsolute(dir) &&
    !dir.split(path.sep).includes('node_modules') && path.resolve(dir) !== process.cwd());
  const env = { HOME, USER, LANG, TMPDIR, PATH: paths.join(path.delimiter), ...extra };
  delete env.LOS_LEASE_TOKEN;
  delete env.COMPANY_BRAIN_TOKEN;
  return env;
}

function hash_directory_excluding(dir, excludeAbsSet, hash) {
  if (!existsSync(dir)) return;
  const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (excludeAbsSet.has(full)) continue;
    if (entry.isSymbolicLink()) {
      hash.update(`LINK:${full}\0`);
    } else if (entry.isDirectory()) {
      hash_directory_excluding(full, excludeAbsSet, hash);
    } else if (entry.isFile()) {
      const content = readFileSync(full);
      hash.update(`FILE:${full}:${sha256(content)}\0`);
    }
  }
}

function hash_ignored_files(root) {
  const hash = createHash('sha256');
  const files = git(root, ['ls-files', '--others', '--ignored', '--exclude-standard', '-z',
    '--', '.', ':(exclude,top)' + STATE_DIR, ':(exclude,glob)**/node_modules/**']);
  for (const name of files.split('\0').filter(Boolean).sort()) {
    const full = path.join(root, name);
    const info = lstatSync(full, { bigint: true, throwIfNoEntry: false });
    if (!info) continue;
    if (info.isFile() && info.size <= 1024n * 1024n) {
      hash.update(`${name}\0${sha256(readFileSync(full))}\0`);
    } else {
      hash.update(`${name}\0${info.ino}:${info.size}:${info.ctimeNs}:${info.mtimeNs}\0`);
    }
  }
  return hash.digest('hex');
}

export function runtime_file_hashes(root, slug = null) {
  const files = [
    checkout_lease_file(root),
    checkout_epoch_file(root),
    ...(slug ? [liveness_file(root, slug)] : []),
  ];
  const result = {};
  for (const file of files) {
    result[file] = existsSync(file) ? sha256(readFileSync(file)) : null;
  }
  return result;
}

/**
 * Full reviewer isolation manifest (Slice B):
 * Covers HEAD + index_tree_hash + code_tree_hash + ignored files + all .lendario-os/ files
 * EXCEPT .lendario-os/runtime/ and runs/liveness.jsonl (which are separately hash-latched).
 */
export function capture_isolation_manifest(root, { slug = null } = {}) {
  const stateDir = path.join(root, STATE_DIR);
  const exclude = new Set([runtime_path(root)]);
  if (slug) exclude.add(liveness_file(root, slug));
  const eosHash = createHash('sha256');
  hash_directory_excluding(stateDir, exclude, eosHash);
  return {
    head_sha: resolveCommit(root, 'HEAD'),
    index_tree_hash: index_tree_hash(root),
    code_tree_hash: fingerprint(root),
    ignored_hash: hash_ignored_files(root),
    los_non_runtime_hash: eosHash.digest('hex'),
  };
}

export function verify_isolation_manifest(root, before, { slug = null, expectedRuntimeHashes = null, heartbeatError = null } = {}) {
  if (heartbeatError) {
    throw new LosError('reviewer_mutation', `Adulteração de runtime detectada durante a revisão: ${heartbeatError.message}`);
  }
  const after = capture_isolation_manifest(root, { slug });
  for (const key of ['head_sha', 'index_tree_hash', 'code_tree_hash', 'ignored_hash', 'los_non_runtime_hash']) {
    if (before[key] !== after[key]) {
      throw new LosError('reviewer_mutation', `O checkout foi alterado durante a revisão (${key} divergiu).`);
    }
  }
  if (expectedRuntimeHashes) {
    const currentRuntime = runtime_file_hashes(root, slug);
    for (const [file, expected] of Object.entries(expectedRuntimeHashes)) {
      if (currentRuntime[file] !== expected) {
        throw new LosError('reviewer_mutation', `Arquivo de runtime adulterado durante a revisão: ${path.basename(file)}.`);
      }
    }
  }
  return { ok: true, manifest: after };
}

/**
 * Pure fail-closed review decision derivation (Slice B):
 * - Zero valid readings, timeout, or malformed output -> "incomplete" (NEVER "pass")
 * - Only same-vendor readings -> vendor_coverage: "SAME-VENDOR", blocks full deliveries with no local override
 * - >=1 valid cross-vendor reading and zero "changes" verdicts -> "accepted"
 */
export function evaluate_review_decision({ author, readings = [], failures = [], critiques = [], route = 'full' } = {}) {
  if (!readings.length) {
    return {
      decision: 'incomplete',
      vendor_coverage: 'NONE',
      blocking_reason: failures.length ? 'all_reviewers_failed' : 'no_valid_readings',
    };
  }
  const crossVendor = readings.filter(r => r.family && r.family !== author);
  const vendor_coverage = crossVendor.length > 0 ? 'CROSS-VENDOR' : 'SAME-VENDOR';
  if (vendor_coverage === 'SAME-VENDOR') {
    return {
      decision: route === 'full' ? 'blocked_same_vendor' : 'changes',
      vendor_coverage,
      blocking_reason: 'same_vendor_only',
    };
  }
  const hasChanges = [...readings, ...critiques].some(r => r.verdict === 'changes');
  return {
    decision: hasChanges ? 'changes' : 'accepted',
    vendor_coverage,
    blocking_reason: hasChanges ? 'reviewer_objections' : null,
  };
}
