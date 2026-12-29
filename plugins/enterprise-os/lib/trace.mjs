import { EosError } from './git.mjs';

function lines(text) {
  const result = [];
  let fence;
  for (const line of (text || '').split('\n')) {
    const marker = line.trim().match(/^(```+|~~~+)/)?.[0];
    if (marker) {
      if (!fence) fence = marker;
      else if (marker.startsWith(fence)) fence = null;
    } else if (!fence) result.push(line.trim().replace(/^(?:[-*+]|\d+[.)])\s+/, ''));
  }
  return result;
}

export function requirements(text) {
  const ids = new Map();
  for (const line of lines(text)) {
    const match = line.match(/^(R[1-9]\d*)\s*[:.–—-]\s*(.*)$/);
    if (!match) continue;
    const [, id, description] = match;
    if (!description || ids.has(id)) throw new EosError('invalid_requirement', `Requisito vazio ou repetido em ${id}.`);
    ids.set(id, { id, description, cases: [] });
  }
  return ids;
}

export function trace_plan(state, spec, bodies) {
  if (state.route !== 'full' || !spec) return;
  const required = state.approval?.trace_version === 1;
  const issues = [];
  let rules;
  try {
    rules = requirements(spec);
  } catch (error) {
    return { required, requirements: [], issues: [{ code: error.code, message: error.message }] };
  }
  if (!rules.size) issues.push({ code: 'missing_requirements' });
  for (const [ticket, body] of bodies) {
    if (!body) continue;
    const rows = lines(body);
    const changes = new Map();
    for (const row of rows) {
      const match = row.match(/^evidence_change\s+(R[1-9]\d*(?:\.[1-9]\d*)?)\s*\|\s*(.*)$/);
      if (!match) continue;
      const [, id, reason] = match;
      if (!reason || changes.has(id)) issues.push({ code: 'invalid_evidence_change', ticket, id });
      else changes.set(id, reason.replace(/\s+/g, ' '));
    }
    let count = 0;
    for (const line of rows) {
      const match = line.match(/^((R[1-9]\d*)(?:\.[1-9]\d*)?)\s*\|([^|]*)\|(.*)$/);
      if (!match) continue;
      const [, id, requirement, name, expected] = match.map(value => value.trim());
      const rule = rules.get(requirement);
      count++;
      if (!rule) issues.push({ code: 'unknown_requirement', ticket, requirement });
      else if (!name || !expected) issues.push({ code: 'incomplete_case', ticket, id });
      else if (rule.cases.some(item => item.id === id && item.ticket === ticket)) issues.push({ code: 'duplicate_case', ticket, id });
      else {
        const item = { ticket, id, name, expected };
        if (changes.has(id)) item.evidence_change = changes.get(id);
        changes.delete(id);
        rule.cases.push(item);
      }
    }
    for (const id of changes.keys()) issues.push({ code: 'unknown_evidence_case', ticket, id });
    if (!count) issues.push({ code: 'unlinked_ticket', ticket });
  }
  for (const rule of rules.values()) {
    if (!rule.cases.length) issues.push({ code: 'missing_case', requirement: rule.id });
  }
  return { required, requirements: [...rules.values()], issues };
}

function cases(trace) {
  return trace?.requirements.flatMap(rule => rule.cases) ?? [];
}

export function select_case(trace, ticket, id) {
  if (id === undefined) return;
  const item = cases(trace).find(item => item.ticket === ticket && item.id === id);
  if (!item) throw new EosError('unknown_case', 'Informe um caso declarado na tarefa da rota completa.', 'eos status SLUG');
  return item;
}

export function case_proofs(state, item, key) {
  const required = new Map();
  let latest;
  for (const entry of state.verifications) {
    if (entry.ticket !== item.ticket || entry.case_id !== item.id || entry.supplemental) continue;
    // A second failing command adds an obligation. A cosmetic ticket edit invalidates passes, never failures.
    if (entry.evidence_error === 'assertion_failed' && (!item.evidence_change || item.evidence_change === entry.evidence_change)) {
      required.set(entry.command_hash, null);
    }
    if (entry.proof_sha256 !== key) continue;
    latest = entry;
    if (required.has(entry.command_hash)) required.set(entry.command_hash, entry);
  }
  return { required, latest };
}

export function evidence_for(state, plan, item, current) {
  const key = plan.tickets.find(ticket => ticket.id === item.ticket)?.key;
  if (!key) return null;
  const { required, latest } = case_proofs(state, item, key);
  let entry = latest;
  if (latest?.passed && latest.fingerprint === current) {
    for (const proof of required.values()) {
      if (!proof?.passed || proof.fingerprint !== current) {
        entry = proof;
        break;
      }
    }
  }
  if (!entry) return null;
  return {
    verification: state.verifications.indexOf(entry) + 1, kind: entry.evidence_kind, at: entry.at, passed: entry.passed,
    observed: entry.observed, by: entry.by,
    fingerprint: entry.fingerprint, command: entry.runs[0]?.command, error: entry.evidence_error,
  };
}

export function pending_cases(state, plan, current, ticket) {
  if (!plan.trace?.required) return [];
  return cases(plan.trace).filter(item => {
    if (ticket && item.ticket !== ticket) return false;
    const evidence = evidence_for(state, plan, item, current);
    return !evidence?.passed || evidence.fingerprint !== current;
  }).map(({ ticket, id }) => ({ ticket, id }));
}

export function trace_status(state, plan, current, review) {
  if (!plan.trace) return;
  const requirements = plan.trace.requirements.map(rule => ({
    ...rule, review: review?.requirements?.[rule.id]
      ? { ...review.requirements[rule.id], by: review.by, round: review.round, fingerprint: review.fingerprint } : null,
    cases: rule.cases.map(item => {
      const evidence = evidence_for(state, plan, item, current);
      return { ...item, evidence, current: evidence?.fingerprint === current };
    }),
  }));
  return { ...plan.trace, requirements };
}

export function review_rules(trace, report, verdict) {
  if (!trace || verdict !== 'pass') return;
  const decisions = new Map();
  for (const line of lines(report)) {
    const match = line.match(/^(R[1-9]\d*)\s*\|([^|]*)\|(.*)$/);
    if (!match) continue;
    const [, id, result, reason] = match.map(value => value.trim());
    if (!trace.requirements.some(rule => rule.id === id) || decisions.has(id) || result !== 'pass' || !reason) {
      throw new EosError('invalid_review', `Confira o parecer da regra ${id}.`);
    }
    decisions.set(id, { verdict: result, reason });
  }
  if (trace.required) {
    const missing = trace.requirements.filter(rule => !decisions.has(rule.id));
    if (missing.length) throw new EosError('incomplete_review', `Falta o parecer de ${missing.map(rule => rule.id).join(', ')}.`, 'Use R1 | pass | justificativa por requisito.');
  }
  return Object.fromEntries(decisions);
}
