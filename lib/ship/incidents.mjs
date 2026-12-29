import { LosError } from '../git.mjs';
import { now } from '../store.mjs';
import { field, utc } from './evidence.mjs';

const common = ['incident', 'event', 'by', 'source'];
const options = {
  open: ['impact', 'scope', 'impact_at', 'detected_at', 'next_update'],
  update: ['next_update'],
  handoff: ['to'],
  accept: [],
  mitigate: [],
  resolve: ['restored_by', 'prevention', 'prevention_owner', 'verification'],
};
export const incident_flags = [...new Set([...common, ...Object.values(options).flat()])];

export function active_incident(record) {
  const last = record.incidents?.at(-1);
  return last?.status === 'resolved' ? undefined : last;
}

function next_update(values, at) {
  const time = utc(values.next_update, '--next_update');
  if (time <= at) throw new LosError('invalid_timeline', 'A próxima atualização precisa estar no futuro.');
  return time;
}

function open_incident(record, values, id, entry) {
  if (!record.pipeline) throw new LosError('missing_pipeline', 'Vincule o incidente à execução da operação.');
  if (active_incident(record)) throw new LosError('incident_active', 'A operação já tem um incidente em andamento.');
  if (record.incidents?.some(item => item.id === id)) throw new LosError('incident_exists', 'Use outro identificador de incidente.');
  const impact_at = utc(values.impact_at, '--impact_at');
  const detected_at = utc(values.detected_at, '--detected_at');
  if (impact_at < record.authorization.at || detected_at < impact_at || detected_at > entry.at) {
    throw new LosError('invalid_timeline', 'Confira a ordem de autorização, início do impacto e detecção.');
  }
  entry.next_update = next_update(values, entry.at);
  const incident = {
    id, status: 'open', impact: field(values.impact, '--impact'), scope: field(values.scope, '--scope'),
    owner: entry.by, pending_owner: null, impact_at, detected_at, next_update: entry.next_update, timeline: [entry],
  };
  (record.incidents ??= []).push(incident);
}

export function incident_event(record, values, restored) {
  const { event } = values;
  if (!Object.hasOwn(options, event) || Object.keys(values).some(key => !common.includes(key) && !options[event].includes(key))) {
    throw new LosError('invalid_arguments', 'Confira o evento do incidente e os seus argumentos em los help.');
  }
  const id = field(values.incident, '--incident');
  const by = field(values.by, '--by');
  const entry = { event, by, source: field(values.source, '--source'), at: now(), observation: record.observations.length };
  if (event === 'open') return open_incident(record, values, id, entry);
  const active = active_incident(record);
  if (!active || active.id !== id) throw new LosError('unknown_incident', 'Confira o incidente em andamento desta operação.');
  if (event !== 'accept' && active.owner !== by) throw new LosError('not_commander', 'Somente a pessoa no comando pode registrar este evento.');
  if (event === 'accept') {
    if (active.pending_owner !== by) throw new LosError('handoff_mismatch', 'A pessoa indicada precisa aceitar a transferência.');
    active.owner = by;
    active.pending_owner = null;
    active.handoff_accepted_at = entry.at;
  } else if (event === 'handoff') {
    if (active.pending_owner) throw new LosError('handoff_pending', 'Há uma transferência aguardando aceite.');
    entry.to = field(values.to, '--to');
    if (entry.to === active.owner) throw new LosError('handoff_mismatch', 'Indique outra pessoa para assumir.');
    active.pending_owner = entry.to;
  } else if (event === 'update') {
    entry.next_update = next_update(values, entry.at);
    active.next_update = entry.next_update;
  } else if (event === 'mitigate') {
    active.status = 'mitigated';
    active.mitigated_at = entry.at;
  } else if (event === 'resolve') {
    if (active.pending_owner) throw new LosError('handoff_pending', 'Resolva a transferência de comando antes do encerramento.');
    const reading = restored?.observations.at(-1);
    if (!active.mitigated_at || !reading || reading.at <= active.mitigated_at
      || (reading.window && reading.window.start < active.mitigated_at)) {
      throw new LosError('recovery_unconfirmed', 'Após a mitigação, confirme a jornada e o conteúdo na operação de recuperação.');
    }
    active.prevention = {
      action: field(values.prevention, '--prevention'), owner: field(values.prevention_owner, '--prevention_owner'),
      verification: field(values.verification, '--verification'),
    };
    active.status = 'resolved';
    active.restored_at = reading.at;
    active.restored_by = restored.id;
    active.recovery_observation = restored.observations.length;
    active.next_update = null;
    active.follow_up = { diagnosis: 'los-debug', verification: 'los-review', prevention: 'los-heuristics' };
  }
  active.timeline.push(entry);
}
