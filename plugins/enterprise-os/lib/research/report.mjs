import { EosError } from '../git.mjs';
import { now } from '../store.mjs';
import { filled } from './evidence.mjs';

export function require_field(condition, message) {
  if (!condition) throw new EosError('invalid_synthesis', message);
}

const list = values => values.map(value => '- ' + value).join('\n');
const document = sections => sections.filter(Boolean).join('\n\n') + '\n';
const confidence = { high: 'HIGH', medium: 'MEDIA', low: 'LOW' };
const cell = text => text.replaceAll('|', '\\|').replace(/\s+/g, ' ');

function source_records(answers) {
  const sources = new Map();
  for (const { source, wave } of answers) {
    if (sources.has(source.url)) continue;
    const flags = [];
    if (source.date === 'date_unknown') flags.push('no_date');
    if (source.sponsored) flags.push('sponsored');
    if (source.has_author === false) flags.push('no_author');
    const multiplier = { academic: 1.4, official: 1.3, technical: 1, community: 0.7 }[source.kind]
      - flags.reduce((sum, flag) => sum + (flag === 'no_date' ? 0.1 : 0.2), 0);
    const credibility = multiplier >= 1.2 ? 'HIGH' : multiplier >= 0.9 ? 'MEDIUM' : 'LOW';
    sources.set(source.url, { ...source, id: 's' + (sources.size + 1), flags, credibility,
      multiplier: Number(Math.max(0.4, multiplier).toFixed(2)), first_seen_in: wave ? 'wave-' + wave + '-progress.jsonl' : 'synthesis.json' });
  }
  return [...sources.values()];
}

function quick_wins(draft) {
  const selected = draft.actions.filter(action => action.value === 'high' && ['XS', 'S'].includes(action.effort)
    && Number.isInteger(action.days) && action.days >= 0 && action.days <= 7);
  if (selected.length < 3) require_field(filled(draft.quick_wins_gap), 'Justifique menos de três ganhos rápidos em quick_wins_gap.');
  const table = ['| ID | Destino | Ação | Evidência |', '|---|---|---|---|',
    ...selected.map((action, i) => '| ' + (i + 1) + ' | ' + cell(action.target) + ' | ' + cell(action.title)
      + ' | 02-research-report.md §' + (draft.claims.findIndex(c => c.id === action.claim) + 1) + ' |')];
  return { count: selected.length, body: document([
    selected.length && '## Quick Wins Selecionados', selected.length && table.join('\n'),
    selected.length < 3 && '## Quick Wins Não Encontrados', selected.length < 3 && draft.quick_wins_gap,
  ]) };
}

export function report(state, log, draft, answers, brief, generated_at = now()) {
  const { coverage_score, coverage_breakdown, coverage_gate_verdict, citation_gate_verdict, stop_reason, unsupported } = state;
  const sources = source_records(answers);
  const known = sources.filter(s => s.date !== 'date_unknown').length;
  require_field((sources.length - known) / sources.length < 0.3, 'Verifique a data das fontes antes de concluir.');
  require_field([draft.summary, draft.decision, draft.tradeoff].every(filled), 'Inclua summary, decision e tradeoff.');
  require_field(Array.isArray(draft.actions) && draft.actions.length && draft.actions.every(a => [a?.title, a?.target, a?.acceptance].every(filled) && (!state.provenance || filled(a?.owner))
    && draft.claims.some(c => c.id === a.claim && !unsupported.includes(c.id))), 'Cada ação exige responsável, destino, critério de aceite e uma afirmação sustentada.');
  require_field(!/^\s*(?:\x60{3}|~~~)/m.test([draft.decision, draft.tradeoff, ...draft.actions.flatMap(a => [a.title, a.owner, a.target, a.acceptance])].join('\n')),
    'Retire os blocos de código das recomendações.');
  const caveats = draft.caveats ?? [];
  require_field(Array.isArray(caveats) && caveats.every(filled) && (caveats.length || (!state.gaps.length && !unsupported.length)),
    'Explique as limitações em caveats.');
  const wins = quick_wins(draft);
  const by_id = new Map(answers.map(row => [row.id, row]));
  const findings = draft.claims.map((c, i) => {
    const missing = unsupported.includes(c.id);
    const refs = missing ? 'Sem sustentação verificada' : c.checks.map(check => {
      const source = by_id.get(check.evidence_id).source;
      return '[' + cell(source.title) + '](' + source.url + ') · ' + source.locator + ' · ' + check.rationale;
    }).join('\n');
    return document(['### §' + (i + 1) + ' [' + (missing ? 'LOW' : confidence[c.confidence]) + ' — ' + c.id + ']', c.text, refs]);
  });
  const limitations = [...caveats, ...state.gaps.map(g => g.question), ...unsupported.map(id => 'Afirmação sem apoio confirmado · ' + id)];
  if (log.phases.p37_multi_llm.gap) limitations.push('Faltou uma perspectiva independente de outro modelo.');
  const perspectives = (draft.perspectives ?? []).map(p => document(['### ' + p.model, p.response, p.disagreement,
    list(p.evidence.map(id => by_id.get(id).source.url))]));
  const path = draft.actions.map((a, i) => (i + 1) + '. **' + a.title + '** · ' + [a.owner, a.target, a.acceptance, a.claim].filter(Boolean).join(' · ')).join('\n');
  const report_text = document(['# ' + brief.topic, draft.summary, '## Caminho de resolução', path, '## Scope', list(brief.scope), ...findings,
    ...perspectives,
    '## Fontes', list(sources.map(s => '[' + cell(s.title) + '](' + s.url + ') — ' + s.date)),
    limitations.length && '## Caveats', list(limitations), '## Stop Reason', stop_reason]);
  const recommendations = document(['# Recomendações', draft.decision, draft.tradeoff,
    ...draft.actions.map(a => '## ' + a.title + '\n\n' + [a.owner, a.target, a.acceptance, a.claim].filter(Boolean).join(' · ')),
    limitations.length && '## Caveats', list(limitations)]);
  const axis = checks => ({ passed: checks.filter(Boolean).length, total: checks.length });
  const rubrics = {
    information_recall: axis([!state.gaps.length, known === sources.length, sources.length >= 2]),
    analysis: axis([!unsupported.length, filled(draft.tradeoff), coverage_score >= 70]),
    presentation: axis([report_text.length >= 500, recommendations.length >= 200, wins.count >= 3 || filled(draft.quick_wins_gap)]),
  };
  const runtime_contract = { workflow_version: '1.0', schema_version: '1.0', skill_version: '1.0', tool_contract_version: '1.0' };
  const metrics = {
    runtime_contract, workflow_version: runtime_contract.workflow_version, rubrics, coverage_score, coverage_breakdown,
    integrity_score: Math.round(state.verified_ratio * 100), citation_verified: !unsupported.length, verified_ratio: state.verified_ratio,
    coverage_gate_verdict, citation_gate_verdict, stop_reason, usage: state.usage, quick_wins_count: wins.count,
    sources: { total: sources.length, with_dates: known, freshness_ratio: known / sources.length },
    waves: log.phases.p3_execute_research.waves.length, elapsed_minutes: (Date.now() - Date.parse(log.timestamp_started)) / 60000,
  };
  const files = {
    '02-research-report.md': report_text, '03-recommendations.md': recommendations, 'quick-wins.md': wins.body,
    'metrics.yaml': metrics, 'curiosity_queue.yaml': { items: state.gaps.map(g => ({ question: g.question, status: 'open' })) },
  };
  if (perspectives.length) files['XX-llm-deep-research.md'] = document(['# Perspectivas adicionais', ...perspectives]);
  if (state.inputs.product_discovery) {
    const headings = { jtbd: 'JTBD', competitors: 'Alternativas e dores', willingness_to_pay: 'Disposição a pagar (WTP)',
      blue_ocean: 'Espaço de diferenciação', validation: 'Experimentos de validação' };
    const players = draft.players ?? [];
    if (!Array.isArray(players) || new Set(players.map(p => p?.name?.trim().toLowerCase()).filter(Boolean)).size < 3) {
      throw new EosError('product_gap', 'Identifique pelo menos três alternativas com evidências.');
    }
    const sections = ['# Descoberta de produto', 'Insumos para validação. A decisão comercial fica com quem conduz o experimento.'];
    for (const [key, heading] of Object.entries(headings)) {
      const ids = brief.questions.filter(q => q.dimension === key).map(q => q.id);
      const entries = draft.claims.filter(c => !unsupported.includes(c.id)).flatMap(c => c.checks.flatMap(check => {
        const row = by_id.get(check.evidence_id);
        return ids.includes(row.question_id) ? [c.text + ' · ' + row.source.url] : [];
      }));
      if (!entries.length) throw new EosError('product_gap', 'Faltam evidências verificadas para ' + heading);
      sections.push('## ' + heading, list(entries));
      if (key === 'competitors') sections.push(list(players.map(p => p.name + ' · ' + p.claim)));
    }
    files['product-discovery.md'] = document(sections);
  }
  structured(state, draft, answers, sources, metrics, files, brief, generated_at);
  files['README.md'] = document(['# ' + brief.topic, '## TL;DR', draft.summary, '## Research Metadata',
    JSON.stringify(metrics, null, 2), '## Arquivos', list([...Object.keys(state.files), ...Object.keys(files)].map(name => '[' + name + '](./' + name + ')'))]);
  return files;
}

function structured(state, draft, answers, sources, metrics, files, brief, generated_at) {
  const slug = state.output_dir.split('/').at(-1);
  const meta = { schema_version: '1.0', generator: 'enterprise-os', research_slug: slug, generated_at, derived_from_research: true };
  const by_id = new Map(answers.map(row => [row.id, row]));
  const by_url = new Map(sources.map(s => [s.url, s.id]));
  const claims = draft.claims.map((c, i) => {
    const supported = !state.unsupported.includes(c.id);
    const rows = c.checks.map(check => by_id.get(check?.evidence_id)).filter(Boolean);
    const evidence = supported ? [...new Set(rows.map(row => by_url.get(row.source.url)))] : [];
    return { id: c.id, claim_id: 'C' + String(i + 1).padStart(3, '0'), claim: c.text, text: c.text, original_claim: c.original_claim ?? c.text,
      rewritten: Boolean(c.original_claim && c.original_claim !== c.text), evidence, evidence_grade: c.evidence_grade ?? null,
      confidence: supported ? c.confidence : 'none', status: supported ? 'supported' : 'unsupported',
      implication: c.implication, wave_introduced: rows[0]?.wave ?? null };
  });
  const distribution = { total: claims.length, supported: claims.length - state.unsupported.length,
    unsupported: state.unsupported.length, unknown: 0, ambiguous: 0, rewritten: claims.filter(c => c.rewritten).length };
  const decision = { id: 'd1', decision: draft.decision, consequence: draft.tradeoff, status: 'proposed',
    evidence: [...new Set(draft.actions.map(a => a.claim))], alternatives_rejected: draft.alternatives ?? [] };
  const actions = draft.actions.map((a, i) => ({ id: 'a' + (i + 1), title: a.title, priority: a.priority,
    owner_hint: a.owner ?? a.target, ...(a.owner ? { target:a.target } : {}), status: 'proposed', evidence: a.claim, acceptance_criteria: [a.acceptance] }));
  for (const [field, names] of [['risks', ['risk', 'mitigation']], ['patterns', ['name', 'description']], ['players', ['name']]]) {
    const rows = draft[field] ?? [];
    require_field(Array.isArray(rows) && rows.every(row => names.every(name => filled(row?.[name]))
      && claims.some(c => c.id === row.claim && c.status === 'supported')), 'Confira evidências em ' + field + '.');
  }
  const risks = (draft.risks ?? []).map((r, i) => ({ ...r, id: 'r' + (i + 1), evidence: r.claim }));
  const patterns = (draft.patterns ?? []).map((p, i) => ({ ...p, id: 'u' + (i + 1) }));
  const players = (draft.players ?? []).map((p, i) => ({ ...p, id: 'p' + (i + 1), number: i + 1 }));
  const nodes = [];
  const edges = [];
  function node(id, label, type, path, parents) {
    nodes.push({ id, slug, type, label, path });
    for (const from of parents) edges.push({ from, to: id, relation: type === 'claim' ? 'supports' : 'informs' });
  }
  node('root', state.inputs.query, 'root', 'README.md', []);
  node('query', state.inputs.query, 'query', '00-query-original.md', ['root']);
  for (let n = 1; n <= metrics.waves; n++) node('w' + n, 'Rodada ' + n, 'wave', 'wave-' + n + '-summary.md', ['query']);
  if (answers.some(a => !a.wave)) node('recovery', 'Revisão de citações', 'verification', 'synthesis.json', ['query']);
  for (const s of sources) node(s.id, s.title, 'source', s.url,
    [...new Set(answers.filter(a => a.source.url === s.url).map(a => a.wave ? 'w' + a.wave : 'recovery'))]);
  for (const c of claims) node(c.id, c.claim, 'claim', 'claims.yaml', c.evidence);
  node('report', draft.summary, 'report', '02-research-report.md', claims.map(c => c.id));
  node(decision.id, decision.decision, 'decision', 'decision-ledger.yaml', decision.evidence);
  for (const a of actions) node(a.id, a.title, 'action', 'action-plan.yaml', [a.evidence]);
  for (const r of risks) node(r.id, r.risk, 'risk', 'risk-register.yaml', [r.evidence]);
  for (const p of players) node(p.id, p.name, 'player', 'players.yaml', [p.claim]);
  require_field(new Set(nodes.map(node => node.id)).size === nodes.length, 'Evite IDs reservados no grafo. Use c1, c2 etc.');
  const graph = { ...meta, slug, root_id: 'root', nodes, edges, node_count: nodes.length, edge_count: edges.length,
    links: edges.map(e => ({ source: e.from, target: e.to, relation: e.relation })) };
  const kind = state.inputs.product_discovery ? 'product' : 'tech';
  const dimensions = Object.keys(metrics.coverage_breakdown);
  const profile = { type: kind, primary_question: state.inputs.query, intent: draft.summary };
  const rubric = { dimension_pack: kind, dimensions };
  Object.assign(files, {
    'research-profile.yaml': { ...meta, profile, rubric_profile: rubric },
    'decision-rubric.yaml': { ...meta, profile, status: 'not_applicable', model: rubric, players: [],
      applicability: { player_count: players.length, claim_count: claims.length, reason: 'Sem matriz de comparação.' } },
    'research-contract.json': { schema: '1.0', generated_at: meta.generated_at, research_kind: kind, objective: state.inputs.query,
      decision_context: { primary_decision: draft.decision, not_a_benchmark: true },
      taxonomy: { categories: dimensions, unit_of_analysis: 'question' },
      rubric_model: { method_family: 'coverage', dimensions_or_criteria: dimensions, pass_or_saturation_rule: 'coverage_score >= 70 and all required sources checked' },
      evidence_model: { primary_evidence: 'sources.yaml', claim_trace_required: true, known_weakness: draft.tradeoff },
      stop_rules: { stop_when: metrics.stop_reason, do_not_stop_when: 'open questions within budget and below target' } },
    'sources.yaml': { ...meta, sources, totals: { ...metrics.sources, date_unknown: sources.length - metrics.sources.with_dates } },
    'claims.yaml': { ...meta, claims, confidence_distribution: distribution, open_evidence_gaps: state.unsupported },
    'action-plan.yaml': { ...meta, actions, decision: { ...decision, recommendation: draft.decision, summary: draft.summary }, roadmap: draft.roadmap ?? [] },
    'risk-register.yaml': { ...meta, risks }, 'decision-ledger.yaml': { ...meta, decisions: [decision] },
    'players.yaml': { ...meta, players }, 'ux-patterns.yaml': { ...meta, patterns },
    'matrices.yaml': { ...meta, matrices: [] }, 'research-graph.json': graph,
  });
  const panels = {
    map: ['README.md', 'research-profile.yaml', 'metrics.yaml', 'pipeline-state.yaml', 'research-graph.json', 'matrices.yaml'],
    recommendations: ['action-plan.yaml', '03-recommendations.md', 'quick-wins.md', 'risk-register.yaml', 'decision-ledger.yaml'],
    evidence: ['claims.yaml', 'sources.yaml', 'research-graph.json', 'validation-report.yaml'], waves: ['execution-log.jsonl'], sources: ['sources.yaml'],
    players: ['players.yaml', 'decision-rubric.yaml'], curiosity: ['curiosity_queue.yaml'], document: ['README.md'],
  };
  const tabs = {};
  if (brief.candidates) {
    comparison(files, brief, draft, state, players, claims);
    panels.recommendations.push('gap-analysis.md');
    if (players.length >= 3) panels.recommendations.push('recommendations-by-use-case.md');
  }
  const checks = [];
  for (const [key, names] of Object.entries(panels)) {
    const present = names.filter(name => ['README.md', 'validation-report.yaml', 'pipeline-state.yaml'].includes(name) || files[name] || state.files[name]);
    const missing = names.filter(name => !present.includes(name));
    tabs[key] = { tier: 'required', status: missing.length ? 'partial' : 'complete', primary_artifacts: names, present_artifacts: present, missing_artifacts: missing };
    checks.push({ id: 'TAB-' + key, check: key, status: missing.length ? 'fail' : 'pass', evidence: present });
  }
  const gold_evidence = { sources: sources.length, graph_nodes: nodes.length, graph_edges: edges.length,
    actions: actions.length, players: players.length, claims: claims.length };
  const artifact_completeness_score = Math.round(100 * checks.filter(c => c.status === 'pass').length / checks.length);
  const dashboard_readiness_score = Math.round([sources.length * 8, nodes.length * 4, edges.length * 2, actions.length * 20,
    players.length * 12, claims.length * 20].reduce((sum, value) => sum + Math.min(value, 100), 0) / 6);
  files['dashboard-manifest.yaml'] = { ...meta, schema_version: 'enterprise-os-research-dashboard-v1', mode: 'research', tabs,
    quality_bars: { coverage_score: metrics.coverage_score, integrity_score: metrics.integrity_score, artifact_completeness_score, dashboard_readiness_score },
    gold_evidence };
  files['validation-report.yaml'] = { ...meta, checks, status: artifact_completeness_score === 100 ? 'pass' : 'fail' };
}

function comparison(files, brief, draft, state, players, claims) {
  const { candidates, criteria } = brief;
  const values = { confirmed: 2, partial: 1, uncertain: 0.5, not_present: 0 };
  require_field(players.length === candidates.length && candidates.every((name, i) => name === players[i].name)
    && Array.isArray(draft.rows) && draft.rows.length === criteria.length && filled(draft.gap_analysis),
  'Preencha players na ordem declarada, uma linha por critério e gap_analysis.');
  const rows = criteria.map(c => {
    const row = draft.rows.find(r => r?.criterion === c.id);
    const cells = Object.fromEntries(candidates.map(name => {
      const item = row?.cells?.[name];
      require_field(item && Object.hasOwn(values, item.status) && claims.some(claim => claim.id === item.claim && claim.status === 'supported'),
        'Preencha o estado e a evidência de ' + name + ' em ' + c.id + ' ou registre a lacuna antes de comparar.');
      return [name, { status: item.status, score: values[item.status], claim: item.claim }];
    }));
    return { criterion: c.id, title: c.title, cells };
  });
  const weights = Object.fromEntries(criteria.map(c => [c.id, c.weight]));
  const calibration = { type: 'interpretive', scale: values, calibrated_by: 'criteria.md',
    disclaimer: 'A pontuação representa a interpretação das evidências disponíveis.', reproducibility: 'medium' };
  const cells = rows.map(r => [r.title, ...candidates.map(name => r.cells[name].status)]);
  Object.assign(files['matrices.yaml'], { comparison_pattern: 'multi_player', players: candidates, rows, weights,
    scoring_calibration: calibration, matrices: [{ id: 'm1', title: 'Comparação', players: candidates, columns: ['Critério', ...candidates],
      row_count: rows.length, cells, first_seen_in: '02-research-report.md' }] });
  Object.assign(files['decision-rubric.yaml'], { status: 'applicable', players, dimensions: criteria,
    applicability: { player_count: players.length, matrix_count: 1 }, scoring_calibration: calibration });
  const scores = players.map(p => {
    const total = rows.reduce((sum, r) => sum + r.cells[p.name].score * weights[r.criterion], 0);
    return p.id + ',' + (total / criteria.reduce((sum, c) => sum + c.weight, 0)).toFixed(6);
  });
  files['scores.csv'] = ['player_id,score', ...scores].join('\n') + '\n';
  if (criteria.length >= 3) {
    const slug = state.output_dir.split('/').at(-1);
    files['scripts/scoring-' + slug + '.py'] = [
      'import json, sys', 'from pathlib import Path', 'root = Path(sys.argv[1])',
      'matrix = json.loads((root / "matrices.yaml").read_text(encoding="utf-8"))',
      'weights = ' + JSON.stringify(weights), 'print("player_id,score")',
      'for i, name in enumerate(matrix["players"], 1):',
      '    total = sum(r["cells"][name]["score"] * weights[r["criterion"]] for r in matrix["rows"])',
      '    print(f"p{i},{total / sum(weights.values()):.6f}")', '',
    ].join('\n');
  }
  files['gap-analysis.md'] = document(['# Lacunas por critério', draft.gap_analysis,
    ...rows.map(r => '## ' + r.title + '\n\n' + list(candidates.map(name => name + ' · ' + r.cells[name].status + ' · ' + r.cells[name].claim)))]);
  files['02-research-report.md'] += '\nVer análise dedicada de lacunas: [./gap-analysis.md](./gap-analysis.md)\n';
  if (players.length >= 3) {
    const cases = draft.use_cases;
    require_field(Array.isArray(cases) && new Set(cases.map(c => c?.title)).size >= 5 && cases.every(c => filled(c?.title)
      && candidates.includes(c.primary) && candidates.includes(c.secondary) && c.primary !== c.secondary
      && Object.hasOwn(weights, c.decisive_dimension) && filled(c.gap_to_mitigate)), 'Inclua cinco cenários de uso distintos com escolha, alternativa, critério e lacuna.');
    files['recommendations-by-use-case.md'] = document(['# Escolhas por cenário', ...cases.map((c, i) => document([
      '## ' + c.title, 'id: uc_' + (i + 1), [c.primary, c.secondary, c.decisive_dimension, c.gap_to_mitigate].join(' · ')])),
      '## Resumo', list(cases.map(c => c.title + ' · ' + c.primary))]);
  }
}
