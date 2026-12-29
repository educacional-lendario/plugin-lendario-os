import { EosError } from '../git.mjs';
import { now } from '../store.mjs';
import { active_incident } from './incidents.mjs';
import { artifact_identity, artifact_match, field, json_file, utc } from './evidence.mjs';

const bounded = (value, min, max) => Number.isFinite(value) && value >= min && value <= max;
const positive = value => Number.isSafeInteger(value) && value > 0;
const monitored = ['deploy', 'rollback'];

export function rollout_policy(root, name, action) {
  if (name === undefined) return;
  if (!monitored.includes(action)) throw new EosError('invalid_arguments', 'Use --policy em deploy ou rollback.');
  const policy = json_file(root, name);
  const { version, cohort, windows, window_ms, min_samples, max_age_seconds, max_error_delta_pp,
    max_control_error_pct, max_p95_ratio, max_exposure_pct, budget_action = 'hold', ...unknown } = policy ?? {};
  if (![windows, window_ms, min_samples, max_age_seconds].every(positive)
    || ![max_error_delta_pp, max_control_error_pct, max_exposure_pct].every(value => bounded(value, 0, 100))
    || !Number.isFinite(max_p95_ratio) || max_p95_ratio <= 0 || max_exposure_pct === 0
    || !['hold', 'stop'].includes(budget_action) || Object.keys(unknown).length) {
    throw new EosError('invalid_policy', 'Confira a política de promoção, os limites e as unidades de medida.');
  }
  return { version: field(version, 'version'), cohort: field(cohort, 'cohort'), windows, window_ms, min_samples,
    max_age_seconds, max_error_delta_pp, max_control_error_pct, max_p95_ratio, max_exposure_pct, budget_action };
}

export function read_window(root, name, record) {
  if (name === undefined) return;
  if (!record.authorization.policy) throw new EosError('missing_policy', 'A janela exige uma política na autorização.');
  const input = json_file(root, name);
  if (input?.operation !== record.id || input.run !== record.pipeline.source
    || input.provider !== record.pipeline.provider || input.attempt !== record.pipeline.attempt) {
    throw new EosError('scope_mismatch', 'A janela pertence a outra operação ou execução.');
  }
  const start = utc(input.start, 'start', 'invalid_window');
  const end = utc(input.end, 'end', 'invalid_window');
  const count = n => Number.isSafeInteger(n) && n >= 0;
  const { operation, run, cohort, samples, errors, control_samples, control_errors, p95_ms, control_p95_ms,
    telemetry, critical_ok, budget_ok, exposure_pct } = input;
  if (start >= end || end > now() || ![samples, errors, control_samples, control_errors].every(count)
    || errors > samples || control_errors > control_samples || ![p95_ms, control_p95_ms].every(v => Number.isFinite(v) && v >= 0)
    || ![telemetry, critical_ok, budget_ok].every(v => typeof v === 'boolean') || !bounded(exposure_pct, 0, 100)) {
    throw new EosError('invalid_window', 'Confira o intervalo já encerrado, a população, os erros, a latência e os sinais.');
  }
  return { operation, run, provider: input.provider, attempt: input.attempt, cohort: field(cohort, 'cohort'), start, end, samples, errors, control_samples, control_errors,
    p95_ms, control_p95_ms, telemetry, critical_ok, budget_ok, exposure_pct };
}

export function promotion(record, at = now(), paused = active_incident(record)) {
  const { authorization, observations, pipeline } = record;
  if (!monitored.includes(authorization.action)) return;
  const policy = authorization.policy;
  let valid_windows = 0;
  const result = (decision, ...reasons) => ({ decision, reasons, valid_windows, policy_version: policy?.version ?? null, at });
  const hold = reason => result('hold', reason);
  const stop = reason => result('stop', reason);
  const overexposed = window => window?.exposure_pct > policy?.max_exposure_pct || window?.exposure_pct > pipeline?.exposure_pct;
  const exhausted = window => window?.budget_ok === false && policy?.budget_action === 'stop';
  if (record.superseded_by) return result('superseded', 'successor_confirmed');
  if (pipeline?.result === 'closed_unverified') return stop('legacy_unverified');
  if (pipeline?.recovery_check === 'invalidated') return stop('rollback_unchecked');
  if (paused) return stop('incident_active');
  if (pipeline?.result === 'failed') return stop('pipeline_failed');
  const latest = observations.at(-1);
  const identity = artifact_identity(record);
  if (latest?.result === 'failed') return stop('probe_failed');
  if (latest?.revision && latest.revision !== authorization.revision) return stop('revision_mismatch');
  if (identity.match === 'mismatch') return stop('artifact_mismatch');
  if (latest?.window?.critical_ok === false) return stop('critical_failure');
  if (overexposed(latest?.window)) return stop('exposure_exceeded');
  if (pipeline?.result !== 'passed') return exhausted(latest?.window) ? stop('budget_exhausted') : hold('pipeline_unconfirmed');
  if (!policy) return hold('policy_missing');
  const first = Math.max(pipeline.previous_observations, observations.length - policy.windows);
  // A whole replayed sequence can look consecutive while predating a later failure.
  let cutoff = pipeline.at;
  for (let i = pipeline.previous_observations; i < first; i++) {
    const end = observations[i].window?.end ?? observations[i].at;
    if (end > cutoff) cutoff = end;
  }
  function assess_window(i) {
    const row = observations[i];
    const w = row.window;
    if (!w || row.result !== 'passed' || row.revision !== authorization.revision) return hold('observation_missing');
    if (!w.critical_ok) return stop('critical_failure');
    if (overexposed(w)) return stop('exposure_exceeded');
    if (artifact_match(authorization.artifact, row) !== 'match') return hold('identity_unconfirmed');
    if (w.start < pipeline.at || Date.parse(w.end) - Date.parse(w.start) !== policy.window_ms) return hold('invalid_interval');
    if (i === observations.length - 1 && Date.parse(at) - Date.parse(w.end) > policy.max_age_seconds * 1000) return hold('stale_signal');
    if (w.cohort !== policy.cohort) return hold('cohort_mismatch');
    if (!w.telemetry) return hold('telemetry_missing');
    if (!w.exposure_pct) return hold('no_exposure');
    if (Math.min(w.samples, w.control_samples) < policy.min_samples) return hold('insufficient_samples');
    if (!w.control_p95_ms) return hold('control_missing');
    if (100 * w.control_errors > policy.max_control_error_pct * w.control_samples) return hold('control_degraded');
    const excess = w.errors * w.control_samples - w.control_errors * w.samples;
    if (100 * excess > policy.max_error_delta_pp * w.samples * w.control_samples) return stop('error_regression');
    if (w.p95_ms > policy.max_p95_ratio * w.control_p95_ms) return stop('latency_regression');
    if (!w.budget_ok) return hold('budget_unavailable');
    if (w.exposure_pct !== pipeline.exposure_pct) return hold('exposure_mismatch');
    if (i < observations.length - 1 && observations[i + 1].window?.start !== w.end) return hold('nonconsecutive_windows');
    if (i === first && w.start < cutoff) return hold('nonconsecutive_windows');
  }
  const stops = new Set();
  let waiting;
  for (let i = observations.length - 1; i >= first; i--) {
    const row = observations[i];
    // A different revision or artifact ends the sequence whose impact can be attributed to these bytes.
    if ((row.revision && row.revision !== authorization.revision) || artifact_match(authorization.artifact, row) === 'mismatch') {
      waiting ??= hold('identity_unconfirmed');
      break;
    }
    // Budget can halt expansion independently. Only measured impact can support recovery.
    if (exhausted(row.window)) stops.add('budget_exhausted');
    const verdict = assess_window(i);
    if (verdict?.decision === 'stop') {
      for (const reason of verdict.reasons) stops.add(reason);
    } else {
      waiting ??= verdict;
    }
    if (!waiting && !stops.size) valid_windows++;
  }
  if (stops.size) return result('stop', ...stops);
  if (waiting) return waiting;
  if (authorization.expires_at <= at) return hold('authorization_expired');
  if (identity.origin !== 'verified') return hold('origin_unverified');
  if (valid_windows < policy.windows) return hold('insufficient_windows');
  return result('eligible');
}
