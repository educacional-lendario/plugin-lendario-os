#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { LosError, STATE_DIR, fingerprint, repoRoot } from '../lib/git.mjs';
import { council_enabled, listWork, readProjectConfig, readWork } from '../lib/store.mjs';
import * as work from '../lib/work.mjs';
import { trace_status } from '../lib/trace.mjs';
import { outcome_status, record_outcome } from '../lib/outcome.mjs';
import { flow_status } from '../lib/flow.mjs';
import * as brain from '../lib/brain.mjs';
import * as heuristics from '../lib/heuristics.mjs';
import { aiox_check } from '../lib/conflicts.mjs';

const HELP = `LendárioOS · Entregas de software no repositório Git\n\nUso  los <comando> [opções]    Saída em JSON, exceto help e brief.

  init [--check CMD ...] [--brain-project ID]     configurar o projeto
  setup cleanup [--dry-run | --confirm CODE | --decline CODE] [--judge JSON ...] [--except ID ...] [--include ID ...]
  setup restore BACKUP                            restaurar backup datado da limpa do computador
  setup globals [--confirm CODE | --restore BACKUP | --remove]   alinhar instruções globais das três IAs e gerar HTML comparativo
  start SLUG --title T [--route quick|full] [--base REF] [--no-council]
  status [SLUG]                                   ver o próximo passo da entrega
  approve SLUG --by NAME --statement WORDS        registrar a aprovação da especificação
  ticket add SLUG --title T [--blocked-by ID ...] [--priority N]
  ticket start SLUG ID --by OWNER
  ticket block SLUG ID --by OWNER --reason WHY
  ticket resume SLUG ID
  ticket prioritize SLUG ID --priority N
  flow SLUG [--limit N|none]                     consultar a fila ou definir o limite simultâneo
  flow lease (acquire|status|renew|release) [SLUG] gerenciar lease cooperativo por checkout
  flow liveness reset SLUG --stage STAGE --reason WHY resetar orçamento de liveness com auditoria
  ticket done SLUG ID
  verify SLUG [--ticket ID [--case R1]] [-- COMMAND ...]
  verify SLUG --ticket ID --case R1 --observed RESULT --by NAME --code HASH
  verify SLUG [--ticket ID] --red MESSAGE --change SOURCE [--change SOURCE ...] -- node --test --test-reporter=tap FILE
  review SLUG --verdict pass --by NAME --report FILE --code HASH --review-key KEY
  review SLUG --verdict changes --by NAME --report FILE [--code HASH] [--review-key KEY]
  review gate-diff SLUG [--base REF]             rodar checagem determinística pré-revisão
  finish SLUG                                     repetir os testes e encerrar a entrega
  commit inspect [PATH ...]                       conferir branch, arquivos e riscos antes do commit
  ship commit-inspect [PATH ...]                  atalho equivalente em ship para inspecionar o commit
  ship inspect [--compose_file FILE ...]           distinguir CI da raiz, componentes, infraestrutura e release
  ship version                                    ver a versão, a tag, as notas pendentes e as branches com outro número
  ship version (--next patch|minor|major | --restart X.Y.Z) [--by NAME --statement WORDS] [--confirm]
    A prévia não grava. minor, major e restart requerem --by e --statement. A gravação ocorre em release/X.Y.Z.
  ship version --check (--base REF [--branch NAME] | --tag vX.Y.Z)   recusar número fora da regra
  ship identity --revision REF ARTIFACT [--provenance FILE --trust ABSOLUTE_FILE]
  ship authorize OP SCOPE --by NAME --statement WORDS --recovery PLAN [--work SLUG] [--expires_at UTC]
    SCOPE = --action push|pr|merge|ci|release|infra|deploy|rollback --target TARGET --revision REF
    merge requer --base REF. Infra requer --plan FILE --workspace ID --state_version ID.
    release, deploy e rollback requerem ARTIFACT = (--artifact FILE | --artifact_digest sha256:HEX)
      [--index_digest sha256:HEX --platform OS/ARCH]. A origem usa --provenance FILE --trust ABSOLUTE_FILE no aceite.
    Para monitorar deploy ou rollback, aprove --policy FILE. Para reverter, use --for OP --data_version ID.
    Em rollback, [--data compatible|not_applicable --data-proof REF] confere a avaliação já registrada.
  ship check OP SCOPE [--exposure_pct N]           repetir o escopo aprovado antes do efeito
  ship record OP SCOPE [--exposure_pct N] --provider ID --source RUN --attempt ID --pipeline pending|passed|failed|not_applicable [--receipt REF]
  ship reconcile [OP] --provider ID --source RUN --attempt ID
  ship close_legacy OP --by NAME --evidence FILE  encerrar pendência antiga com comprovante, sem repetir ou aprovar
  ship observe OP --target TARGET [--revision REF] [ARTIFACT] --result passed|failed|unknown --source PROBE [--window FILE | --superseded_by OP]
  ship recovery OP --target TARGET --revision REF ARTIFACT --data-proof FILE
  ship incident OP --incident ID --event open|update|handoff|accept|mitigate|resolve --by NAME --source REF
    open requer --impact TEXT --scope TEXT --impact_at UTC --detected_at UTC --next_update UTC.
    update requer --next_update UTC. handoff requer --to NAME. A pessoa indicada registra accept.
    resolve requer --prevention TEXT --prevention_owner NAME --verification TEXT [--restored_by OP].
  ship status OP                                  ler a tentativa, as observações e o parecer de promoção
  ship metrics --events FILE --service ID --from UTC --to UTC
  outcome SLUG --source REF (--value READING --decision keep|revise|stop | --unknown WHY)
  prevent SLUG [--ticket ID] --control NAME --episode REF --episode REF --positive TEST --retire-when CONDITION
  abandon SLUG --reason WHY                       registrar a interrupção
  brain status
  brain connect [--name N] (--url URL | --core DIR (--folder DIR | --db FILE)) [--replace]
  brain disconnect
  brain brief                                     consultar decisões e lacunas do projeto
  brain context "SITUATION"                      consultar o que se aplica à tarefa
  brain propose SLUG [--dry-run | --confirm HASH]  conferir a prévia ou enviar propostas
  brain import-plan BUSINESS_DIR --core DIR --folder DIR [--area A]
  provenance ARQUIVO [--model ID --source ENTRADA ...] [--created-at ISO]   consultar ou documentar uma edição
  provenance --heuristic KEY                      autoria, versões e fontes de uma regra
  heuristics status                               ver perfil, zonas Pareto, promoções e calibração GAH
  heuristics scan [SLUG] [--since HOURS]          checar se entrega ou sessão tem densidade para extrair
  heuristics scan --history                       reunir correções e preferências do histórico do Claude Code e do Codex
  heuristics overlap "CANDIDATE" [--limit N]      checar sobreposição com heurísticas ativas ou pendentes
  heuristics index [--moment M]                   listar as decisões em vigor, com chave e título
  heuristics show KEY [KEY] [KEY]                 abrir até três: escolha, motivo, exceção e recusado
  heuristics titles FILE [--dry-run | --confirm HASH --by NAME --statement WORDS]   dar títulos claros ao índice
  heuristics context "SITUATION" [--moment M]     consultar até 5 heurísticas aplicáveis à decisão
  heuristics propose [SLUG] [--from FILE] --model ID [--harness HOST] [--allow-flagged] [--dry-run | --confirm HASH]
  heuristics approve KEY --by NAME --statement WORDS
  heuristics reject KEY --by NAME --reason WORDS [--reclassify TARGET]
  heuristics feedback KEY --outcome helpful|harmful|false_veto [--note TEXT]
  heuristics import PATH [--sync] [--dry-run | --confirm HASH] [--by NAME --statement WORDS]
  data help                                      ver os comandos para PostgreSQL e Supabase
  audit --doc-rot [--semantic] [--fix [--archive TEMA]]   conferir estrutura e confrontar afirmações com o código
  audit --doc-rot --semantic --record - --model ID --harness HOST   registrar parecer com evidências via stdin
  research help                                  conduzir e validar uma pesquisa técnica
  council status|enable|disable                  consultar ou ativar o conselho neste perfil
  council analyze --input FILE [--confirm HASH]  consultar três modelos sobre o mesmo material
  council review --author codex|claude|gemini [--stage plan|spec|code|checkpoint] (--work SLUG | --input FILE [--previous JSON]) [--confirm HASH]
  council resolve --work SLUG --receipt HASH --refute FAMILY=EVIDENCE [...] [--confirm HASH]
  council waive --work SLUG --by NAME --statement WORDS [--confirm HASH]
  council delegate --to WORKER --work SLUG --brief FILE preparar handoff/delegação explícita
  council ingest SLUG --run ID --file FILE       importar retorno externo vinculado ao snapshot
  council recover [--force]                      recuperar journal de patch interrompido
  doctor                                         conferir configuração e conexão
  brief                                           resumir a sessão para o assistente`;

const text = { type: 'string' };
const many = { type: 'string', multiple: true };

function parse(args, options = {}) {
  try {
    return parseArgs({ args, options, allowPositionals: true });
  } catch (error) {
    throw new LosError('invalid_arguments', error.message, 'los help');
  }
}

function summary(root, slug, { state = readWork(root, slug), plan, read_code } = {}) {
  return { slug, title: state.title, route: state.route, status: state.status, next: work.assess(root, state, plan, read_code) };
}

function brief(cwd, extraWarning = null) {
  let root;
  try { root = repoRoot(cwd); } catch { return extraWarning || ''; }
  if (!existsSync(path.join(root, STATE_DIR))) return extraWarning || '';
  const records = listWork(root);
  if (!records.length && !existsSync(path.join(root, STATE_DIR, 'config.json'))) return extraWarning || '';
  const open = records.map(slug => {
    try {
      const state = readWork(root, slug);
      if (state.status !== 'open') return null;
      // Git clean filters can run project programs. Only inspect the work record during automatic startup.
      const step = work.planning_step(state, work.plan_snapshot(root, state));
      return step ? `- ${slug}: next step ${step.step}` : `- ${slug}: code status unchecked`;
    } catch (error) {
      return `- ${slug}: unreadable (${error.code || error.name})`;
    }
  }).filter(Boolean);
  const link = brain.connection(root);
  const config = readProjectConfig(root);
  const personal = heuristics.heuristicsBrief();
  const skill = path.join(fileURLToPath(new URL('../skills/', import.meta.url)), '<name>', 'SKILL.md');
  return [
    `LendárioOS is set up here. Memory: ${link ? 'Company Brain configured' : config.brain_project_id ? 'this project uses Company Brain, but this computer is not connected' : 'standalone, no Company Brain'}.`,
    'Load FIRST, before asking or searching. Claude: Skill lendario-os:<name>. Codex and Antigravity: read ' + JSON.stringify(skill) + '.',
    'los-heuristics = personal heuristics, outcomes, recurrence, retrospectives',
    'los-research = app validation (JTBD), dossiers, APIs, libraries, reverse engineering, code architecture (page for the subject, HTML DAG for how parts connect, no HTML for a code change)',
    'los-design = UX/UI flows, interaction alternatives, prototypes, accessibility and recovery states',
    'los-visualize = explain existing results with interactive reports, simulations and offline HTML comparisons',
    'los = new changes, even one-line access or billing rules, resume if next step unknown',
    'los-build = run checks and record proof at verify, TDD, tests, approved tickets, review fixes',
    'los-setup = configure checks or Company Brain',
    'los-review = check a delivery diff against the spec',
    'los-ship = "commit" / "commit e push" by subject, draft PR or commit text, finish, DevOps, CI/CD, release, infra, deploy, monitoring, rollback',
    'los-debug = diagnose bugs or slowdowns',
    'los-spec = grill me, me questione, brainstorm (interview in rounds), clarify requirements, approve spec',
    'los-plan = split approved spec, priorities, blockers, WIP',
    'los-data = PostgreSQL, Supabase, migrations, RLS, slow SQL, backups, audits',
    ...(council_enabled() ? ['Council enabled. For advanced analysis or document validation use los-research (council.md). Review implementation plans with los-plan. Share code, specs or checkpoints only within separate authorization. Respect single-model and local-only requests.'] : []),
    'Skip unrelated tasks. Honor explicit tool choices.',
    ...(personal ? [personal] : []),
    ...(open.length ? ['Open work:', ...open.slice(0, 5), ...(open.length > 5 ? [`- and ${open.length - 5} more`] : [])] : ['No open work.']),
    ...(extraWarning ? [extraWarning] : []),
  ].join('\n');
}

function antigravity_brief(on_session_start) {
  try {
    const event = JSON.parse(readFileSync(0, 'utf8'));
    const folders = event.workspacePaths;
    if (event.hookEventName !== 'SessionStart' || !Array.isArray(folders) || folders.length !== 1 || !path.isAbsolute(folders[0])) return {};
    let syncRes = null;
    try { syncRes = on_session_start?.(); } catch {}
    const message = brief(folders[0], syncRes?.warning || null);
    return message ? { injectSteps: [{ systemMessage: { systemMessage: message } }] } : {};
  } catch {
    return {};
  }
}

async function doctor(root) {
  const [major, minor] = process.versions.node.split('.').map(Number);
  const checks = [{ name: 'node', ok: major > 20 || (major === 20 && minor >= 12), detail: process.versions.node }];
  const config = readProjectConfig(root);
  checks.push({ name: 'project_checks', ok: config.checks.length > 0, detail: config.checks.length ? config.checks : 'los init --check "<comando de teste>"' });
  for (const slug of listWork(root)) {
    try { summary(root, slug); } catch (error) { checks.push({ name: `work:${slug}`, ok: false, detail: error.message }); }
  }
  try {
    checks.push({ name: 'company_brain', ok: true, detail: await brain.brainStatus(root) });
  } catch (error) {
    checks.push({ name: 'company_brain', ok: false, detail: error.message });
  }
  try {
    checks.push({ name: 'user_heuristics', ok: true, detail: heuristics.heuristicsStatus() });
  } catch (error) {
    checks.push({ name: 'user_heuristics', ok: false, detail: error.message });
  }
  checks.push(aiox_check(root));
  let setupIndex = null;
  try { setupIndex = await import('../lib/setup/index.mjs'); } catch {}
  if (setupIndex) {
    try {
      checks.push(setupIndex.cleanup_doctor_check(root));
    } catch (error) {
      checks.push({ name: 'setup_cleanup', ok: false, detail: error.message });
    }
    try {
      checks.push(setupIndex.globals_doctor_check());
    } catch (error) {
      checks.push({ name: 'global_instructions', ok: false, detail: error.message });
    }
  }
  return { ok: checks.every(check => check.ok), checks };
}

async function main(argv) {
  const [command, ...rest] = argv;
  if (!command || ['help', '--help', '-h'].includes(command)) return HELP;
  if (command === 'architecture-hook') {
    try {
      const { architecture_hook } = await import('../lib/research/architecture-session.mjs');
      return architecture_hook(JSON.parse(readFileSync(0,'utf8')));
    } catch { return {}; }
  }
  if (command === 'brief') {
    let sync;
    try { ({ sync_globals_on_session_start: sync } = await import('../lib/setup/globals.mjs')); } catch {}
    if (rest.includes('--antigravity')) return antigravity_brief(sync);
    let syncRes = null;
    try { syncRes = sync?.(); } catch {}
    return brief(undefined, syncRes?.warning || null);
  }
  if (command === 'data') return (await import('../lib/data/index.mjs')).data(rest);
  if (command === 'commit') {
    const { positionals } = parse(rest, {});
    if (positionals[0] !== 'inspect') throw new LosError('unknown_command', 'Use los commit inspect.', 'los help');
    return (await import('../lib/commit.mjs')).inspect_commit(repoRoot(), positionals.slice(1));
  }
  if (command === 'research') return (await import('../lib/research/index.mjs')).research(rest);
  if (command === 'council') {
    if (['delegate', 'ingest', 'recover'].includes(rest[0])) {
      const root = repoRoot();
      const del = await import('../lib/delegate.mjs');
      const { values, positionals } = parse(rest, { to: text, work: text, brief: text, run: text, file: text, token: text, force: { type: 'boolean' } });
      const token = values.token || process.env.LOS_LEASE_TOKEN;
      if (positionals[0] === 'ingest') {
        return del.ingest_delegate_response(root, { slug: positionals[1] || values.work, runId: values.run, file: values.file, token });
      }
      if (positionals[0] === 'recover') {
        return del.recover_patch_journal(root, { forceManual: values.force });
      }
      if (!values.brief || !existsSync(values.brief)) throw new LosError('invalid_arguments', 'Informe --to WORKER --work SLUG --brief FILE.');
      return del.prepare_delegate_handoff(root, { slug: values.work, worker: values.to, briefText: readFileSync(values.brief, 'utf8'), token });
    }
    return (await import('../lib/council.mjs')).council(rest, parse);
  }
  if (command === 'setup') {
    let optionalRoot = null;
    try { optionalRoot = repoRoot(); } catch {}
    return (await import('../lib/setup/index.mjs')).setup(optionalRoot, rest, parse);
  }
  if (command === 'provenance') {
    const { values, positionals } = parse(rest, { heuristic: text, model: text, harness: text, source: many, 'created-at': text });
    if (values.heuristic && Object.keys(values).length === 1 && !positionals.length) return heuristics.heuristic_provenance(values.heuristic);
    if (!values.heuristic && positionals.length === 1) {
      const { documentation_root } = await import('../lib/research/views.mjs');
      return (await import('../lib/provenance.mjs')).file_provenance(documentation_root(),positionals[0],values);
    }
    throw new LosError('invalid_arguments', 'Use los provenance ARQUIVO ou --heuristic KEY.');
  }
  if (command === 'heuristics') {
    const { values, positionals } = parse(rest, {
      model: text, harness: text, moment: text, limit: text, from: text, confirm: text, by: text, statement: text,
      reason: text, reclassify: text, since: text, session: text, outcome: text, note: text,
      'dry-run': { type: 'boolean' }, 'allow-flagged': { type: 'boolean' }, sync: { type: 'boolean' }, history: { type: 'boolean' },
    });
    const [action, value] = positionals;
    let optionalRoot = null;
    try { optionalRoot = repoRoot(); } catch {}
    if (action === 'status') return heuristics.heuristicsStatus();
    if (action === 'scan' && values.history) {
      if (value || values.since) throw new LosError('conflicting_arguments', 'Use --history sem SLUG e sem --since.');
      return (await import('../lib/history.mjs')).mineHistory({ out: heuristics.history_notes() });
    }
    if (action === 'scan') return heuristics.heuristicsScan(repoRoot(), value, { sinceHours: values.since ? Number(values.since) : 6 });
    if (action === 'overlap') return heuristics.heuristicsOverlap(value, { limit: values.limit });
    if (action === 'index') return heuristics.heuristicsIndex({ moment: values.moment });
    if (action === 'show') return heuristics.showHeuristics(optionalRoot, positionals.slice(1));
    if (action === 'titles') return heuristics.setIndexTitles(value, { dryRun: values['dry-run'], confirm: values.confirm, by: values.by, statement: values.statement });
    if (action === 'context') return heuristics.heuristicsContext(optionalRoot, value, { moment: values.moment, limit: values.limit });
    if (action === 'propose') {
      const rootForPropose = values.from ? (optionalRoot || process.cwd()) : repoRoot();
      return heuristics.proposeHeuristics(rootForPropose, value, {
        model: values.model, harness: values.harness, fromFile: values.from,
        dryRun: values['dry-run'],
        allowFlagged: values['allow-flagged'],
        session: values.session,
        confirm: values.confirm,
      });
    }
    if (action === 'approve') return heuristics.approveHeuristic(value, { by: values.by, statement: values.statement });
    if (action === 'reject') return heuristics.rejectHeuristic(value, { by: values.by, reason: values.reason, reclassify: values.reclassify });
    if (action === 'feedback') return heuristics.recordHeuristicFeedback(value, { outcome: values.outcome, note: values.note });
    if (action === 'import') return heuristics.importHeuristics(value, { model: values.model, harness: values.harness, root: optionalRoot || process.cwd(), dryRun: values['dry-run'], sync: values.sync, confirm: values.confirm, by: values.by, statement: values.statement });
    throw new LosError('invalid_arguments', 'Use heuristics index, show, titles, status, scan, overlap, context, propose, approve, reject, feedback ou import.');
  }
  const root = repoRoot();
  if (command === 'audit') return (await import('../lib/research/doc-rot.mjs')).audit(root,rest,parse);
  if (command === 'ship') return (await import('../lib/ship.mjs')).ship(root, rest, parse);
  switch (command) {
    case 'init': {
      const { values } = parse(rest, { check: many, 'brain-project': text });
      return work.initProject(root, { checks: values.check, brainProject: values['brain-project'] });
    }
    case 'start': {
      const { values, positionals } = parse(rest, { title: text, route: text, base: text, 'no-council': { type: 'boolean' } });
      work.startWork(root, positionals[0], values);
      return { ...summary(root, positionals[0]), spec: path.join(STATE_DIR, 'work', positionals[0], 'spec.md') };
    }
    case 'status': {
      const { positionals } = parse(rest);
      let code;
      const read_code = () => code ??= fingerprint(root);
      if (!positionals[0]) {
        return { work: listWork(root).map(slug => {
          try { return summary(root, slug, { read_code }); } catch (error) { return { slug, error: { code: error.code || error.name, message: error.message } }; }
        }) };
      }
      const state = readWork(root, positionals[0]);
      const plan = work.plan_snapshot(root, state);
      const dir = path.join(STATE_DIR, 'work', state.slug);
      const tickets = plan.tickets.map(({ key, unblocked, ...item }) => ({
        ...item, file: path.join(dir, 'tickets', item.id + '.md'),
      }));
      const review = state.reviews.at(-1);
      const overview = summary(root, state.slug, { state, plan, read_code });
      return {
        ...overview,
        plan_review: plan.plan_review,
        review_key: state.status === 'open' ? work.review_key(state, plan, read_code(), readProjectConfig(root).checks) : undefined,
        base_commit: state.base_commit, code: read_code(), spec: path.join(dir, 'spec.md'), approval: state.approval, tickets,
        trace: trace_status(state, plan, state.final_fingerprint ?? read_code(), ['finish', 'done'].includes(overview.next.step) ? review : null),
        operations: (await import('../lib/ship.mjs')).linked_operations(root, state.slug),
        outcome: outcome_status(root, state, plan.outcome),
        preventions: work.preventions(state, plan, state.final_fingerprint ?? read_code()),
        flow: flow_status(state, plan),
        last_verification: state.verifications.at(-1) ?? null, review_rounds: state.reviews.length,
        last_review: review ? { ...review, report: path.join(dir, 'reviews', state.reviews.length + '.md') } : null,
        updated_at: state.updated_at, finished_at: state.finished_at, final_fingerprint: state.final_fingerprint,
        abandon_reason: state.abandon_reason, memory: state.memory,
      };
    }
    case 'approve': {
      const { values, positionals } = parse(rest, { by: text, statement: text });
      work.approveSpec(root, positionals[0], values);
      return summary(root, positionals[0]);
    }
    case 'flow': {
      if (rest[0] === 'lease') {
        const lease = await import('../lib/lease.mjs');
        const { values, positionals } = parse(rest.slice(1), { ttl: text, host: text, token: text });
        const [action, slug] = positionals;
        const token = values.token || process.env.LOS_LEASE_TOKEN;
        if (action === 'acquire') return lease.acquire_lease(root, { slug: slug || null, host: values.host, ttlMs: values.ttl ? Number(values.ttl) : undefined });
        if (action === 'status') return { lease: lease.read_lease(root), expired: lease.lease_is_expired(lease.read_lease(root)) };
        if (action === 'renew') return lease.renew_lease(root, { token, slug });
        if (action === 'release') return lease.release_lease(root, { token });
        throw new LosError('invalid_arguments', 'Use flow lease acquire, status, renew ou release.');
      }
      if (rest[0] === 'liveness') {
        const lease = await import('../lib/lease.mjs');
        const { values, positionals } = parse(rest.slice(1), { stage: text, reason: text });
        const [action, slug] = positionals;
        if (action === 'reset') return lease.reset_liveness(root, slug, { stage: values.stage, reason: values.reason });
        throw new LosError('invalid_arguments', 'Use flow liveness reset SLUG --stage STAGE --reason WHY.');
      }
      const { values, positionals: [slug] } = parse(rest, { limit: text });
      if (values.limit !== undefined) return work.update_flow(root, slug, 'limit', null, values);
      const state = readWork(root, slug);
      return flow_status(state, work.plan_snapshot(root, state));
    }
    case 'ticket': {
      const { values, positionals } = parse(rest, { title: text, 'blocked-by': many, by: text, reason: text, priority: text });
      const [action, slug, id] = positionals;
      if (action === 'add') return work.addTicket(root, slug, { title: values.title, blockedBy: values['blocked-by'], priority: values.priority });
      if (['prioritize', 'start', 'block', 'resume'].includes(action)) return work.update_flow(root, slug, action, id, values);
      if (action === 'done') return { ticket: work.finishTicket(root, slug, id), next: summary(root, slug).next };
      throw new LosError('invalid_arguments', 'Use ticket add, prioritize, start, block, resume ou done.');
    }
    case 'verify': {
      const cut = rest.indexOf('--');
      const { values, positionals } = parse(cut < 0 ? rest : rest.slice(0, cut), {
        ticket: text, red: text, change: many, case: text, observed: text, by: text, code: text,
      });
      const result = work.verifyWork(root, positionals[0], { ...values, command: cut < 0 ? [] : rest.slice(cut + 1) });
      if (!result.passed) process.exitCode = 1;
      return result;
    }
    case 'review': {
      if (rest[0] === 'gate-diff') {
        const gd = await import('../lib/gate-diff.mjs');
        const { values, positionals } = parse(rest.slice(1), { base: text, justify: many });
        const slug = positionals[0];
        const state = slug ? readWork(root, slug) : null;
        const baseCommit = values.base || state?.base_commit || null;
        const snap = gd.capture_coherent_code_snapshot(root, { slug, baseCommit });
        return gd.run_gate_diff(root, {
          slug, baseCommit, route: state?.route || 'full',
          approvedSpecSha: state?.approval?.spec_sha256 || null,
          diffText: snap.diff_text, justifiedTestRemovals: values.justify || [],
        });
      }
      const { values, positionals } = parse(rest, { verdict: text, by: text, report: text, code: text, 'review-key': text });
      return { review: work.recordReview(root, positionals[0], values), next: summary(root, positionals[0]).next };
    }
    case 'prevent': {
      const { values, positionals } = parse(rest, { ticket: text, control: text, episode: many, positive: text, 'retire-when': text });
      return work.prevent(root, positionals[0], values);
    }
    case 'outcome': {
      const { values, positionals } = parse(rest, { source: text, value: text, decision: text, unknown: text });
      return record_outcome(root, positionals[0], values);
    }
    case 'finish': {
      const { positionals } = parse(rest);
      work.finishWork(root, positionals[0]);
      return summary(root, positionals[0]);
    }
    case 'abandon': {
      const { values, positionals } = parse(rest, { reason: text });
      work.abandonWork(root, positionals[0], values);
      return summary(root, positionals[0]);
    }
    case 'brain': {
      const { values, positionals } = parse(rest, { name: text, url: text, core: text, folder: text, db: text, area: text, confirm: text, 'dry-run': { type: 'boolean' }, replace: { type: 'boolean' } });
      const [action, value] = positionals;
      if (action === 'status') return brain.brainStatus(root);
      if (action === 'connect') return brain.connectBrain(root, values);
      if (action === 'disconnect') return brain.disconnectBrain(root);
      if (action === 'brief') return brain.project_brief(root);
      if (action === 'context') return brain.brainContext(root, value);
      if (action === 'propose') {
        const result = await brain.proposeMemory(root, value, { dryRun: values['dry-run'], confirm: values.confirm });
        if (result.failed) process.exitCode = 1;
        return result;
      }
      if (action === 'import-plan') return brain.importPlan(value || '', values);
      throw new LosError('invalid_arguments', 'Use brain status, connect, disconnect, brief, context, propose ou import-plan.');
    }
    case 'doctor': {
      const result = await doctor(root);
      if (!result.ok) process.exitCode = 1;
      return result;
    }
    default:
      throw new LosError('unknown_command', `Comando desconhecido “${command}”.`, 'los help');
  }
}

try {
  const result = await main(process.argv.slice(2));
  if (result) process.stdout.write(`${typeof result === 'string' ? result : JSON.stringify(result, null, 2)}\n`);
} catch (error) {
  if (process.argv[2] === 'brief') process.exit(0); // A hook must never break the session.
  const known = error instanceof LosError;
  process.stdout.write(`${JSON.stringify({ error: { code: known ? error.code : 'internal_error', message: error.message, ...(known && error.next ? { next: error.next } : {}) } }, null, 2)}\n`);
  process.exitCode = 1;
}
