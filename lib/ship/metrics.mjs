import { LosError } from '../git.mjs';
import { field, json_file, utc } from './evidence.mjs';

function distribution(minutes) {
  minutes.sort((a, b) => a - b);
  const mid = Math.floor(minutes.length / 2);
  const median = minutes.length % 2 ? minutes[mid] : (minutes[mid - 1] + minutes[mid]) / 2;
  return { minutes, median_minutes: minutes.length ? median : null };
}

function rate(rows, kind) {
  const n = rows.length;
  const confirmed = rows.filter(row => row[kind] === true).length;
  const unknown = rows.filter(row => row[kind] == null).length;
  return { n, confirmed, unknown, lower: n ? confirmed / n : null, upper: n ? (confirmed + unknown) / n : null };
}

function delivery(event) {
  const service = field(event?.service, 'service');
  const environment = field(event.environment, 'environment');
  const deployment_id = field(event.deployment_id, 'deployment_id');
  const deployed_at = utc(event.deployed_at, 'deployed_at');
  const { exposure = null, intervention = null, rework = null, impact_at, recovered_at } = event;
  const incident_id = event.incident_id == null ? null : field(event.incident_id, 'incident_id');
  if (![exposure, intervention, rework].every(value => value === null || typeof value === 'boolean')
    || (event.changes != null && (event.revision != null || event.committed_at != null))
    || (recovered_at != null && impact_at == null) || (impact_at != null && intervention !== true)) {
    throw new LosError('invalid_delivery', 'Confira exposição, classificação, mudanças e atribuição do incidente.');
  }
  const assumed = event.changes == null && event.revision == null;
  const items = event.changes ?? [{ id: event.revision ?? deployment_id, committed_at: event.committed_at }];
  if (!Array.isArray(items) || !items.length || items.some(item => typeof item?.id !== 'string')) {
    throw new LosError('invalid_delivery', 'Indique uma lista de mudanças com identificadores.');
  }
  const changes = items.map(item => ({
    id: field(item.id, 'changes.id'), committed_at: item.committed_at == null ? null : utc(item.committed_at, 'committed_at'),
  })).sort((a, b) => a.id.localeCompare(b.id));
  const row = { service, environment, deployment_id, deployed_at, changes, assumed, exposure, intervention, rework, incident_id,
    impact_at: impact_at == null ? null : utc(impact_at, 'impact_at'),
    recovered_at: recovered_at == null ? null : utc(recovered_at, 'recovered_at') };
  if (changes.some(change => change.committed_at > deployed_at) || (row.impact_at && row.impact_at < deployed_at)
    || (row.recovered_at && row.recovered_at < row.impact_at)) {
    throw new LosError('invalid_timeline', 'Confira a ordem de commit, exposição, impacto e recuperação.');
  }
  return row;
}

const minutes = (start, end) => (Date.parse(end) - Date.parse(start)) / 60000;

export function metrics(root, args, parse) {
  const { values, positionals } = parse(args, Object.fromEntries(['events', 'service', 'from', 'to'].map(key => [key, { type: 'string' }])));
  if (positionals.length) throw new LosError('invalid_arguments', 'Use ship metrics --service ID --from UTC --to UTC --events FILE.');
  const service = field(values.service, '--service');
  const from = utc(values.from, '--from'), to = utc(values.to, '--to');
  if (from >= to) throw new LosError('invalid_period', 'O período precisa terminar após seu início.');
  const input = json_file(root, values.events, 16 * 1024 * 1024);
  const events = Array.isArray(input) ? input : input?.events;
  if (!Array.isArray(events)) throw new LosError('invalid_events', 'Informe uma lista de implantações em events.');
  const excluded = { other_service: 0, other_environment: 0, not_exposed: 0, exposure_unknown: 0, outside_window: 0, duplicate: 0 };
  const deployments = new Map();
  for (const item of events) {
    const row = delivery(item);
    if (row.service !== service) excluded.other_service++;
    else if (row.environment !== 'production') excluded.other_environment++;
    else if (deployments.has(row.deployment_id)) {
      if (JSON.stringify(deployments.get(row.deployment_id)) !== JSON.stringify(row)) {
        throw new LosError('conflicting_delivery', 'Há comprovantes incompatíveis para a mesma implantação em produção.');
      }
      excluded.duplicate++;
    } else deployments.set(row.deployment_id, row);
  }

  const seen = new Map(), included = [], leads = [], recovery = [];
  let open = 0, missing_lead = 0, missing_recovery = 0, assumed_single_change = 0;
  const ordered = [...deployments.values()].sort((a, b) => a.deployed_at.localeCompare(b.deployed_at));
  for (const row of ordered) {
    const in_period = row.deployed_at >= from && row.deployed_at < to;
    if (!in_period) {
      excluded.outside_window++;
      // Earlier exposures still determine which change first reached production.
      if (!row.exposure || row.deployed_at >= to) continue;
    }
    if (row.exposure == null) { excluded.exposure_unknown++; continue; }
    if (!row.exposure) { excluded.not_exposed++; continue; }
    for (const change of row.changes) {
      const id = (row.assumed ? 'deployment:' : 'change:') + change.id;
      if (seen.get(id) && change.committed_at && seen.get(id) !== change.committed_at) {
        throw new LosError('conflicting_change', 'A mesma mudança tem datas de commit diferentes.');
      }
      if (in_period && !seen.has(id)) {
        if (change.committed_at) leads.push(minutes(change.committed_at, row.deployed_at));
        else missing_lead++;
      }
      seen.set(id, seen.get(id) ?? change.committed_at);
    }
    if (!in_period) continue;
    included.push(row);
    if (row.assumed) assumed_single_change++;
    if (row.intervention) {
      if (!row.impact_at || row.impact_at >= to) missing_recovery++;
      else if (!row.recovered_at || row.recovered_at >= to) open++;
      else recovery.push(minutes(row.impact_at, row.recovered_at));
    }
  }
  const days = minutes(from, to) / 1440;
  const incomplete = missing_lead || missing_recovery || excluded.exposure_unknown || included.some(row => row.intervention == null || row.rework == null);
  return {
    service, from, to, rows: events.length, excluded,
    coverage: { status: !included.length ? 'empty' : incomplete ? 'partial' : 'observed', assumed_single_change },
    deployment_frequency: { deployments: included.length, days, per_day: included.length ? included.length / days : null },
    change_lead_time: { ...distribution(leads), missing: missing_lead },
    failed_deployment_recovery_time: { ...distribution(recovery), open, missing: missing_recovery },
    change_fail_rate: rate(included, 'intervention'),
    deployment_rework_rate: rate(included, 'rework'),
  };
}
