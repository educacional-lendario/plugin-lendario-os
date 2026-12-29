import { EosError } from './git.mjs';
import { now } from './store.mjs';

export function positive_number(value, flag) {
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value))) {
    throw new EosError('invalid_arguments', `Use um inteiro positivo em --${flag}.`);
  }
  return Number(value);
}

export function waiting(ticket) {
  const last = ticket.activity?.waits.at(-1);
  return last && !last.resumed_at ? last : undefined;
}

function describe(item, at) {
  const { id, priority, activity } = item;
  const done = item.status === 'done';
  const done_at = done ? item.done_at : undefined;
  const start = activity?.started_at;
  const pause = waiting(item);
  const elapsed = from => Math.max(0, Date.parse(done_at ?? at) - Date.parse(from));
  const phase = done ? 'done' : !item.unblocked ? 'dependent' : pause ? 'waiting' : !item.key ? 'draft' : start ? 'active' : 'ready';
  return {
    id, phase, priority, owner: activity?.owner, started_at: start, done_at,
    age_ms: start && !done ? elapsed(start) : undefined,
    cycle_ms: start && done ? elapsed(start) : undefined,
    wait: pause && { ...pause, age_ms: elapsed(pause.started_at) },
    wait_ms: activity?.waits.reduce((sum, wait) => sum + elapsed(wait.started_at) - (wait.resumed_at ? elapsed(wait.resumed_at) : 0), 0),
  };
}

export function flow_status(state, plan) {
  const at = state.finished_at ?? (state.status === 'abandoned' ? state.updated_at : now());
  const tickets = plan.tickets.map(item => describe(item, at));
  if (state.status === 'abandoned') {
    for (const item of tickets) if (item.phase !== 'done') item.phase = 'abandoned';
  }
  const wip = state.status === 'open' ? tickets.filter(item => item.started_at && !item.done_at && item.phase !== 'dependent').length : 0;
  const completed = tickets.filter(item => item.phase === 'done').length;
  return {
    wip, limit: state.wip_limit ?? null, tickets,
    throughput: { completed, since: state.created_at, until: at },
  };
}

export function build_queue(state, plan) {
  const { wip, limit, tickets } = flow_status(state, plan);
  const active_tickets = tickets.filter(item => item.phase === 'active').map(item => item.id);
  const claimed = plan.tickets.filter(item => item.status !== 'done' && item.activity);
  const ancestors = new Map();
  if (limit && wip < limit && claimed.length >= limit) {
    for (const item of plan.tickets) {
      const parents = new Set(item.blocked_by);
      for (const id of item.blocked_by) for (const parent of ancestors.get(id)) parents.add(parent);
      ancestors.set(item.id, parents);
    }
  }
  function fits(id) {
    if (!limit || claimed.length < limit) return true;
    if (wip >= limit) return false;
    // A dependency chain needs one slot, siblings need one each when they resume.
    // Match distinct predecessors so a shared blocker cannot release two slots.
    const concurrent = claimed.filter(item => !ancestors.get(item.id).has(id));
    if (concurrent.length < limit) return true;
    const next = new Map();
    function share(item, seen) {
      for (const parent of concurrent) {
        if (seen.has(parent) || !ancestors.get(item.id).has(parent.id)) continue;
        seen.add(parent);
        if (!next.has(parent) || share(next.get(parent), seen)) {
          next.set(parent, item);
          return true;
        }
      }
      return false;
    }
    return concurrent.filter(item => !share(item, new Set())).length < limit;
  }
  const ready_tickets = tickets.filter(item => item.phase === 'ready' && fits(item.id))
    .sort((a, b) => (a.priority ?? Infinity) - (b.priority ?? Infinity)).map(item => item.id);
  if (ready_tickets.length || active_tickets.length) {
    return { step: 'build', reason: `Tarefas em execução (${active_tickets.length}) e disponíveis (${ready_tickets.length}).`, ready_tickets, active_tickets };
  }
  if (tickets.some(item => item.phase === 'waiting')) return { step: 'plan', reason: 'Confira a espera externa em flow antes de prosseguir.' };
  const draft = tickets.find(item => item.phase === 'draft');
  if (draft) return { step: 'plan', reason: `Preencha a tarefa ${draft.id} antes de implementar.` };
  return { step: 'plan', reason: 'Confira as dependências das tarefas em flow antes de prosseguir.' };
}

export function change_activity(item, command, { by, reason, priority }) {
  if (command === 'prioritize') {
    item.priority = positive_number(priority, 'priority');
    return;
  }
  if (command === 'start') {
    if (item.activity) throw new EosError('already_started', 'A tarefa já tem responsável.');
    if (!by?.trim()) throw new EosError('missing_argument', 'Indique o responsável em --by.');
    item.activity = { owner: by.trim(), started_at: now(), waits: [] };
    return;
  }
  if (!item.activity) throw new EosError('not_started', 'Registre o início da tarefa.');
  const current = waiting(item);
  if (command === 'block') {
    if (current) throw new EosError('external_block', 'A tarefa já aguarda uma resposta.');
    if (!by?.trim() || !reason?.trim()) throw new EosError('missing_argument', 'Informe --by e --reason para a espera.');
    item.activity.waits.push({ by: by.trim(), reason: reason.trim(), started_at: now() });
  } else {
    if (!current) throw new EosError('not_waiting', 'A tarefa não tem espera externa.');
    current.resumed_at = now();
  }
}
