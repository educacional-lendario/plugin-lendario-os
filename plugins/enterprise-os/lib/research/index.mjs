import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { EosError, repoRoot } from '../git.mjs';
import { budget_limit, citations, evaluate, filled, progress, source_url, synthesis } from './evidence.mjs';
import { report } from './report.mjs';
import { SLUG, now, project_path, readJson, sha256, with_lock, write_atomic, writeJson } from '../store.mjs';

import { authorship, stamp_markdown } from '../provenance.mjs';

const HELP = `eos research · Pesquisa técnica com evidências locais

  architecture --model ID --harness AMBIENTE [--snapshot ARQUIVO | --temporary ARQUIVO] [--topic TEMA]
    [--review HTML|-] [--comparison ID] [--request ID] [--no-open]  gerar e abrir a comparação no menu doc/index.html
  architecture --check                             conferir o mapa sem abrir o navegador
  views [--check | TEMA --input HTML --title NOME [--part ID --label NOME] [--model MODELO --source ARQUIVO [--request ID] [--no-open]]]  atualizar doc/index.html
  prior "PERGUNTA"
  scholarly --query "TEMA" [--adapter NOME ...] [--max-results N] [--check-signal] [--online]
  start SLUG --query "PERGUNTA" [--product-discovery | --pd] [--deep] [--yolo | --interactive]
             [--follow-up PASTA] [--no-parallel]
             [--budget-preset economy|standard|deep] [--cost-max USD]
  status PASTA
  plan PASTA --model ID [--harness AMBIENTE]       após preencher brief.json
  wave PASTA --model ID [--harness AMBIENTE]       avaliar wave-N-progress.jsonl e apontar lacunas
  finish PASTA --model ID [--harness AMBIENTE]     conferir citações e gerar o dossiê de synthesis.json
  rebuild PASTA              recuperar grafo e extrações ausentes sem sobrescrever edições
  validate PASTA [--bind-source ID=URL ...] [--exported]   conferir o dossiê, com --exported a partir do diretório atual
  halt PASTA --reason MOTIVO interromper preservando a pesquisa

Use a pasta devolvida em output_dir. A CLI não envia a pergunta nem compra acesso.`;
const text = { type: 'string' };
const flag = { type: 'boolean' };
const presets = { economy: [0.5, 100000, 300], standard: [2.5, 250000, 600], deep: [10, 800000, 1800] };
const log_name = 'learning-log.yaml';
const extracts = new Set(['research-graph.json', 'sources.yaml', 'players.yaml', 'ux-patterns.yaml', 'matrices.yaml',
  'claims.yaml', 'action-plan.yaml', 'risk-register.yaml', 'decision-ledger.yaml']);
const directory = /^docs\/research\/\d{4}-\d\d-\d\d-[a-z0-9-]+$/;
const phases = ['p00_init', 'p00c_log_init', 'p0_auto_clarify', 'p1_strategic_brief', 'p15_decompose', 'p2_generate_prompt',
  'p3_execute_research', 'p35_evaluate_coverage', 'p36_compress_wave', 'p37_multi_llm', 'p4_synthesize', 'p45_verify_citations',
  'p5_document', 'p5b_finalize'];
const tech = ['fundamentals', 'implementation', 'comparison', 'best_practices', 'real_world', 'current_state'];
const product = ['jtbd', 'competitors', 'willingness_to_pay', 'blue_ocean', 'validation'];

function invalid(message) {
  throw new EosError('invalid_arguments', message, 'eos research help');
}

function prior(root, query) {
  const base = project_path(root, 'docs', 'research');
  const normalize = text => text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[^\p{L}\d]+/gu, ' ').trim();
  const phrase = normalize(query);
  if (!phrase) invalid('Informe a pergunta.');
  const words = new Set(phrase.split(' ').filter(word => word.length > 2));
  const results = [];
  for (const entry of existsSync(base) ? readdirSync(base, { withFileTypes: true }) : []) {
    const folder = 'docs/research/' + entry.name;
    if (!entry.isDirectory() || !directory.test(folder)) continue;
    const original = project_path(base, entry.name, '00-query-original.md');
    const readme = project_path(base, entry.name, 'README.md');
    const lines = existsSync(original) ? readFileSync(original, 'utf8').split('\n').slice(0, 12).map(normalize) : [];
    const exact = lines.includes(phrase) && existsSync(readme);
    const title = existsSync(readme) ? normalize(readFileSync(readme, 'utf8').match(/^#[ \t]+(.+)$/m)?.[1] ?? '') : '';
    const terms = new Set(normalize([entry.name, title, ...lines].join(' ')).split(' '));
    const overlap = [...words].filter(word => terms.has(word)).length;
    if (exact || title === phrase || (overlap && overlap >= words.size / 2)) results.push({ folder, exact, overlap });
  }
  results.sort((a, b) => b.exact - a.exact || b.overlap - a.overlap || b.folder.localeCompare(a.folder));
  const verdict = results[0]?.exact ? 'SKIP' : results.length > 1 ? 'SYNTH_ONLY' : results.length ? 'FOCUSED_FOLLOWUP' : 'NEW_QUERY';
  return { verdict, matches: results.slice(0, 5).map(item => item.folder) };
}

function start(root, slug, options) {
  const parent = options['follow-up'];
  if (parent === undefined) return create_dossier(root, slug, options);
  if (!directory.test(parent)) invalid('Use uma pasta existente de docs/research.');
  const base = project_path(root, ...parent.split('/'));
  if (!existsSync(base)) throw new EosError('research_missing', 'Confira a pesquisa a aprofundar.');
  return with_lock(project_path(base, '.research.lock'), () => {
    const last = readdirSync(base).reduce((max, name) => Math.max(max, Number(name.match(/^(\d{2,})-/)?.[1] ?? 0)), 3);
    if (!Number.isSafeInteger(last + 1)) invalid('Confira a numeração das continuações.');
    return create_dossier(root, slug, options, parent + '/' + String(last + 1).padStart(2, '0') + '-' + slug);
  });
}

function create_dossier(root, slug, options, continuation) {
  const query = options.query?.trim();
  const preset = options['budget-preset'] ?? 'standard';
  if (!query || !SLUG.test(slug) || !Object.hasOwn(presets, preset) || (options.interactive && options.yolo)) {
    invalid('Confira slug, pergunta, orçamento e modo de interação.');
  }
  const [cost, token_max, wallclock_max_sec] = presets[preset];
  const cost_usd_max = Number(options['cost-max'] ?? cost);
  if (!Number.isFinite(cost_usd_max) || cost_usd_max < 0 || options['cost-max']?.trim() === '') invalid('Confira o limite em dólares.');
  const budget = { preset, cost_usd_max, token_max, wallclock_max_sec };
  const author = authorship(root, options, process.env, true);
  const at = author.generated_at;
  const day = new Intl.DateTimeFormat('sv-SE').format(new Date(at));
  const output_dir = continuation ?? 'docs/research/' + day + '-' + slug;
  const run_id = slug + '-' + at.slice(0, 23).replace(/[-:.]/g, '').replace('T', '-');
  const learning_log = output_dir + '/' + log_name;
  const file = name => project_path(root, ...output_dir.split('/'), name);
  const log_path = project_path(root, ...learning_log.split('/'));
  const product_discovery = Boolean(options.pd || options['product-discovery']);
  const inputs = { query, product_discovery, follow_up: Boolean(continuation), deep_mode: Boolean(options.deep), mode: options.yolo ? 'yolo' : 'interactive', output_dir };
  inputs.no_parallel = Boolean(options['no-parallel']);
  const log = {
    schema_version: '1.0', skill_id: 'eos-research', run_id, inputs, budget,
    timestamp_started: at, timestamp_updated: at, timestamp_completed: null, outcome: 'in_progress',
    phases: Object.fromEntries(phases.map(phase => [phase, { status: 'pending' }])),
    artifacts: { required: [], optional: [] },
  };
  for (const phase of phases.slice(0, 2)) log.phases[phase] = { status: 'completed', started_at: at, completed_at: at };
  Object.assign(log.phases.p0_auto_clarify, { status: 'in_progress', started_at: at });
  log.phases.p3_execute_research.waves = [];
  log.phases.p35_evaluate_coverage.checkpoint = 'COVERAGE_GATE';
  log.phases.p45_verify_citations.checkpoint = 'CITATION_GATE';
  const folder = project_path(root, ...output_dir.split('/'));
  if (existsSync(folder) || existsSync(log_path)) throw new EosError('research_exists', 'Pesquise o histórico antes de repetir esta pesquisa.');
  mkdirSync(project_path(root, 'docs', 'research'), { recursive: true });
  mkdirSync(folder);
  writeFileSync(file('00-query-original.md'), '# Pergunta original\n\n' + query + '\n\n' + JSON.stringify(inputs, null, 2) + '\n', { flag: 'wx' });
  const questions = (product_discovery ? product : tech).map((dimension, i) => ({ id: 'q' + (i + 1), dimension, question: '' }));
  writeJson(file('brief.json'), { topic: '', context: '', scope: [], requirements: [], sources: [], outcomes: [], questions });
  const state = { pipeline_id: run_id, status: 'in_progress', next: 'plan', output_dir, learning_log, budget, inputs, stop_reason: null };
  log.events = [{ timestamp: at, phase: 'p00_init', event: 'completed' }];
  state.files = { '00-query-original.md': sha256(readFileSync(file('00-query-original.md'))) };
  return save({ state, log, file, author, step:'start' });
}

function phase(log, name, status, facts = {}) {
  const timestamp = now();
  const item = log.phases[name];
  item.started_at ??= timestamp;
  if (status !== 'in_progress') item.completed_at = timestamp;
  Object.assign(item, { status }, facts);
  log.events.push({ timestamp, phase: name, event: status });
}

function save({ state, log, file, follow_up, step, author, evidence }, artifacts = {}, drafts = {}) {
  const inputs = Object.entries(state.files).map(([source, hash]) => ({ source, sha256: hash }));
  const outputs = {};
  if (step === 'start') {
    for (const name of ['00-query-original.md','brief.json']) outputs[name] = sha256(readFileSync(file(name)));
    inputs.splice(0, inputs.length, { source:'query', sha256:sha256(state.inputs.query) });
  }
  if (step === 'finish' && !state.files['synthesis.json']) inputs.push({ source:'synthesis.json', sha256:sha256(readFileSync(file('synthesis.json'))) });
  for (const [name, body] of Object.entries(drafts)) outputs[name] = sha256(body);
  for (const [name, body] of Object.entries(artifacts)) {
    if (name.endsWith('.md')) artifacts[name] = stamp_markdown(body, author, state.pipeline_id);
  }
  const log_path = file(log_name);
  const learning_log = state.output_dir + '/' + log_name;
  if (state.learning_log !== learning_log && existsSync(log_path)) {
    throw new EosError('research_exists', 'Já existe um histórico na pasta da pesquisa.');
  }
  state.learning_log = learning_log;
  artifacts['execution-log.jsonl'] = log.events.map(event => JSON.stringify(event)).join('\n') + '\n';
  for (const name of [...Object.keys(artifacts), ...Object.keys(drafts)]) {
    if (!Object.hasOwn(state.files, name) && existsSync(file(name))) {
      throw new EosError('research_exists', 'Arquivo já existente preservado em ' + name);
    }
  }
  if (follow_up && state.status === 'completed') {
    if (existsSync(follow_up)) throw new EosError('research_exists', 'A continuação já existe.');
    writeFileSync(follow_up, artifacts['02-research-report.md'], { flag: 'wx' });
    state.follow_up_file = state.output_dir + '.md';
  }
  for (const [name, draft] of Object.entries(drafts)) writeFileSync(file(name), draft, { flag: 'wx' });
  for (const [name, value] of Object.entries(artifacts)) {
    const body = typeof value === 'string' ? value : JSON.stringify(value, null, 2) + '\n';
    write_atomic(file(name), body);
    outputs[name] = state.files[name] = sha256(body);
  }
  (state.provenance ??= []).push({ step, author, inputs, outputs, ...(evidence ? { evidence } : {}),
    ...(state.usage ? { cumulative_usage: state.usage } : {}) });
  log.signature = author;
  state.phases = log.phases;
  log.timestamp_updated = now();
  log.artifacts.required = Object.keys(state.files);
  log.state_hash = sha256(JSON.stringify(state));
  writeJson(log_path, log, 0o600);
  writeJson(file('pipeline-state.yaml'), state);
  return summary(state);
}

function summary({ files, phases, citation_digest, provenance, ...result }) {
  if (result.next === 'wave') result.progress_file = progress(phases.p3_execute_research.waves.length + 1);
  return result;
}

function check_integrity({ state, log, file, follow_up }, bindings = [], rebuild = false) {
  function changed(name) {
    throw new EosError('research_changed', 'O registro mudou ou está incompleto em ' + name);
  }
  if (log.state_hash !== sha256(JSON.stringify(state)) || JSON.stringify(state.inputs) !== JSON.stringify(log.inputs)
    || JSON.stringify(state.budget) !== JSON.stringify(log.budget) || JSON.stringify(state.phases) !== JSON.stringify(log.phases)
    || JSON.stringify(Object.keys(state.files)) !== JSON.stringify(log.artifacts?.required)) changed('pipeline-state.yaml');
  const missing = [];
  for (const [name, hash] of Object.entries(state.files)) {
    if (!existsSync(file(name))) {
      if (rebuild && extracts.has(name)) missing.push(name);
      else changed(name);
    } else if (sha256(readFileSync(file(name))) !== hash) changed(name);
  }
  if (state.status !== 'completed') return;
  if (follow_up && (!existsSync(follow_up) || sha256(readFileSync(follow_up)) !== state.files['02-research-report.md'])) {
    changed(state.follow_up_file);
  }
  const phase = log.phases.p3_execute_research;
  const result = evaluate(state, file, phase.waves.length, log.timestamp_started, Date.parse(phase.completed_at));
  const draft = readJson(file('synthesis.json'));
  const { answers, usage } = synthesis(file, log, draft, log.timestamp_completed);
  const { verified_ratio, citation_gate_verdict } = citations(draft, answers);
  const ready = result.coverage_gate_verdict === 'APPROVE' && citation_gate_verdict === 'APPROVE';
  const metrics = readJson(file('metrics.yaml'));
  if (log.outcome !== 'completed' || !state.files['README.md'] || ready !== state.caller_ready || !metrics
    || budget_limit(usage, state.budget) || JSON.stringify(usage) !== JSON.stringify(state.usage) || JSON.stringify(usage) !== JSON.stringify(metrics.usage)
    || metrics.coverage_score !== result.coverage_score || state.coverage_score !== result.coverage_score
    || metrics.verified_ratio !== verified_ratio || state.verified_ratio !== verified_ratio
    || state.coverage_gate_verdict !== result.coverage_gate_verdict || state.citation_gate_verdict !== citation_gate_verdict
    || metrics.coverage_gate_verdict !== result.coverage_gate_verdict || metrics.citation_gate_verdict !== citation_gate_verdict
    || (state.inputs.deep_mode && !draft.perspectives?.length)) changed('metrics.yaml');
  const unbound = new Map(state.mandatory_additions.filter(item => !source_url(item.url ?? item.source))
    .map(item => [item.question_id, item.source]));
  for (const binding of bindings) {
    const split = binding.indexOf('=');
    const id = binding.slice(0, split);
    const url = binding.slice(split + 1);
    const label = unbound.get(id);
    const sources = result.answers.filter(row => row.question_id === id && row.required_source === label && row.source.url === url);
    if (!label || !sources.length) {
      invalid('Use --bind-source ID=URL com a fonte já consultada para a exigência dessa pergunta.');
    }
    if (sources.some(row => row.source.title.trim().normalize() !== label.trim().normalize())) {
      throw new EosError('source_identity_unverified', 'O título registrado diverge da fonte exigida em ' + id + '.',
        'Confira a fonte e abra uma continuação com --follow-up, o nome original e required_url.');
    }
    unbound.delete(id);
  }
  if (unbound.size) {
    state.caller_ready = false;
    state.gap = 'required_url_missing';
    state.unbound_questions = [...unbound.keys()];
    state.next_suggestion = 'review_gaps';
  }
  if (missing.length) {
    const generated_at = readJson(file('research-contract.json')).generated_at;
    const files = report(state, log, draft, answers, readJson(file('brief.json')), generated_at);
    return missing.map(name => {
      const body = JSON.stringify(files[name], null, 2) + '\n';
      if (sha256(body) !== state.files[name]) changed(name);
      return [name, body];
    });
  }
  return [];
}

function plan(ctx) {
  const { state, log, file } = ctx;
  const brief = readJson(file('brief.json'));
  const dimensions = state.inputs.product_discovery ? product : tech;
  const questions = brief?.questions;
  if (!filled(brief?.topic) || !filled(brief.context)
    || !['scope', 'requirements', 'sources', 'outcomes'].every(k => Array.isArray(brief[k]) && brief[k].length && brief[k].every(filled))
    || !Array.isArray(questions) || questions.length < (state.inputs.follow_up ? 1 : 5)
    || questions.length > (state.inputs.product_discovery ? 7 : 18)
    || !questions.every(q => q && typeof q.id === 'string' && SLUG.test(q.id) && dimensions.includes(q.dimension) && filled(q.question)
      && (q.required_source == null || filled(q.required_source)))
    || new Set(questions.map(q => q.id)).size !== questions.length
    || (!state.inputs.follow_up && state.inputs.product_discovery && !dimensions.every(d => questions.some(q => q.dimension === d)))) {
    throw new EosError('invalid_brief', 'Preencha o escopo e as perguntas com IDs distintos em brief.json.');
  }
  const mandatory_additions = questions.filter(q => q.required_source != null || q.required_url != null).map(q => {
    const url = q.required_url ?? q.required_source;
    if (!filled(q.required_source) || !source_url(url) || (URL.canParse(q.required_source) && url !== q.required_source)) {
      throw new EosError('invalid_brief', 'Indique a URL em required_source. Para uma fonte por nome, inclua também required_url.');
    }
    return { question_id: q.id, source: q.required_source, url };
  });
  if (mandatory_additions.length > 3) throw new EosError('invalid_brief', 'Priorize até três fontes obrigatórias.');
  state.mandatory_additions = mandatory_additions;
  const prompt = ['# ' + brief.topic, state.inputs.query, '## Context', brief.context,
    ...['scope', 'requirements', 'sources', 'outcomes'].map(key => '## ' + key.toUpperCase() + '\n' + brief[key].map(x => '- ' + x).join('\n')),
    '## Questions', ...questions.map(q => q.id + ' (' + q.dimension + ') ' + q.question),
    ...mandatory_additions.map(q => 'Required for ' + q.question_id + ' · ' + q.source + (q.url === q.source ? '' : ' · ' + q.url)),
    'Check versions and dates. Give sources and counterevidence for each answer. Mark uncertain and missing results.'].join('\n\n') + '\n';
  phase(log, 'p0_auto_clarify', 'completed');
  phase(log, 'p1_strategic_brief', 'completed', { topic: brief.topic });
  phase(log, 'p15_decompose', 'completed', { count: questions.length, mandatory_additions });
  phase(log, 'p2_generate_prompt', 'completed');
  phase(log, 'p3_execute_research', 'in_progress');
  state.next = 'wave';
  state.files['brief.json'] = sha256(readFileSync(file('brief.json')));
  const files = { '01-deep-research-prompt.md': prompt };
  if (brief.candidates || brief.criteria) {
    const { candidates, criteria } = brief;
    if (!Array.isArray(candidates) || !candidates.every(filled) || candidates.length < 2 || new Set(candidates).size !== candidates.length
      || !Array.isArray(criteria) || !criteria.length || new Set(criteria.map(c => c?.id)).size !== criteria.length
      || !criteria.every(c => filled(c?.id) && SLUG.test(c.id) && filled(c.title) && filled(c.definition)
        && Number.isSafeInteger(c.weight) && c.weight > 0 && c.weight <= 1000)) {
      throw new EosError('invalid_brief', 'Declare candidatos distintos, critérios e pesos inteiros de 1 a 1000.');
    }
    state.comparison_pattern = 'multi_player';
    files['criteria.md'] = ['# Critérios de comparação', candidates.join(' · '),
      'Confirmado 2 | parcial 1 | incerto 0,5 | ausência confirmada 0. A falta de avaliação permanece uma lacuna.',
      ...criteria.map(c => '- ' + [c.id, c.title, c.definition, 'peso ' + c.weight].join(' · ')),
      brief.rejected_dimensions, brief.api_caps].filter(Boolean).join('\n\n') + '\n';
    files['01-deep-research-prompt.md'] += '\n' + files['criteria.md'];
  }
  return save(ctx, files, { [progress(1)]: '' });
}

function halt(state, log, reason) {
  state.status = log.outcome = 'halted';
  state.next = 'halted';
  state.stop_reason = log.halt_reason = reason;
  log.timestamp_completed = now();
  for (const [name, item] of Object.entries(log.phases)) {
    if (item.status === 'in_progress') phase(log, name, 'halted');
  }
  process.exitCode = 1;
}

function wave(ctx) {
  const { state, log, file } = ctx;
  const waves = log.phases.p3_execute_research.waves;
  const number = waves.length + 1;
  const { answers, ...result } = evaluate(state, file, number, log.timestamp_started);
  const { coverage_score, coverage_gate_verdict, gaps, stop_reason } = result;
  const veto = coverage_gate_verdict === 'VETO';
  const halted = veto || budget_limit(result.usage, state.budget);
  const next = halted ? 'halted' : stop_reason ? 'finish' : 'wave';
  const findings = answers.filter(row => row.wave === number);
  const summary = ['## Rodada ' + number + ' · ' + coverage_score + '% · ' + coverage_gate_verdict,
    ...findings.map(row => '- ' + row.finding + ' (' + row.source.url + ')'),
    ...gaps.map(item => '- Lacuna ' + item.id + ' · ' + item.question)].join('\n') + '\n';
  const report = number === 1 ? '' : readFileSync(file('evolving_report.md'), 'utf8') + '\n';
  state.files[progress(number)] = sha256(readFileSync(file(progress(number))));
  Object.assign(state, result, { next, gap_convergence_signal: !gaps.length });
  waves.push({ wave: number, coverage: coverage_score, decision: next, sources_count: new Set(findings.map(row => row.source.url)).size });
  phase(log, 'p35_evaluate_coverage', veto ? 'halted' : 'completed', { verdict: coverage_gate_verdict });
  phase(log, 'p36_compress_wave', 'completed');
  const drafts = {};
  if (next === 'wave') drafts[progress(number + 1)] = '';
  else {
    if (halted) halt(state, log, stop_reason);
    else {
      phase(log, 'p3_execute_research', 'completed');
      phase(log, state.inputs.deep_mode || coverage_gate_verdict === 'REVIEW' ? 'p37_multi_llm' : 'p4_synthesize', 'in_progress');
      drafts['synthesis.json'] = JSON.stringify({ summary: '', claims: [], actions: [], caveats: [], perspectives: [] }, null, 2) + '\n';
    }
  }
  return save(ctx, { ['wave-' + number + '-summary.md']: summary, 'evolving_report.md': report + summary,
    'gaps.yaml': { schema_version: '1.0', gaps_total_count: gaps.length, gaps } }, drafts);
}

function finish(ctx) {
  const { state, log, file } = ctx;
  const phase_record = log.phases.p3_execute_research;
  const wave_result = evaluate(state, file, phase_record.waves.length, log.timestamp_started, Date.parse(phase_record.completed_at));
  if (wave_result.coverage_gate_verdict !== state.coverage_gate_verdict || wave_result.coverage_score !== state.coverage_score
    || state.mandatory_additions.some(item => !source_url(item.url ?? item.source))) {
    throw new EosError('coverage_recheck', 'A cobertura anterior não confirma as fontes obrigatórias. A pesquisa original está preservada.',
      'Abra uma continuação com --follow-up e registre as URLs conferidas.');
  }
  const draft = readJson(file('synthesis.json'));
  const checked_at = now();
  const { answers, perspectives, checkpoint, usage } = synthesis(file, log, draft, checked_at);
  const digest = sha256(JSON.stringify([draft?.claims, draft?.recovered ?? []]));
  // Older vetoes recorded a digest of claims and recoveries, but not of model responses.
  if (!state.files['synthesis-inputs.json'] && (state.citation_attempts || state.gap === 'missing_perspective')) {
    const previous = state.citation_attempts ? usage : wave_result.usage;
    const changed = ['cost_usd_used', 'tokens_used', 'cost_confidence', 'tokens_complete'].some(key => state.usage[key] !== previous[key]);
    if (changed || (state.citation_attempts && (state.citation_digest !== digest || perspectives.length || log.phases.p37_multi_llm.models?.length))) {
      throw new EosError('synthesis_recheck', 'A tentativa anterior não tem um registro que comprove os mesmos insumos e custos.',
        'Restaure a síntese vetada e execute finish antes de corrigi-la. Se faltar a versão original ou uma leitura independente, use --follow-up.');
    }
  }
  state.usage = usage;
  state.caller_ready = false;
  const limit = budget_limit(usage, state.budget);
  if (limit) {
    halt(state, log, limit);
    return save(ctx, checkpoint);
  }
  const requested = state.inputs.deep_mode || state.coverage_gate_verdict === 'REVIEW';
  if (state.inputs.deep_mode && !perspectives.length) {
    state.gap = 'missing_perspective';
    phase(log, 'p37_multi_llm', 'in_progress', { gap: state.gap });
    process.exitCode = 1;
    return save(ctx, checkpoint);
  }
  delete state.gap;
  phase(log, 'p37_multi_llm', perspectives.length ? 'completed' : 'skipped', {
    gap: requested && !perspectives.length ? 'missing_perspective' : null, models: perspectives.map(p => p.model),
  });
  const result = citations(draft, answers);
  if (state.citation_digest !== digest) state.citation_attempts = (state.citation_attempts ?? 0) + 1;
  Object.assign(state, result, { citation_digest: digest });
  phase(log, 'p4_synthesize', 'completed', { spawn_mode: state.inputs.no_parallel || draft.spawn_mode !== 'parallel' ? 'sequential_fallback' : 'parallel' });
  phase(log, 'p45_verify_citations', 'in_progress', { ...result, attempts: state.citation_attempts });
  if (result.citation_gate_verdict === 'VETO') {
    if (state.citation_attempts >= 3) halt(state, log, 'citation_veto');
    process.exitCode = 1;
    return save(ctx, checkpoint);
  }
  phase(log, 'p45_verify_citations', 'completed');
  phase(log, 'p5_document', 'in_progress');
  ctx.evidence = answers.map(({ id, source, wave }) => ({ id, wave: wave ?? null, url_sha256:sha256(source.url),
    locator:source.locator, excerpt_sha256:sha256(source.excerpt) }));
  const files = report(state, log, draft, answers, readJson(file('brief.json')), ctx.author.generated_at);
  const metrics = files['metrics.yaml'];
  state.render_tier = 'gold';
  const { coverage_gate_verdict, citation_gate_verdict, quick_wins_count, sources, waves } = metrics;
  state.files['synthesis.json'] = sha256(readFileSync(file('synthesis.json')));
  state.caller_ready = coverage_gate_verdict === 'APPROVE' && citation_gate_verdict === 'APPROVE';
  if (state.inputs.mode !== 'yolo') {
    state.next_suggestion = !state.caller_ready ? 'review_gaps' : state.inputs.product_discovery ? 'validate-product-idea' : 'eos-spec';
  }
  state.next = 'done';
  state.status = log.outcome = 'completed';
  log.timestamp_completed = checked_at;
  log.elapsed_minutes = metrics.elapsed_minutes;
  log.summary = { coverage_gate_verdict, citation_gate_verdict, quick_wins_count, sources_consulted: sources.total,
    waves_executed: waves, multi_llm_triggered: Boolean(perspectives.length), output_dir: state.output_dir,
    artifacts_written: [...Object.keys(state.files), ...Object.keys(files)] };
  phase(log, 'p5_document', 'completed');
  phase(log, 'p5b_finalize', 'completed');
  return save(ctx, files);
}

export function research([action, ...args]) {
  if (!action || ['help', '-h', '--help'].includes(action)) return HELP;
  if (action === 'architecture') return import('./architecture.mjs').then(module => module.architecture(args));
  if (action === 'views') return import('./views.mjs').then(module => module.views(args));
  if (action === 'scholarly') return import('./scholarly.mjs').then(module => module.search(args));
  let options;
  try {
    options = parseArgs({ args, allowPositionals: true, options: action === 'start' ? {
      model: text, harness: text, query: text, 'product-discovery': flag, pd: flag, deep: flag, interactive: flag, yolo: flag, 'budget-preset': text, 'cost-max': text, 'follow-up': text, 'no-parallel': flag,
    } : ['plan','wave','finish'].includes(action) ? { model:text, harness:text } : action === 'halt' ? { reason: text, model:text, harness:text } : action === 'validate' ? { 'bind-source': { ...text, multiple: true }, exported: flag } : {} });
  } catch (error) { invalid(error.message); }
  if (options.positionals.length !== 1) invalid('Informe um slug ou uma pasta.');
  const [target] = options.positionals;
  const root = options.values.exported ? process.cwd() : repoRoot();
  if (action === 'prior') return prior(root, target);
  if (action === 'start') return start(root, target, options.values);
  if (!['status', 'plan', 'wave', 'halt', 'finish', 'validate', 'rebuild'].includes(action) || !(directory.test(target) || directory.test(target.replace(/\/\d{2,}-[a-z0-9-]+$/, '')))) invalid('Confira a ação e a pasta de pesquisa.');
  const file = name => project_path(root, ...target.split('/'), ...name.split('/'));
  if (!existsSync(file('pipeline-state.yaml'))) throw new EosError('research_missing', 'Não há uma pesquisa nativa nesta pasta.');
  return with_lock(file('.research.lock'), () => {
    const state = readJson(file('pipeline-state.yaml'));
    const archived = typeof state?.learning_log === 'string' && /^\.[a-z0-9-]+\/learning\/logs\/tech-research\/[^/]+\.yaml$/.test(state.learning_log)
      && state.learning_log.endsWith('/' + state.pipeline_id + '.yaml');
    if (!state || state.output_dir !== target || !/^[a-z0-9-]+-\d{8}-\d{9}$/.test(state.pipeline_id)
      || (!archived && state.learning_log !== target + '/' + log_name)) invalid('Estado de pesquisa inválido.');
    const log_path = project_path(root, ...state.learning_log.split('/'));
    const log = readJson(log_path);
    if (log?.inputs?.output_dir !== target || log.run_id !== state.pipeline_id) invalid('Confira o histórico da pesquisa.');
    const follow_up = !directory.test(target) && project_path(root, ...(target + '.md').split('/'));
    const ctx = { state, log, file, follow_up };
    let pending;
    try { pending = check_integrity(ctx, options.values['bind-source'], action === 'rebuild'); } catch (error) {
      if (action !== 'status' || error.code !== 'research_changed') throw error;
      process.exitCode = 1;
      return { status: 'changed', caller_ready: false, error: { code: error.code, message: error.message } };
    }
    if (action === 'status') return summary(state);
    if (action === 'validate' || action === 'rebuild') {
      if (state.status !== 'completed') {
        throw new EosError('research_incomplete', 'O dossiê ainda não está concluído.');
      }
      if (action === 'rebuild') {
        for (const [name, body] of pending) writeFileSync(file(name), body, { flag: 'wx' });
        return { output_dir: target, restored: pending.map(([name]) => name), caller_ready: state.caller_ready };
      }
      return { valid: true, caller_ready: state.caller_ready, gap: state.gap, unbound_questions: state.unbound_questions,
        bound_sources: options.values['bind-source'], output_dir: target, learning_log: state.learning_log };
    }
    if (state.status !== 'in_progress' || (action !== 'halt' && state.next !== action)) throw new EosError('wrong_phase', 'Etapa esperada da pesquisa: ' + state.next);
    ctx.author = authorship(root, options.values, process.env, action === 'halt');
    ctx.step = action;
    if (action === 'halt') {
      if (!filled(options.values.reason)) invalid('Indique --reason.');
      halt(state, log, options.values.reason);
      return save(ctx);
    }
    if (action === 'wave') return wave(ctx);
    if (action === 'finish') return finish(ctx);
    return plan(ctx);
  });
}
