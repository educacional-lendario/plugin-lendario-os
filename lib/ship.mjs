import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { LosError, fingerprint, resolveCommit } from './git.mjs';
import { inspect } from './ship/inventory.mjs';
import { version } from './ship/version.mjs';
import { metrics } from './ship/metrics.mjs';
import { artifact, artifact_fields, artifact_flags, artifact_identity, artifact_match, field,
  infrastructure_plan, json_file, plan_flags, utc, verify_artifact } from './ship/evidence.mjs';
import { SLUG, now, readJson, readWork, sha256, state_path, with_lock, write_record } from './store.mjs';
import { promotion, read_window, rollout_policy } from './ship/rollout.mjs';
import { assess_recovery, rollback_scope } from './ship/recovery.mjs';
import { active_incident, incident_event, incident_flags } from './ship/incidents.mjs';

const actions = ['push', 'pr', 'merge', 'ci', 'release', 'infra', 'deploy', 'rollback'];
const pipelines = ['pending', 'passed', 'failed', 'not_applicable'];
const mutable = ['deploy', 'rollback', 'infra'];

function choice(value, flag, choices) {
  if (!choices.includes(value)) throw new LosError('invalid_arguments', `Use --${flag} com ${choices.join(', ')}.`);
  return value;
}

function revision(root, ref) {
  const sha = resolveCommit(root, field(ref, 'revision'));
  if (!sha) throw new LosError('unknown_ref', 'Use uma revisão presente no Git deste projeto.');
  return sha;
}

function read_operation(file, id) {
  const record = readJson(file, null);
  if (!record) throw new LosError('unknown_operation', 'Operação ausente. Registre o pedido específico primeiro.');
  if (record.id !== id || !actions.includes(record.authorization?.action) || !Array.isArray(record.observations)
    || record.authorization_sha256 !== sha256(JSON.stringify(record.authorization))) {
    throw new LosError('invalid_operation', 'Registro operacional inconsistente.');
  }
  return record;
}

function status(record) {
  if (record.superseded_by) return 'superseded';
  if (!record.pipeline) return 'authorized';
  if (record.pipeline.result === 'closed_unverified') return 'closed_unverified';
  if (record.pipeline.recovery_check === 'invalidated') return 'recovery_unconfirmed';
  const observation = record.observations.at(-1);
  const match = artifact_identity(record)?.match;
  if (observation?.result === 'failed' || match === 'mismatch'
    || (observation?.revision && observation.revision !== record.authorization.revision)) return 'observed_failure';
  if (record.pipeline.result === 'failed') return 'pipeline_failed';
  if (record.pipeline.result === 'pending' || match === 'unknown' || observation?.result !== 'passed'
    || record.observations.length <= record.pipeline.previous_observations) return 'pending';
  return 'observed_success';
}

function* operations(root) {
  const base = state_path(root, 'operations');
  if (!existsSync(base)) return;
  for (const name of readdirSync(base).sort()) {
    const id = name.slice(0, -5);
    if (!name.endsWith('.json') || !SLUG.test(id)) continue;
    yield read_operation(state_path(root, 'operations', name), id);
  }
}

export function linked_operations(root, slug) {
  const result = [];
  const ledger = [...operations(root)];
  for (const item of ledger) {
    const { id } = item;
    const { work, target, action, revision } = item.authorization;
    if (work === slug) result.push({ id, action, target, revision, status: status(item), identity: artifact_identity(item),
      pipeline: visible_source(item.pipeline), observation: visible_source(item.observations.at(-1)), promotion: recommendation(item, now(), ledger),
      incident: active_incident(item), recovery: item.recoveries?.at(-1) });
  }
  return result;
}

function base_revision(root, values) {
  if (values.action === 'merge') return revision(root, field(values.base, '--base'));
  if (values.base !== undefined) throw new LosError('invalid_arguments', 'Use --base somente em merge.');
}

function check_expiration(authorization) {
  if (authorization.expires_at <= now()) throw new LosError('authorization_expired', 'O aceite venceu. Obtenha outra autorização.');
}

function authorize(root, id, values) {
  const { work } = values;
  const authorization = {
    action: choice(values.action, 'action', actions), target: field(values.target, 'target'),
    revision: revision(root, values.revision), work, by: field(values.by, 'by'), identity: 'declared',
    statement: field(values.statement, 'statement'), recovery: field(values.recovery, 'recovery'), at: now(),
  };
  authorization.base = base_revision(root, values);
  if (values.expires_at !== undefined) authorization.expires_at = utc(values.expires_at, '--expires_at');
  check_expiration(authorization);
  if (work !== undefined) {
    const state = readWork(root, work);
    if (state.status !== 'done' || state.final_fingerprint !== fingerprint(root, authorization.revision)) {
      throw new LosError('revision_mismatch', 'O commit precisa conter a versão encerrada da entrega indicada.');
    }
  }
  authorization.artifact = verify_artifact(root, values, authorization.action, authorization.revision);
  authorization.plan = infrastructure_plan(root, values);
  const data_declared = values.data !== undefined || values['data-proof'] !== undefined;
  if (data_declared && authorization.action !== 'rollback') {
    throw new LosError('invalid_arguments', 'Use a declaração de Data somente em rollback.');
  }
  if (authorization.action === 'rollback') {
    Object.assign(authorization, rollback_scope(parent_operation(root, values.for), authorization, values.data_version));
    if (data_declared && (values.data !== authorization.data || values['data-proof'] !== authorization.data_proof)) {
      throw new LosError('rollback_unchecked', 'A condição e a referência de Data precisam corresponder à avaliação vinculada.');
    }
  } else if (['deploy', 'infra'].includes(authorization.action) && values.for !== undefined && values.data_version === undefined) {
    const parent = parent_operation(root, values.for, authorization);
    const incident = active_incident(parent);
    const previous = parent.authorization;
    const changed = authorization.plan
      ? previous.plan?.workspace === authorization.plan.workspace && previous.plan.digest !== authorization.plan.digest
      : previous.artifact?.digest !== authorization.artifact.digest;
    if (!incident || previous.target !== authorization.target || parent.superseded_by || !changed) {
      throw new LosError('scope_mismatch', 'Vincule a correção ao incidente aberto no mesmo destino com novo artefato ou outro plano do mesmo workspace.');
    }
    authorization.recovery_of = parent.id;
    authorization.recovery_incident = incident.id;
  } else if (values.for !== undefined || values.data_version !== undefined) {
    throw new LosError('invalid_arguments', 'Use --for na recuperação e --data_version na reversão.');
  }
  authorization.policy = rollout_policy(root, values.policy, authorization.action);
  return { id, authorization, authorization_sha256: sha256(JSON.stringify(authorization)), pipeline: null, executions: [], observations: [] };
}

function proof_start(record) {
  const policy = record.authorization.policy;
  return policy ? record.observations.at(-policy.windows)?.window?.start : record.observations.at(-1)?.at;
}

function invalidates_proof(record, other, since) {
  if (!other.pipeline || !record.pipeline || other.pipeline.at <= record.pipeline.at || other.superseded_by
    || other.authorization.target !== record.authorization.target || !mutable.includes(other.authorization.action)
    || other.pipeline.result === 'pending') return false;
  if (other.pipeline.result === 'passed') return true;
  // A failed attempt can leave partial effects. Only newer destination evidence can clear that uncertainty.
  const observed = other.observations.at(-1)?.at;
  return !since || since < (observed > other.pipeline.at ? observed : other.pipeline.at);
}

function later_deployment(root, original, since = original.observations.at(-1)?.at) {
  let latest;
  for (const other of operations(root)) {
    if (invalidates_proof(original, other, since) && (!latest || other.pipeline.at > latest.pipeline.at)) {
      latest = other;
    }
  }
  return latest;
}

function same_plan(plan, recorded) {
  return !!plan?.digest && plan.digest === recorded?.digest && plan.workspace === recorded.workspace
    && plan.state_version === recorded.state_version;
}

function parent_operation(root, id, correction) {
  if (!id || !SLUG.test(id)) throw new LosError('rollback_unchecked', 'Vincule a operação original com --for.');
  const parent = read_operation(state_path(root, 'operations', id + '.json'), id);
  const later = later_deployment(root, parent);
  if (!later) return parent;
  const last = later.observations.at(-1);
  const confirmed = later.authorization.action === 'infra'
    ? same_plan(later.authorization.plan, later.pipeline.plan) : artifact_identity(later)?.match === 'match';
  if (!correction || later.authorization.recovery_of !== id || later.superseded_by || active_incident(later)
    || (correction.plan && correction.plan.digest === later.authorization.plan?.digest)
    || last?.result !== 'failed' || last.revision !== later.authorization.revision || !confirmed
    || later.observations.length <= later.pipeline.previous_observations) {
    throw new LosError('rollback_unchecked', 'Há outra implantação no destino. Confirme o estado atual antes de prosseguir.');
  }
  return parent;
}

function confirm_successor(root, record, id, reading) {
  if (!SLUG.test(id) || id === record.id || reading.result !== 'passed' || reading.window
    || !['deploy', 'rollback'].includes(record.authorization.action)) {
    throw new LosError('unconfirmed_successor', 'Indique outra implantação e uma leitura do controlador.');
  }
  const next = read_operation(state_path(root, 'operations', id + '.json'), id);
  if (!['deploy', 'rollback'].includes(next.authorization.action) || next.superseded_by
    || next.authorization.target !== record.authorization.target || next.pipeline?.result !== 'passed'
    || next.pipeline.at <= record.pipeline.at || reading.revision !== next.authorization.revision
    || artifact_match(next.authorization.artifact, reading) !== 'match') {
    throw new LosError('unconfirmed_successor', 'Confirme a execução posterior, o destino e o artefato da próxima implantação.');
  }
  record.superseded_by = id;
  reading.superseded_by = id;
}

const execution_flags = ['provider', 'source', 'attempt'];

function execution(values) {
  return { provider: field(values.provider, '--provider'), run: field(values.source, '--source'), attempt: field(values.attempt, '--attempt') };
}

function same_run(pipeline, key) {
  return pipeline?.source === key.run && pipeline.provider === key.provider && pipeline.attempt === key.attempt;
}

function pending_mutation(record, target) {
  return record.authorization.target === target && mutable.includes(record.authorization.action)
    && record.pipeline?.result === 'pending' && !record.superseded_by;
}

function recommendation(record, at, ledger) {
  const assessment = promotion(record, at);
  if (!assessment || ['stop', 'superseded'].includes(assessment.decision)) return assessment;
  let reason;
  for (const other of ledger) {
    if (other.id === record.id || other.authorization.target !== record.authorization.target) continue;
    if (active_incident(other)) return { ...assessment, decision: 'stop', reasons: ['incident_active'] };
    if (pending_mutation(other, record.authorization.target)) reason = 'target_busy';
    if (invalidates_proof(record, other, proof_start(record))) reason ??= 'destination_unconfirmed';
  }
  return reason ? { ...assessment, decision: 'hold', reasons: [reason] } : assessment;
}

function visible_source(entry) {
  if (typeof entry?.source !== 'string') return entry;
  try {
    field(entry.source, 'source');
    return entry;
  } catch (error) {
    if (!(error instanceof LosError)) throw error;
    return { ...entry, source: 'legacy-sha256:' + sha256(entry.source) };
  }
}

function describe(root, record) {
  return { ...record, pipeline: visible_source(record.pipeline), executions: record.executions?.map(visible_source),
    observations: record.observations.map(visible_source), status: status(record), expired: record.authorization.expires_at <= now(),
    identity: artifact_identity(record), promotion: recommendation(record, now(), operations(root)) };
}

function reconcile(root, id, values) {
  const key = execution(values);
  const record = id ? read_operation(state_path(root, 'operations', id + '.json'), id)
    : [...operations(root)].find(item => same_run(item.pipeline, key));
  if (record && legacy_pending(record)) throw closure_required(record);
  if (record?.pipeline && !same_run(record.pipeline, key)) {
    throw new LosError('scope_mismatch', 'Confira o provedor, a execução e a tentativa registrados.');
  }
  const state = !record?.pipeline ? 'not_recorded' : record.pipeline.result === 'pending' ? 'waiting' : 'settled';
  return { ...(record && describe(root, record)), reconciliation: { ...key, state, retry_allowed: false } };
}

function record_run(record, values, content) {
  const result = choice(values.pipeline, 'pipeline', pipelines);
  const key = execution(values);
  const previous = record.pipeline;
  if (previous && !same_run(previous, key)) throw new LosError('scope_mismatch', 'A tentativa do provedor mudou.');
  const receipt = values.receipt === undefined ? key.run : field(values.receipt, '--receipt');
  if (previous && result === 'pending') {
    if (receipt !== previous.receipt) throw new LosError('scope_mismatch', 'A reserva já tem outro comprovante.');
    return;
  }
  const at = now();
  record.pipeline = {
    result, provider: key.provider, source: key.run, attempt: key.attempt, receipt, ...content, at,
    requested_at: previous?.at ?? (result === 'pending' ? at : null), settled_at: result === 'pending' ? null : at,
    previous_observations: record.observations.length,
  };
  (record.executions ??= []).push(record.pipeline);
}

function check_availability(root, record, key) {
  const { action, target } = record.authorization;
  if (record.authorization.recovery_incident) {
    const parent = parent_operation(root, record.authorization.recovery_of, record.authorization);
    if (active_incident(parent)?.id !== record.authorization.recovery_incident || parent.superseded_by) {
      throw new LosError('scope_mismatch', 'O incidente desta correção já não está ativo.');
    }
  }
  for (const item of operations(root)) {
    if (item.id === record.id || !item.pipeline) continue;
    if (key && same_run(item.pipeline, key)) {
      throw new LosError('attempt_used', 'Essa tentativa já pertence a outra operação. Consulte ship reconcile.');
    }
    if (mutable.includes(action) && target === item.authorization.target && active_incident(item)
      && record.authorization.recovery_of !== item.id) {
      throw new LosError('incident_active', `O incidente de ${item.id} exige contenção. Vincule a recuperação ao pedido original.`);
    }
    if (mutable.includes(action) && pending_mutation(item, target)) {
      if (legacy_pending(item)) throw closure_required(item, 'target_busy');
      throw new LosError('target_busy', `A tentativa de ${item.id} ainda está pendente. Consulte ship reconcile antes de prosseguir.`);
    }
  }
}

function exposure(record, values) {
  const policy = record.authorization.policy;
  const raw = values.exposure_pct;
  if (!policy) {
    if (raw !== undefined) throw new LosError('missing_policy', 'A exposição exige uma política na autorização.');
    return;
  }
  const pct = Number(raw);
  if (!/^\d+(?:\.\d+)?$/.test(raw) || pct <= 0 || pct > policy.max_exposure_pct) {
    throw new LosError('exposure_exceeded', `Indique --exposure_pct maior que zero e até ${policy.max_exposure_pct}.`);
  }
  if (record.pipeline && pct !== record.pipeline.exposure_pct) throw new LosError('scope_mismatch', 'A exposição da tentativa mudou.');
  return pct;
}

function update(root, command, record, values) {
  const approved = record.authorization;
  if (record.superseded_by) throw new LosError('operation_superseded', 'Outra implantação ocupa o destino. Consulte o histórico.');
  if (field(values.target, 'target') !== approved.target) throw new LosError('scope_mismatch', 'O destino difere do autorizado.');
  if (command === 'observe') {
    if (!record.pipeline) throw new LosError('missing_pipeline', 'Registre o resultado do provedor antes da observação.');
    const result = choice(values.result, 'result', ['passed', 'failed', 'unknown']);
    const actual = result === 'unknown' && values.revision === undefined ? null : revision(root, values.revision);
    const content = artifact(root, values, approved.action, true);
    const window = read_window(root, values.window, record);
    const reading = { result, revision: actual, ...artifact_fields(content), source: field(values.source, 'source'),
      execution: record.pipeline.attempt ? execution(record.pipeline) : undefined, window, at: now() };
    if (values.superseded_by !== undefined) confirm_successor(root, record, values.superseded_by, reading);
    record.observations.push(reading);
    reading.assessment = recommendation(record, reading.at, operations(root));
    return;
  }
  if (values.action !== approved.action || revision(root, values.revision) !== approved.revision || base_revision(root, values) !== approved.base) {
    throw new LosError('scope_mismatch', 'A ação ou revisão difere da autorização registrada.');
  }
  if (record.pipeline && (command === 'check' || record.pipeline.result !== 'pending')) {
    throw new LosError('operation_used', 'A autorização já foi usada. Outra execução exige novo pedido.');
  }
  const content = artifact_fields(artifact(root, values, approved.action));
  if (content.artifact_digest && artifact_match(approved.artifact, content) !== 'match') {
    throw new LosError('artifact_mismatch', 'O artefato difere do aprovado. Confira os bytes ou obtenha outra autorização.');
  }
  content.plan = infrastructure_plan(root, values);
  if (content.plan && !same_plan(content.plan, approved.plan)) {
    throw new LosError('plan_mismatch', 'O plano, o workspace ou o estado mudou. Reveja o plano e obtenha nova autorização.');
  }
  content.exposure_pct = exposure(record, values);
  if (approved.action === 'rollback') {
    if (values.data_version !== approved.data_version) throw new LosError('rollback_unchecked', 'A versão dos dados mudou.');
    try {
      rollback_scope(parent_operation(root, approved.recovery_of), approved, values.data_version);
      content.recovery_check = 'confirmed';
    } catch (error) {
      // Keep a terminal provider fact even when it no longer proves a safe recovery.
      if (error.code !== 'rollback_unchecked' || !record.pipeline || values.pipeline === 'pending') throw error;
      content.recovery_check = 'invalidated';
    }
    content.data_version = approved.data_version;
  } else if (values.data_version !== undefined) throw new LosError('invalid_arguments', 'Use --data_version somente em rollback.');
  if (!record.pipeline) {
    check_expiration(approved);
    check_availability(root, record, command === 'record' ? execution(values) : null);
  }
  if (command === 'record') record_run(record, values, content);
}

function restoration(root, record, values) {
  if (values.event !== 'resolve') return;
  const id = values.restored_by ?? record.id;
  if (!SLUG.test(id)) throw new LosError('invalid_slug', 'Indique a operação de recuperação.');
  const result = id === record.id ? record : read_operation(state_path(root, 'operations', id + '.json'), id);
  if (id !== record.id && (result.authorization.recovery_of !== record.id || active_incident(result))) return;
  const start = proof_start(result);
  if (result.authorization.target !== record.authorization.target || status(result) !== 'observed_success'
    || result.pipeline.result !== 'passed' || later_deployment(root, result, start)) return;
  for (const other of operations(root)) {
    if (pending_mutation(other, record.authorization.target)) return;
  }
  if (result.authorization.policy && (!start || start < active_incident(record)?.mitigated_at
    || promotion(result, now(), false).decision !== 'eligible')) return;
  return result;
}

export async function ship(root, args, parse) {
  const [command, ...rest] = args;
  if (command === 'inspect') return inspect(root, rest, parse);
  if (command === 'commit-inspect') return (await import('./commit.mjs')).inspect_commit(root, parse(rest, {}).positionals);
  if (command === 'version') return version(root, rest, parse);
  if (command === 'metrics') return metrics(root, rest, parse);
  const scope = ['action', 'target', 'revision', 'base', 'data_version', ...artifact_flags, ...plan_flags];
  const applied = [...scope, 'exposure_pct'];
  const flags = {
    identity: ['revision', ...artifact_flags, 'provenance', 'trust'],
    authorize: [...scope, 'work', 'by', 'statement', 'recovery', 'for', 'data', 'data-proof', 'provenance', 'trust', 'policy', 'expires_at'],
    recovery: ['target', 'revision', 'data-proof', ...artifact_flags],
    incident: incident_flags, close_legacy: ['by', 'evidence'],
    check: applied, record: [...applied, 'pipeline', 'receipt', ...execution_flags], reconcile: execution_flags,
    observe: ['target', 'revision', 'result', 'source', 'window', 'superseded_by', ...artifact_flags], status: [],
  };
  if (!Object.hasOwn(flags, command)) throw new LosError('invalid_arguments', 'Confira as operações em los help.');
  const { values, positionals } = parse(rest, Object.fromEntries(flags[command].map(name => [name, { type: 'string' }])));
  const [id] = positionals;
  if (command === 'identity') {
    if (positionals.length) throw new LosError('invalid_arguments', 'Use ship identity sem identificador de operação.');
    const commit = revision(root, values.revision);
    const content = verify_artifact(root, values, 'release', commit);
    return { revision: commit, artifact: content, origin: content.provenance ? 'verified' : 'unknown' };
  }
  if (command === 'reconcile' && !positionals.length) return reconcile(root, null, values);
  if (positionals.length !== 1 || !SLUG.test(id)) throw new LosError('invalid_slug', 'Informe o identificador da operação.');
  if (command === 'reconcile') return reconcile(root, id, values);
  const file = state_path(root, 'operations', id + '.json');
  if (command === 'status') return describe(root, read_operation(file, id));
  mkdirSync(state_path(root, 'operations'), { recursive: true });
  const mutate = () => {
    if (command === 'authorize' && existsSync(file)) throw new LosError('operation_exists', 'Escolha outro identificador para a operação.');
    const record = command === 'authorize' ? authorize(root, id, values) : read_operation(file, id);
    if (command === 'incident') incident_event(record, values, restoration(root, record, values));
    else if (record.pipeline?.result === 'closed_unverified') throw new LosError('operation_used', 'Tentativa antiga encerrada. Outra execução exige novo pedido.');
    else if (command === 'close_legacy') close_legacy(root, record, values);
    else if (legacy_pending(record)) throw closure_required(record);
    else if (command === 'recovery') assess_recovery(root, record, values, revision(root, values.revision), later_deployment(root, record));
    else if (command !== 'authorize') update(root, command, record, values);
    const output = describe(root, record);
    if (command !== 'check') write_record(root, file, record, 'ship_' + command, [
      { source:'los://ship/authorization', sha256:record.authorization_sha256, revision:record.authorization.revision },
    ]);
    return output;
  };
  // A client from before the upgrade may still be settling this run under its per-operation lock.
  return with_lock(state_path(root, 'operations', '.writer.lock'), command === 'close_legacy'
    ? () => with_lock(state_path(root, 'operations', id + '.lock'), mutate) : mutate);
}

function legacy_pending({ authorization, pipeline, executions, superseded_by, observations }) {
  return !superseded_by && executions === undefined && !authorization.artifact && !authorization.plan && !authorization.policy
    && pipeline?.result === 'pending' && Object.keys(pipeline).length === 4
    && typeof pipeline.source === 'string' && typeof pipeline.at === 'string'
    && Number.isSafeInteger(pipeline.previous_observations) && pipeline.previous_observations >= 0
    && pipeline.previous_observations <= observations.length;
}

function closure_required(record, code = 'legacy_pending') {
  return new LosError(code, `A tentativa antiga de ${record.id} continua pendente. Confirme o encerramento no provedor sem repetir a operação.`,
    `los ship close_legacy ${record.id} --by NAME --evidence FILE`);
}

function close_legacy(root, record, values) {
  const { authorization, pipeline } = record;
  if (!legacy_pending(record)) {
    throw new LosError('not_legacy_pending', 'Somente tentativas antigas pendentes sem identificação completa podem ser encerradas aqui.');
  }
  const proof = json_file(root, values.evidence);
  if (proof?.operation !== record.id || proof.action !== authorization.action || proof.target !== authorization.target
    || proof.revision !== authorization.revision || proof.run !== pipeline.source) {
    throw new LosError('scope_mismatch', 'Confira operação, ação, destino, revisão e execução no comprovante de encerramento.');
  }
  // Only the exact source already stored by the previous client may use an opaque lookup key.
  if (!proof.run || proof.run.trim() !== proof.run || /[\x00\r\n]|\bhttps?:\/\/(?:[^/\s]*@|\S*\?)/i.test(proof.run)) {
    throw new LosError('invalid_operation', 'A execução armazenada não corresponde ao formato histórico.');
  }
  const key = execution({ provider: proof.provider, source: visible_source(pipeline).source, attempt: proof.attempt });
  const receipt = field(proof.receipt, 'receipt');
  const completed_at = utc(proof.completed_at, 'completed_at');
  const at = now();
  if (!['passed', 'failed', 'cancelled'].includes(proof.result) || receipt === key.run
    || completed_at < utc(pipeline.at, 'pipeline.at') || completed_at > at) {
    throw new LosError('unconfirmed_closure', 'Confirme o resultado terminal, o horário e uma referência ao comprovante do provedor.');
  }
  for (const item of operations(root)) {
    if (same_run(item.pipeline, key)) throw new LosError('attempt_used', 'A tentativa do provedor já pertence a outra operação.');
  }
  // The provider can confirm termination, never the missing original approval of the bytes.
  record.pipeline = {
    result: 'closed_unverified', provider_result: proof.result, provider: key.provider, source: key.run,
    attempt: key.attempt, receipt, closed_by: field(values.by, '--by'), requested_at: pipeline.at, settled_at: completed_at,
    at, previous_observations: record.observations.length,
  };
  record.executions = [pipeline, record.pipeline];
}
