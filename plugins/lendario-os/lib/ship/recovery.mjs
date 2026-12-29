import { LosError } from '../git.mjs';
import { now, sha256 } from '../store.mjs';
import { artifact, artifact_fields, artifact_match, field, json_file, utc } from './evidence.mjs';
import { promotion } from './rollout.mjs';

function unchecked() {
  throw new LosError('rollback_unchecked', 'Confira a falha, a prova de Data, a versão dos dados e o artefato de retorno.',
    'los ship recovery');
}

function restore_drill(input) {
  const { isolated, integrity_ok, journey_ok, recovery_seconds, loss_seconds, rto_seconds, rpo_seconds, source } = input ?? {};
  if (![isolated, integrity_ok, journey_ok].every(v => typeof v === 'boolean')
    || ![recovery_seconds, loss_seconds, rto_seconds, rpo_seconds].every(v => Number.isFinite(v) && v >= 0)) {
    throw new LosError('invalid_restore', 'Informe o isolamento, as verificações, os tempos medidos e os objetivos em segundos.');
  }
  return { isolated, integrity_ok, journey_ok, recovery_seconds, loss_seconds, rto_seconds, rpo_seconds,
    source: field(source, 'restore.source'), passed: isolated && integrity_ok && journey_ok
      && recovery_seconds <= rto_seconds && loss_seconds <= rpo_seconds };
}

export function assess_recovery(root, record, values, revision, later) {
  const parent = record.authorization;
  const latest = record.observations.at(-1);
  if (!['deploy', 'rollback'].includes(parent.action) || !latest || record.pipeline.result === 'pending') unchecked();
  const content = artifact(root, values, 'rollback');
  const data = json_file(root, values['data-proof']);
  if (values.target !== parent.target || data?.target !== parent.target || data.operation !== record.id
    || data.revision !== revision || artifact_match(content, data) !== 'match') {
    throw new LosError('scope_mismatch', 'A prova de dados precisa identificar a operação, o destino e a versão de retorno.');
  }
  if (!['compatible', 'not_applicable', 'incompatible', 'unknown'].includes(data.status)
    || ![data.read_ok, data.write_ok, data.external_effects_ok].every(v => v == null || typeof v === 'boolean')) unchecked();
  const checked_at = utc(data.checked_at, 'checked_at');
  const expires_at = utc(data.expires_at, 'expires_at');
  if (checked_at > now() || expires_at <= checked_at) unchecked();
  const entry = {
    at: now(), revision, ...artifact_fields(content), data: data.status,
    data_version: field(data.data_version, 'data_version'), data_proof: field(data.source, 'source'),
    by: field(data.by, 'by'), checked_at, expires_at, observation: record.observations.length,
    read_ok: data.read_ok ?? null, write_ok: data.write_ok ?? null, external_effects_ok: data.external_effects_ok ?? null,
    reasons: [],
  };
  if (data.status === 'not_applicable') {
    entry.reason = field(data.reason, 'reason');
    if (entry.read_ok === false || entry.write_ok === false) unchecked();
  }
  if (data.restore !== undefined) entry.restore = restore_drill(data.restore);
  if (record.superseded_by || later || latest.revision !== parent.revision || artifact_match(parent.artifact, latest) !== 'match'
    || latest.result === 'unknown' || content.digest === parent.artifact.digest) entry.reasons.push('destination_unconfirmed');
  const regression = promotion(record, entry.at, false).reasons.some(reason => ['critical_failure', 'error_regression', 'latency_regression'].includes(reason));
  if (latest.result !== 'failed' && latest.window?.critical_ok !== false && !regression) entry.reasons.push('impact_unconfirmed');
  if (checked_at < latest.at || expires_at <= entry.at) entry.reasons.push('proof_stale');
  if (!entry.external_effects_ok) entry.reasons.push('external_effects');
  if (entry.data === 'unknown' || (entry.data === 'compatible' && (entry.read_ok === null || entry.write_ok === null))) {
    entry.reasons.push('data_unknown');
  }
  const uncertain = entry.reasons.length > 0;
  const incompatible = entry.data === 'incompatible' || entry.read_ok === false || entry.write_ok === false;
  if (incompatible) entry.reasons.push('data_incompatible');
  if (entry.restore && !entry.restore.passed) entry.reasons.push('restore_outside_objectives');
  if (uncertain) entry.decision = 'contain';
  else if (incompatible) entry.decision = entry.restore?.passed ? 'isolated_restore' : 'forward_fix';
  else entry.decision = entry.restore && !entry.restore.passed ? 'contain' : 'rollback_candidate';
  (record.recoveries ??= []).push(entry);
}

export function rollback_scope(record, authorization, version) {
  const entry = record?.recoveries?.at(-1);
  if (!entry || record.superseded_by || entry.decision !== 'rollback_candidate'
    || record.authorization.target !== authorization.target || entry.revision !== authorization.revision
    || entry.observation !== record.observations.length || entry.expires_at <= now() || version !== entry.data_version
    || artifact_match(authorization.artifact, entry) !== 'match') unchecked();
  const proof = sha256(JSON.stringify(entry));
  if (authorization.recovery_sha256 && authorization.recovery_sha256 !== proof) unchecked();
  return { recovery_of: record.id, recovery_sha256: proof, data: entry.data, data_proof: entry.data_proof,
    data_version: entry.data_version };
}
