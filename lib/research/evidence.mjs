import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { LosError } from '../git.mjs';
import { SLUG, readJson } from '../store.mjs';

const weights = { fundamentals: 20, implementation: 25, comparison: 15, best_practices: 20, real_world: 10, current_state: 10 };
export const filled = value => typeof value === 'string' && Boolean(value.trim());
export const progress = number => 'wave-' + number + '-progress.jsonl';

export function source_url(value) {
  if (!filled(value) || !URL.canParse(value) || /[\s<>]/.test(value)) return false;
  const url = new URL(value);
  return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password;
}

function source_valid(source) {
  if (!source || !['title', 'url', 'date', 'locator', 'excerpt'].every(k => filled(source[k]))) return false;
  if (!['official', 'academic', 'technical', 'community'].includes(source.kind)) return false;
  if (source.extraction_method != null && !['webfetch', 'etl', 'playwright', 'manual_paste'].includes(source.extraction_method)) return false;
  if (source.extraction_quality != null && !['full', 'blocked_fallback_used'].includes(source.extraction_quality)) return false;
  if (source.extraction_quality === 'blocked_fallback_used' && !filled(source.extraction_notes)) return false;
  if (source.extraction_attempts != null && (!Number.isSafeInteger(source.extraction_attempts) || source.extraction_attempts < 1)) return false;
  if (source.extraction_ladder_steps_tried != null && (!Array.isArray(source.extraction_ladder_steps_tried) || !source.extraction_ladder_steps_tried.every(filled))) return false;
  if (!source_url(source.url)) return false;
  return source.date === 'date_unknown' || (/^\d{4}(-\d\d(-\d\d)?)?$/.test(source.date)
    && Number.isFinite(Date.parse(source.date)) && new Date(source.date).toISOString().startsWith(source.date));
}

function valid_usage(row) {
  return (row.tokens == null || (Number.isSafeInteger(row.tokens) && row.tokens >= 0))
    && (row.cost_usd == null || (Number.isFinite(row.cost_usd) && row.cost_usd >= 0 && ['exact', 'approximate'].includes(row.cost_confidence)));
}

function evidence(file, number, recovered = []) {
  const { questions } = readJson(file('brief.json'));
  if (!Array.isArray(recovered)) throw new LosError('invalid_evidence', 'Use uma lista em recovered.');
  const rows = [];
  const ids = new Set();
  function collect(row, wave, i) {
    if (!questions.some(q => q.id === row?.question_id) || !filled(row.tool) || !valid_usage(row)
      || !(filled(row.gap) ? !row.source && !row.finding : filled(row.id) && SLUG.test(row.id) && !ids.has(row.id)
        && filled(row.finding) && source_valid(row.source))) {
      throw new LosError('invalid_evidence', 'Confira ' + (wave ? progress(wave) : 'synthesis.json · recovered') + ', entrada ' + (i + 1) + '.');
    }
    if (row.source) ids.add(row.id);
    rows.push({ ...row, wave });
  }
  for (let wave = 1; wave <= number; wave++) {
    const lines = readFileSync(file(progress(wave)), 'utf8').trim().split('\n');
    for (const [i, line] of lines.entries()) {
      let row;
      try { row = JSON.parse(line); } catch {}
      collect(row, wave, i);
    }
  }
  recovered.forEach((row, i) => collect(row, null, i));
  return { questions, rows, answers: rows.filter(row => row.source) };
}

function usage_totals(rows, started, ended) {
  const known = rows.filter(row => row.cost_usd != null);
  const cost_confidence = known.length < rows.length || !known.length ? 'unavailable'
    : known.every(row => row.cost_confidence === 'exact') ? 'exact' : 'approximate';
  return {
    cost_confidence, cost_usd_used: known.length ? Number(known.reduce((sum, row) => sum + row.cost_usd, 0).toFixed(8)) : null,
    tokens_used: rows.some(row => row.tokens != null) ? rows.reduce((sum, row) => sum + (row.tokens ?? 0), 0) : null,
    tokens_complete: rows.every(row => row.tokens != null),
    wallclock_used: Math.floor((ended - Date.parse(started)) / 1000),
  };
}

export function budget_limit(usage, budget) {
  if (usage.tokens_used > budget.token_max * 0.85) return 'token_budget';
  if (usage.cost_usd_used > budget.cost_usd_max) return 'cost_usd';
  if (usage.wallclock_used > budget.wallclock_max_sec) return 'wallclock';
  return null;
}

export function evaluate(state, file, number, started, ended = Date.now()) {
  const { questions, rows, answers } = evidence(file, number);
  const gaps = [];
  const coverage_breakdown = {};
  let total = 0;
  for (const dimension of new Set(questions.map(q => q.dimension))) {
    const group = questions.filter(q => q.dimension === dimension);
    const unanswered = group.filter(q => !answers.some(row => {
      if (row.question_id !== q.id) return false;
      if (!q.required_source) return true;
      const url = q.required_url ?? q.required_source;
      if (source_url(url)) return row.source.url === url;
      // Reproduce old metrics only. A historical label cannot authorize a new handoff.
      return state.status === 'completed' && q.required_source === row.required_source;
    }));
    const ratio = 1 - unanswered.length / group.length;
    coverage_breakdown[dimension] = Math.round(ratio * 1000) / 10;
    total += state.inputs.follow_up ? 100 * (group.length - unanswered.length) / questions.length : (weights[dimension] ?? 20) * ratio;
    for (const q of unanswered) {
      const tried = rows.filter(row => row.question_id === q.id);
      gaps.push({ id: 'G' + String(questions.indexOf(q) + 1).padStart(3, '0'), question_id: q.id, question: q.question,
        source_hint: q.required_source ?? tried.at(-1)?.gap ?? null, priority: weights[dimension] ?? 20,
        attempts: tried.length, status: 'open', opened_in_wave: 1, closed_in_wave: null, closed_by_source: null });
    }
  }
  const coverage_score = Math.round(total * 10) / 10;
  const key = row => row.finding.trim().toLowerCase().replace(/\s+/g, ' ');
  const previous = new Set(answers.filter(row => row.wave < number).map(key));
  const facts = new Set(answers.filter(row => row.wave === number).map(key));
  const new_information_ratio = facts.size ? [...facts].filter(fact => !previous.has(fact)).length / facts.size : 1;
  const usage = usage_totals(rows, started, ended);
  const sufficient = coverage_score >= 70 && !gaps.some(g => state.mandatory_additions.some(m => m.question_id === g.question_id));
  const stop_reason = number === 3 && coverage_score < 50 ? 'wave_max_with_low_coverage'
    : budget_limit(usage, state.budget) ?? (sufficient ? 'coverage_score' : !gaps.length ? 'gap_convergence'
      : new_information_ratio < 0.05 ? 'new_information_ratio' : number === 3 ? 'max_waves' : null);
  const coverage_gate_verdict = sufficient ? 'APPROVE' : stop_reason && coverage_score < 50 ? 'VETO' : 'REVIEW';
  return { coverage_score, coverage_breakdown, coverage_gate_verdict, new_information_ratio, gaps, stop_reason, usage, answers };
}

export function synthesis(file, log, draft, ended) {
  const { rows, answers } = evidence(file, log.phases.p3_execute_research.waves.length, draft?.recovered);
  const perspectives = draft?.perspectives ?? [];
  if (!Array.isArray(perspectives) || !perspectives.every(p => filled(p?.model) && filled(p.response) && filled(p.disagreement)
    && valid_usage(p) && Array.isArray(p.evidence) && p.evidence.length && p.evidence.every(id => answers.some(row => row.id === id)))) {
    throw new LosError('invalid_synthesis', 'Confira modelo, resposta, divergência, evidências e consumo de cada perspectiva.');
  }
  const inputs = { recovered: draft?.recovered ?? [], perspectives };
  const name = 'synthesis-inputs.json';
  if (log.artifacts.required.includes(name)) {
    const previous = readJson(file(name));
    for (const field of Object.keys(inputs)) {
      if (!isDeepStrictEqual(previous[field], inputs[field].slice(0, previous[field].length))) {
        throw new LosError('invalid_synthesis', 'Restaure as entradas de ' + field + ' de ' + name + ' e acrescente as novas ao final.');
      }
    }
  }
  const checkpoint = { [name]: inputs };
  return { answers, perspectives, checkpoint, usage: usage_totals([...rows, ...perspectives], log.timestamp_started, Date.parse(ended)) };
}

export function citations(draft, answers) {
  const claims = draft?.claims;
  if (!Array.isArray(claims) || !claims.length || !claims.every(c => filled(c?.id) && SLUG.test(c.id) && filled(c.text)
    && ['high', 'medium', 'low'].includes(c.confidence) && Array.isArray(c.checks))
    || new Set(claims.map(c => c.id)).size !== claims.length || new Set(claims.map(c => c.text.trim())).size !== claims.length) {
    throw new LosError('invalid_synthesis', 'Inclua afirmações distintas com id, text, confidence e checks.');
  }
  const by_id = new Map(answers.map(row => [row.id, row]));
  const unsupported = [];
  for (const claim of claims) {
    const verified = claim.checks.length && claim.checks.every(check => {
      const source = by_id.get(check?.evidence_id)?.source;
      if (!source || !filled(check.quote) || !filled(check.rationale) || !source.excerpt.includes(check.quote)) return false;
      const date = check.checked_at;
      return typeof date === 'string' && /^\d{4}-\d\d-\d\d$/.test(date) && Number.isFinite(Date.parse(date))
        && new Date(date).toISOString().startsWith(date) && Date.parse(date) <= Date.now()
        && (source.date === 'date_unknown' || date >= source.date);
    });
    if (!verified) unsupported.push(claim.id);
  }
  const verified_ratio = (claims.length - unsupported.length) / claims.length;
  return { verified_ratio, unsupported, citation_gate_verdict: verified_ratio < 0.85 ? 'VETO' : unsupported.length ? 'REVIEW' : 'APPROVE' };
}
