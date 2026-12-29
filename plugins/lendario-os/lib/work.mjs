import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { outcome_plan } from './outcome.mjs';
import { build_queue, change_activity, flow_status, positive_number, waiting } from './flow.mjs';
import { PROJECT_DOCS, project_docs } from './research/doc-rot.mjs';
import { case_proofs, pending_cases, requirements, review_rules, select_case, trace_plan } from './trace.mjs';
import { LosError, STATE_DIR, fingerprint, has_conflicts, project_environment, resolveCommit, test_snapshot } from './git.mjs';
import { SCHEMA_VERSION, council_enabled, now, projectConfigFile, project_path, readProjectConfig, readWork, sha256, state_path, updateWork, with_lock, workDir, record_artifact, write_record } from './store.mjs';

const TEMPLATES = fileURLToPath(new URL('../templates/', import.meta.url));
const UNFILLED = '[[fill:';
const template = (name, values) =>
  readFileSync(path.join(TEMPLATES, name), 'utf8').replace(/\{\{(\w+)\}\}/g, (_, key) => values[key] ?? '');

const specFile = (root, slug) => workDir(root, slug, 'spec.md');
const ticketFile = (root, slug, id) => workDir(root, slug, 'tickets', `${id}.md`);
const readText = file => readFileSync(file, 'utf8').replaceAll('\r\n', '\n');
const EMPTY_SECTION = /^## [^\n]*\n\s*(?=^## |(?![\s\S]))/m;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

function filled(file) {
  const body = existsSync(file) ? readText(file) : '';
  return body.trim() && !body.includes(UNFILLED) && !EMPTY_SECTION.test(body) ? body : null;
}

function required(value, flag) {
  if (typeof value !== 'string' || !value.trim()) throw new LosError('missing_argument', `Informe ${flag}.`);
  return value.trim();
}

function openWork(state) {
  if (state.status !== 'open') throw new LosError('closed_work', `A entrega ${state.slug} está encerrada.`, 'Inicie outra entrega.');
}

export function initProject(root, { checks, brainProject }) {
  const commands = checks?.map(value => required(value, '--check'));
  const dir = state_path(root);
  mkdirSync(dir, { recursive: true });
  return with_lock(path.join(dir, '.lock'), () => {
    const config = readProjectConfig(root);
    if (commands) config.checks = commands;
    if (brainProject) config.brain_project_id = required(brainProject, '--brain-project');
    write_record(root, projectConfigFile(root), config, 'project_config', [{ source:'los://init/checks', sha256:sha256(JSON.stringify(config.checks)) }]);
    const ignore = state_path(root, '.gitignore');
    if (!existsSync(ignore)) writeFileSync(ignore, '.lock\n*.tmp\n', { flag: 'wx' });
    return { ...config, docs: create_docs(root) };
  });
}

/** Creates only the documents that exist nowhere in the project. */
function create_docs(root) {
  const docs = path.join(root, 'docs');
  const missing = project_docs(root).filter(item => item.code === 'project_doc_missing').map(item => item.file);
  const listed = readdirSync(root, { withFileTypes: true }).find(entry => entry.name.toLowerCase() === 'docs');
  const created = !listed || listed.name === 'docs'
    ? PROJECT_DOCS.map(name => 'docs/' + name).filter(file => missing.includes(file)) : [];
  if (created.length) mkdirSync(docs, { recursive: true });
  for (const file of created) {
    const name = path.basename(file);
    const body = template(name, {});
    writeFileSync(path.join(root, file), body, { flag: 'wx' });
    record_artifact(root, path.join(root, file), body, 'project_doc_template', [{ source: `los://templates/${name}`, sha256: sha256(body) }]);
  }
  return { created, problems: project_docs(root) };
}

export function startWork(root, slug, { title, route = 'full', base, 'no-council': solo }) {
  required(title, '--title');
  if (!['quick', 'full'].includes(route)) throw new LosError('invalid_route', 'Use quick ou full em --route.');
  const dir = workDir(root, slug);
  const baseCommit = resolveCommit(root, base || 'HEAD');
  if (base && !baseCommit) throw new LosError('unknown_ref', `O Git não reconheceu a referência ${base}.`);
  mkdirSync(workDir(root, slug, 'tickets'), { recursive: true });
  return with_lock(path.join(dir, '.lock'), () => {
    if (existsSync(path.join(dir, 'state.json'))) {
      throw new LosError('work_exists', `A entrega ${slug} já existe.`, `los status ${slug}`);
    }
    const state = {
      schema_version: SCHEMA_VERSION, slug, title, route, status: 'open',
      base_commit: baseCommit, base_fingerprint: fingerprint(root, base ? baseCommit : undefined),
      approval: null, tickets: [], verifications: [], reviews: [], created_at: now(), updated_at: now(),
    };
    if (route === 'full' && council_enabled()) state.plan_review = { status: solo ? 'waived' : 'pending' };
    if (!existsSync(specFile(root, slug))) {
      const body = template(`spec-${route}.md`, { title });
      writeFileSync(specFile(root, slug), body, { flag: 'wx' });
      record_artifact(root, specFile(root, slug), body, 'spec_template', [{ source:'los://start/title', sha256:sha256(title) }]);
    }
    write_record(root, path.join(dir, 'state.json'), state, 'work_state',
      [{ source:path.relative(root, specFile(root, slug)), sha256:sha256(readFileSync(specFile(root,slug))) }]);
    return state;
  });
}

export function approveSpec(root, slug, { by, statement }) {
  required(by, '--by');
  required(statement, '--statement');
  const text = filled(specFile(root, slug));
  if (!text) throw new LosError('spec_incomplete', 'Preencha a especificação antes de aprová-la.', specFile(root, slug));
  return updateWork(root, slug, state => {
    openWork(state);
    outcome_plan(text);
    state.approval = { by, statement, spec_sha256: sha256(text), at: now(), identity: 'declared' };
    if (state.route === 'full') {
      if (!requirements(text).size) throw new LosError('missing_requirements', 'Numere os requisitos da rota completa com R1, R2 e assim por diante.');
      state.approval.trace_version = 1;
    }
  });
}

export function addTicket(root, slug, { title, blockedBy = [], priority }) {
  required(title, '--title');
  const rank = priority === undefined ? undefined : positive_number(priority, 'priority');
  return updateWork(root, slug, state => {
    openWork(state);
    for (const id of blockedBy) {
      if (!state.tickets.some(ticket => ticket.id === id)) {
        throw new LosError('unknown_ticket', `A tarefa ${id} não existe.`, 'Crie as dependências antes das tarefas que precisam delas.');
      }
    }
    const id = String(state.tickets.length + 1).padStart(2, '0');
    const file = ticketFile(root, slug, id);
    mkdirSync(path.dirname(file), { recursive: true });
    const draft = template('ticket.md', { id, title });
    writeFileSync(file, draft, { flag: 'wx' });
    record_artifact(root, file, draft, 'ticket_template', [{ source:'los://ticket/title', sha256:sha256(title) }]);
    const ticket = { id, title, blocked_by: blockedBy, status: 'open', priority: rank };
    state.tickets.push(ticket);
    return ticket;
  });
}

function checked_review(root, slug, review, revision, plan, include_input) {
  if (!['accepted', 'changes'].includes(review.status)) return { ...review, revision };
  const missing = { status: 'missing', revision };
  if (!/^[a-f0-9]{64}$/.test(review.receipt)) return missing;
  missing.receipt_to_restore = review.receipt;
  const file = workDir(root, slug, 'plan-reviews', review.receipt + '.json');
  const body = existsSync(file) && statSync(file).isFile() && readText(file);
  if (!body || sha256(body) !== review.receipt) return missing;
  const report = JSON.parse(body);
  if (report.work !== slug || report.revision !== review.revision || report.author !== review.author ||
      report.decision !== review.status || !report.reviewers?.length || !same(report.reviewers, review.reviewers)) return missing;
  if (include_input && review.status === 'changes') plan.previous = report;
  if (report.revision !== revision) return { status: 'stale', revision, pending: report.objections?.length ?? 0 };
  return { ...review, report: path.relative(root, file) };
}

// A blocker can only refer to an earlier ticket. Bind each proof to that chain, leaving independent work intact.
export function plan_snapshot(root, state, include_input = false) {
  const spec = filled(specFile(root, state.slug));
  const spec_sha256 = spec && sha256(spec);
  const by_id = new Map();
  const bodies = new Map();
  for (const ticket of state.tickets) {
    const body = filled(ticketFile(root, state.slug, ticket.id));
    bodies.set(ticket.id, body);
    const parents = ticket.blocked_by.map(id => by_id.get(id));
    const unblocked = parents.every(parent => parent?.status === 'done');
    const key = body && spec && unblocked
      ? sha256(JSON.stringify([spec_sha256, ticket.id, body, parents.map(parent => parent.key)])) : null;
    const valid = ticket.status === 'done' && key && ticket.proof_sha256 === key;
    const item = { ...ticket, status: valid ? 'done' : 'open', unblocked, key };
    if (!valid && ticket.status === 'done') {
      if (ticket.activity) item.previous_cycles = [...(ticket.previous_cycles ?? []), { ...ticket.activity, done_at: ticket.done_at }];
      for (const field of ['activity', 'done_at', 'fingerprint', 'proof_sha256']) delete item[field];
    }
    by_id.set(ticket.id, item);
  }
  const tickets = [...by_id.values()];
  const plan_sha256 = tickets.length
    ? sha256(JSON.stringify(tickets.map(item => [item.key, item.status])))
    : spec_sha256;
  if (state.status === 'done') {
    const review = state.reviews.at(-1);
    const inputs_changed = review?.spec_sha256 !== spec_sha256 || review?.plan_sha256 !== plan_sha256;
    const frozen = state.final_trace ?? (inputs_changed ? null : trace_plan(state, spec, bodies));
    return {
      plan_review: state.plan_review, tickets: state.tickets.map(item => ({ ...item, key: item.proof_sha256, unblocked: true })),
      spec_sha256: review?.spec_sha256, plan_sha256: review?.plan_sha256, outcome: state.outcome_plan ?? null,
      trace: state.route === 'full' ? { ...frozen ?? { required: false, requirements: [], issues: [] }, inputs_changed } : undefined,
    };
  }
  const plan = { tickets, spec_sha256, plan_sha256, trace: trace_plan(state, spec, bodies), outcome: outcome_plan(spec) };
  if (state.plan_review || include_input) {
    // Execution keys ignore blocked tickets and change as work progresses. Review the whole proposal instead.
    const proposal = tickets.map(({ id, title, blocked_by, priority }) => ({ id, title, blocked_by, priority, body: bodies.get(id) }));
    const revision = sha256(JSON.stringify([spec_sha256, proposal]));
    const review = state.plan_review ?? { status: 'pending' };
    plan.plan_review = checked_review(root, state.slug, review, revision, plan, include_input);
    const waiver = state.plan_waivers?.at(-1);
    if (waiver?.revision === revision && waiver.receipt === review.receipt && !['missing', 'accepted'].includes(plan.plan_review.status)) {
      plan.plan_review = { ...plan.plan_review, status: 'waived', waiver };
    }
    if (include_input && spec && proposal.length && proposal.every(ticket => ticket.body)) {
      plan.input = [spec, ...proposal.map(({ id, title, blocked_by, priority, body }) =>
        `## ${id} ${title}\n\nDependências: ${blocked_by.join(', ') || '—'} · Prioridade: ${priority ?? '—'}\n\n${body}`)].join('\n\n');
    }
  }
  return plan;
}

function review_pending(plan) {
  return plan.plan_review && !['accepted', 'waived'].includes(plan.plan_review.status);
}

function require_plan_review(plan) {
  if (review_pending(plan)) throw new LosError('plan_review_required', 'Confira a revisão independente da versão atual do plano.', 'los council review --work SLUG --author FAMILY');
}

function ticket_for_check(plan, state, id, starting = false) {
  const ticket = plan.tickets.find(item => item.id === id);
  if (!ticket) throw new LosError('unknown_ticket', `Tarefa ${id} não encontrada.`);
  if (!plan.spec_sha256 || (state.route === 'full' && state.approval?.spec_sha256 !== plan.spec_sha256)) {
    throw new LosError('spec_not_ready', 'Confira a especificação e o aceite da versão atual.');
  }
  if (!ticket.unblocked) throw new LosError('blocked_ticket', `A tarefa ${id} depende de ${ticket.blocked_by.join(', ')}.`);
  if (!ticket.key) throw new LosError('ticket_incomplete', `Preencha a tarefa ${id} antes de validá-la.`);
  if (!starting && waiting(ticket)) throw new LosError('external_block', 'Resolva a espera antes de verificar a tarefa.');
  if (starting && plan.trace?.required && plan.trace.issues.length) throw new LosError('incomplete_plan', 'Confira trace.issues antes de assumir a tarefa.');
  require_plan_review(plan);
  if (state.wip_limit && ticket.status !== 'done' && !ticket.activity) {
    if (!starting) throw new LosError('not_started', 'Use ticket start antes de verificar uma tarefa com limite simultâneo.');
    if (!build_queue(state, plan).ready_tickets?.includes(id)) throw new LosError('wip_limit', 'O limite de trabalho simultâneo foi atingido.');
  }
  return ticket;
}

export function update_flow(root, slug, command, id, values) {
  return updateWork(root, slug, state => {
    openWork(state);
    const plan = plan_snapshot(root, state);
    if (command === 'limit') {
      state.wip_limit = values.limit === 'none' ? null : positive_number(values.limit, 'limit');
    } else {
      const index = plan.tickets.findIndex(item => item.id === id);
      const ticket = plan.tickets[index];
      if (!ticket) throw new LosError('unknown_ticket', 'Confira a tarefa.');
      if (ticket.status === 'done') throw new LosError('closed_ticket', 'A tarefa já foi concluída.');
      if (command === 'start') ticket_for_check(plan, state, id, true);
      const { key, unblocked, ...stored } = ticket;
      change_activity(stored, command, values);
      state.tickets[index] = stored;
    }
    return flow_status(state, plan_snapshot(root, state));
  });
}

export function finishTicket(root, slug, id) {
  const current = fingerprint(root);
  return updateWork(root, slug, state => {
    openWork(state);
    const plan = plan_snapshot(root, state);
    const checked = ticket_for_check(plan, state, id);
    const index = state.tickets.findIndex(item => item.id === id);
    if (checked.status === 'done') return state.tickets[index];
    const proof = state.verifications.findLast(item => item.ticket === id);
    if (!proof?.passed || proof.fingerprint !== current || proof.proof_sha256 !== checked.key) {
      throw new LosError('ticket_unverified', `A tarefa ${id} precisa de um teste aprovado para o código atual.`,
        `los verify ${slug} --ticket ${id} -- <comando de teste>`);
    }
    const pending = pending_cases(state, plan, current, id);
    if (plan.trace?.required && (pending.length || plan.trace.issues.length)) {
      throw new LosError('missing_evidence', `Confira o plano e as provas de ${pending.map(item => item.id).join(', ') || id}.`, `los status ${slug}`);
    }
    const { key, unblocked, ...ticket } = checked;
    Object.assign(ticket, { status: 'done', fingerprint: current, proof_sha256: key, done_at: now() });
    state.tickets[index] = ticket;
    return ticket;
  });
}

const node_executable = file => /^node(?:\.exe)?$/i.test(path.win32.basename(file));

/** Runs the check here instead of accepting a claim that it ran. */
export function verifyWork(root, slug, { ticket = null, command = [], red, change = [], case: case_id, observed, by, code }) {
  const before = readWork(root, slug);
  openWork(before);
  const plan = plan_snapshot(root, before);
  require_plan_review(plan);
  const proof_sha256 = ticket ? ticket_for_check(plan, before, ticket).key : plan.plan_sha256;
  const selected = select_case(plan.trace, ticket, case_id);
  if (observed !== undefined || by !== undefined || code !== undefined) {
    if (!selected || command.length) throw new LosError('invalid_arguments', 'Use --observed com --ticket, --case, --by e --code, sem comando adicional.');
    required(observed, '--observed');
    required(by, '--by');
    if (required(code, '--code') !== fingerprint(root)) throw new LosError('stale_observation', 'Repita a observação na versão atual.');
  } else if (selected && !command.length) throw new LosError('invalid_arguments', 'Indique o comando específico do caso após --.');
  const checks = readProjectConfig(root).checks;
  if (red === undefined ? change.length : !command.length || !red.trim() || !change.length) {
    throw new LosError('invalid_arguments', 'Use --red com a mensagem de asserção, --change para cada arquivo de implementação e o comando de teste.');
  }
  if (!command.length && !checks.length) {
    throw new LosError('no_checks', 'Configure os testes do projeto.', 'los init --check "<comando de teste>"');
  }
  // A ticket may still be about to write the documents. The delivery as a whole cannot close without them.
  const warnings = ticket ? [] : project_docs(root);
  if (warnings.length && before.route === 'full') {
    const names = [...new Set(warnings.map(item => item.file))].join(', ');
    throw new LosError(warnings[0].code, `Complete os documentos do projeto: ${names}.`, warnings.map(item => item.next).join(' '));
  }
  const named = selected && command.length && node_executable(command[0]) && command.includes('--test');
  if (named) {
    // Hash the command actually run, independent of the host's default reporter.
    const flags = command.filter(arg => /^--test-reporter(?:-destination)?(?:=|$)/.test(arg));
    const reporter = command.indexOf('--test-reporter');
    if (!flags.length) {
      command = command.slice();
      command.splice(command.indexOf('--test') + 1, 0, '--test-reporter=tap');
    } else if (flags.length === 1 && reporter >= 0 && command[reporter + 1] === 'tap') {
      command = command.slice();
      command.splice(reporter, 2, '--test-reporter=tap');
    } else if (flags.length !== 1 || flags[0] !== '--test-reporter=tap') {
      throw new LosError('invalid_arguments', 'Use apenas --test-reporter=tap sem redirecionar a saída do caso.');
    }
  }
  const command_hash = sha256(JSON.stringify(command));
  const attempt = red === undefined && (selected || command.length) && before.verifications.findLast(item =>
    item.ticket === ticket && item.case_id === case_id && item.proof_sha256 === proof_sha256
    && item.tdd && (selected || item.tdd.command_hash === command_hash));
  if (attempt?.tdd?.phase === 'unconfirmed') {
    throw new LosError('tdd_pending', 'A última prova deste teste ficou inconclusiva. Reproduza a falha com --red e --change antes de repetir.');
  }
  const replay = ['red', 'still_red'].includes(attempt?.tdd?.phase);
  if (replay && attempt.tdd.command_hash !== command_hash) {
    throw new LosError('tdd_pending', 'Repita o comando que falhou neste caso ou reproduza uma nova falha com --red e --change.');
  }
  function check_case_method(state, current) {
    if (!selected) return;
    const { required } = case_proofs(state, selected, proof_sha256);
    if (!required.size || required.has(command_hash)) return;
    const checks = [...required.values()];
    if (checks.every(proof => proof?.passed)) {
      const revision = current ?? fingerprint(root);
      if (checks.every(proof => proof.fingerprint === revision)) return true;
      // A narrower run can aid diagnosis but cannot renew the original proof or its positive controls.
      const unfiltered = command.filter(arg => !arg.startsWith('--test-name-pattern='));
      if (named && required.has(sha256(JSON.stringify(unfiltered)))) return true;
    }
    throw new LosError('case_failure_pending', `Repita cada comando que apresentou falha de asserção em ${case_id}.`, `los status ${slug}`);
  }
  check_case_method(before);
  const capture = red !== undefined || replay;
  const controls = command.length && !capture ? matching_controls(before, ticket, case_id, proof_sha256, command_hash) : [];
  const targets = red === undefined && replay ? attempt.tdd.changes : change;
  const inputs = capture || controls.length ? test_inputs(root, command, targets) : null;
  const { tap, ignored_stamp, ...proof } = run_checks(root, command.length ? [command] : checks, Boolean(inputs || named));
  const entry = { kind: command.length ? 'command' : 'project_checks', ticket, ...proof, proof_sha256 };
  if (selected) {
    entry.case_id = case_id;
    entry.evidence_kind = named ? 'tap' : 'command';
    if (observed) {
      Object.assign(entry, { evidence_kind: 'observation', observed, by, identity: 'declared' });
      if (entry.fingerprint !== code) entry.stable = entry.passed = false;
    }
    if (named && entry.passed && !passing_tests(tap).includes(selected.name)) {
      entry.evidence_error = 'case_not_run';
      entry.passed = false;
    }
  }
  if (inputs && inputs.ignored_stamp !== ignored_stamp) entry.stable = entry.passed = false;
  if (!command.length) entry.checks = checks;
  updateWork(root, slug, state => {
    openWork(state);
    const after = plan_snapshot(root, state);
    const checked = ticket && after.tickets.find(item => item.id === ticket);
    if (review_pending(after) || proof_sha256 !== (ticket ? checked?.key : after.plan_sha256) || (checked && waiting(checked))) {
      entry.stable = entry.passed = false;
    }
    const failure = (named || capture) && failed_assertion(tap, entry, selected?.name);
    // Keep every concurrent assertion failure. Recheck substitutes against failures recorded during this run.
    const supplemental = !failure && check_case_method(state, entry.fingerprint);
    if (named) entry.command_hash = command_hash;
    if (named && failure) {
      entry.evidence_error = 'assertion_failed';
      if (selected.evidence_change) entry.evidence_change = selected.evidence_change;
    }
    if (capture) {
      entry.tdd = { ...tdd_result(tap, entry, red, replay && attempt, inputs, failure), command_hash, ...inputs };
      if (entry.tdd.phase !== 'green') entry.passed = false;
      if (entry.tdd.phase === 'still_red') {
        const failed_revisions = failed_changes(state.verifications, entry);
        if (failed_revisions >= 2) entry.reconsider = { failed_revisions, skill: 'los-debug' };
      }
    }
    if (controls.length) {
      const passed = passing_tests(tap);
      entry.prevention_checks = controls.map(({ verification, positive, test_hash, original }) => ({
        verification, passed: entry.passed && inputs.file_hash === original.file_hash && inputs.ignored_stamp === original.ignored_stamp
          && passed.includes(positive) && passed_test(tap, test_hash),
      }));
    }
    if (supplemental && entry.passed) entry.supplemental = true;
    state.verifications.push(entry);
  });
  return warnings.length ? { ...entry, warnings } : entry;
}

function failed_changes(verifications, entry) {
  const revisions = new Set([entry.fingerprint]);
  for (let i = verifications.length - 1; i >= 0; i--) {
    const prior = verifications[i];
    if (prior.ticket !== entry.ticket || prior.case_id !== entry.case_id || prior.proof_sha256 !== entry.proof_sha256
      || prior.tdd?.command_hash !== entry.tdd.command_hash) continue;
    // A new red can have the same fingerprint as the start of an earlier cycle.
    if (prior.tdd.phase !== 'still_red' || prior.tdd.red_fingerprint !== entry.tdd.red_fingerprint
      || prior.tdd.test_hash !== entry.tdd.test_hash || prior.tdd.assertion_hash !== entry.tdd.assertion_hash) break;
    revisions.add(prior.fingerprint);
  }
  revisions.delete(entry.tdd.red_fingerprint);
  return revisions.size;
}

function test_inputs(root, command, targets = []) {
  const file = path.resolve(root, command.at(-1));
  if (!node_executable(command[0]) || command[1] !== '--test' || command[2] !== '--test-reporter=tap'
    || command.slice(3, -1).some(arg => !arg.startsWith('--test-name-pattern='))
    || !existsSync(file) || !realpathSync(file).startsWith(root + path.sep) || !statSync(file).isFile()) {
    throw new LosError('invalid_arguments', 'Use node --test --test-reporter=tap [--test-name-pattern=...] ARQUIVO no projeto.');
  }
  const changes = targets.map(name => {
    const relative = path.relative(root, path.resolve(root, name));
    if (!relative || ['..', '.git', STATE_DIR].includes(relative.split(path.sep)[0]) || path.isAbsolute(relative)) {
      throw new LosError('invalid_arguments', 'Indique um arquivo de implementação dentro do projeto.');
    }
    const source = project_path(root, ...relative.split(path.sep));
    const test_input = /(?:^|[./\\_-])(?:tests?|specs?|fixtures?|expected|snapshots?|mocks?)(?:$|[./\\_-])/i;
    if (!/\.(?:[cm]?[jt]s|[jt]sx)$/i.test(relative) || test_input.test(relative)) {
      throw new LosError('invalid_arguments', 'A prova automática aceita apenas fontes JS ou TS fora de testes, exemplos e expectativas. Use verify sem --red para outros arquivos.');
    }
    if (source === realpathSync(file) || (existsSync(source) && !statSync(source).isFile())) {
      throw new LosError('invalid_arguments', 'O teste e diretórios inteiros não podem ser indicados em --change.');
    }
    return relative;
  });
  const { tree, ignored_stamp } = test_snapshot(root, changes);
  return { changes, file_hash: sha256(readFileSync(file)), inputs_hash: tree, ignored_stamp };
}

function passing_tests(tap) {
  return [...tap.matchAll(/^ok \d+ - (.+)$/gm)].map(([, name]) => name).filter(name => !/ # (SKIP|TODO)\b/i.test(name));
}

function passed_test(tap, test_hash) {
  return [...tap.matchAll(/^ok (\d+ - .+)$/gm)].some(([, name]) => !/ # (SKIP|TODO)\b/i.test(name) && sha256(name) === test_hash);
}

function failed_assertion(tap, entry, expected_name) {
  if (!entry.stable || entry.runs[0].exit_code !== 1) return;
  for (const result of tap.matchAll(/^not ok (\d+ - .+)\n([\s\S]+?)^  \.\.\.$/gm)) {
    const [, label, details] = result;
    const name = label.replace(/^\d+ - /, '');
    if (expected_name && name !== expected_name) continue;
    if (/^  failureType: 'testCodeFailure'$/m.test(details) && /^  code: 'ERR_ASSERTION'$/m.test(details)) {
      return { label, name, message: details.match(/^  error: (?:\|[-+]?\n    )?(.+)$/m)?.[1] };
    }
    if (!expected_name || !/^  failureType: 'subtestsFailed'$/m.test(details)) continue;
    // Only the selected parent's descendants count. A child error is not a top-level TDD assertion.
    const scope = tap.slice(tap.lastIndexOf('\n# Subtest: ', result.index) + 1, result.index);
    if (!scope.startsWith('# Subtest: ' + name + '\n')) continue;
    for (const [, indent, child, body] of scope.matchAll(/^( +)not ok (\d+ - .+)\n\1  ---\n([\s\S]*?)^\1  \.\.\.$/gm)) {
      if (/ # (SKIP|TODO)\b/i.test(child)) continue;
      const fields = body.split('\n');
      if (fields.includes(indent + "  failureType: 'testCodeFailure'") && fields.includes(indent + "  code: 'ERR_ASSERTION'")) return { label, name };
    }
  }
}

function tdd_result(tap, entry, red, attempt, inputs, failure) {
  if (!entry.stable || (red === undefined && ['file_hash', 'inputs_hash', 'ignored_stamp'].some(key => inputs[key] !== attempt.tdd[key]))) {
    return { phase: 'unconfirmed' };
  }
  const red_fingerprint = attempt?.tdd?.red_fingerprint ?? attempt?.fingerprint;
  const positives = new Set(passing_tests(tap).map(sha256));
  const positive_hashes = attempt ? (attempt.tdd.positive_hashes ?? []).filter(hash => positives.has(hash)) : [...positives];
  if (!entry.passed) {
    if (failure?.message && /^# fail 1$/m.test(tap)) {
      const { label, name: failed_name, message } = failure;
      const test_hash = sha256(label);
      const assertion_hash = sha256(message);
      if (red !== undefined && (message === red || message === "'" + red + "'")) {
        const failed = sha256(failed_name);
        return { phase: 'red', test_hash, assertion_hash, positive_hashes: positive_hashes.filter(hash => hash !== failed) };
      }
      if (red === undefined && test_hash === attempt.tdd.test_hash && assertion_hash === attempt.tdd.assertion_hash) {
        return { phase: 'still_red', red_fingerprint, test_hash, assertion_hash, positive_hashes };
      }
    }
  } else if (red === undefined && red_fingerprint !== entry.fingerprint && attempt.fingerprint !== entry.fingerprint
    && passed_test(tap, attempt.tdd.test_hash)) {
    return { phase: 'green', red_fingerprint, positive_hashes };
  }
  return { phase: 'unconfirmed' };
}

export function prevent(root, slug, { ticket = null, control, positive, episode = [], 'retire-when': retire_when }) {
  const episodes = [...new Set(episode.map(ref => required(ref, '--episode')))];
  if (episodes.length < 2) throw new LosError('missing_recurrence', 'Identifique pelo menos duas ocorrências diferentes com --episode.');
  const details = { control: required(control, '--control'), positive: required(positive, '--positive'), episodes,
    retire_when: required(retire_when, '--retire-when') };
  return updateWork(root, slug, state => {
    openWork(state);
    const plan = plan_snapshot(root, state);
    const key = ticket ? ticket_for_check(plan, state, ticket).key : plan.plan_sha256;
    const current = fingerprint(root);
    const index = state.verifications.findLastIndex(item => item.ticket === ticket && (item.tdd || !item.passed));
    const proof = state.verifications[index];
    if (!key || !proof?.passed || proof.tdd?.phase !== 'green' || proof.fingerprint !== current || proof.proof_sha256 !== key) {
      throw new LosError('missing_regression', 'Reproduza a falha com verify --red e repita o mesmo teste na correção.');
    }
    if (!proof.tdd.positive_hashes?.includes(sha256(details.positive))) {
      throw new LosError('missing_positive', 'Informe outro caso que passou tanto antes quanto depois da correção.');
    }
    state.preventions ??= [];
    if (state.preventions.some(item => item.verification === index + 1)) throw new LosError('duplicate_control', 'Esta prova já tem um controle registrado.');
    const record = { ...details, ticket, verification: index + 1, at: now(), red_fingerprint: proof.tdd.red_fingerprint, green_fingerprint: current };
    state.preventions.push(record);
    return record;
  });
}

function matching_controls(state, ticket, case_id, key, command_hash) {
  return (state.preventions ?? []).flatMap(({ ticket: owner, verification, positive, red_fingerprint }) => {
    const green = state.verifications[verification - 1];
    if (owner !== ticket || !green?.passed || green.case_id !== case_id || green.proof_sha256 !== key
      || green.tdd?.phase !== 'green' || green.tdd.command_hash !== command_hash) return [];
    const red = state.verifications.slice(0, verification - 1).findLast(item =>
      item.fingerprint === red_fingerprint && item.ticket === ticket && item.case_id === case_id && item.proof_sha256 === key
      && item.tdd?.phase === 'red' && item.tdd.command_hash === command_hash && item.tdd.file_hash === green.tdd.file_hash);
    return red ? [{ verification, positive, test_hash: red.tdd.test_hash, original: green.tdd }] : [];
  });
}

export function preventions(state, plan, current) {
  return (state.preventions ?? []).map(record => {
    const proof = state.verifications[record.verification - 1];
    const key = record.ticket ? plan.tickets.find(item => item.id === record.ticket)?.key : plan.plan_sha256;
    const matches = item => item.verification === record.verification;
    const index = state.verifications.findLastIndex(item => item.prevention_checks?.some(matches));
    const latest = index < 0 ? proof : state.verifications[index];
    const passed = index < 0 || latest.prevention_checks.find(matches).passed;
    return { ...record, last_verification: index < 0 ? record.verification : index + 1,
      current: Boolean(key && proof?.proof_sha256 === key && proof.passed && proof.tdd?.phase === 'green'
        && proof.tdd.positive_hashes?.includes(sha256(record.positive)) && passed && latest.fingerprint === current) };
  });
}

function run_checks(root, commands, capture = false) {
  const start = fingerprint(root);
  let tap;
  const runs = commands.map(item => {
    const began = Date.now();
    const options = { cwd: root, env: project_environment(), stdio: ['ignore', capture ? 'pipe' : 2, 2] };
    // A nested node --test otherwise silently skips every file in the child project.
    delete options.env.NODE_TEST_CONTEXT;
    const run = Array.isArray(item) ? spawnSync(item[0], item.slice(1), options) : spawnSync(item, { ...options, shell: true });
    if (capture) {
      tap = run.stdout?.toString().replaceAll('\r\n', '\n') ?? '';
      process.stderr.write(tap);
    }
    return {
      command: Array.isArray(item) ? item.join(' ') : item,
      exit_code: run.status, duration_ms: Date.now() - began,
      ...(run.error ? { error: run.error.code } : {}), ...(run.signal ? { signal: run.signal } : {}),
    };
  });
  const { tree: end, ignored_stamp } = capture ? test_snapshot(root) : { tree: fingerprint(root) };
  return { runs, tap, ignored_stamp, fingerprint: end, stable: start === end, passed: start === end && runs.every(run => run.exit_code === 0), at: now() };
}

export function review_key(state, plan, code, checks, recorded) {
  // Finish repeats project checks. Rebuild only the proof sequence read before this verdict.
  const proofs = recorded ? state.verifications.slice(0, recorded.verification_count) : state.verifications;
  return sha256(JSON.stringify([
    state.slug, state.created_at, state.base_commit, code, plan.spec_sha256, plan.plan_sha256,
    state.approval, state.preventions ?? [], checks, proofs, state.reviews.length - (recorded ? 1 : 0),
  ]));
}

export function recordReview(root, slug, { verdict, by, report, code, 'review-key': key }) {
  if (!['pass', 'changes'].includes(verdict)) throw new LosError('invalid_verdict', 'Use pass ou changes em --verdict.');
  required(by, '--by');
  const file = path.resolve(root, required(report, '--report'));
  const text = existsSync(file) ? readText(file) : '';
  if (!text.trim()) throw new LosError('missing_report', `O parecer ${file} está vazio ou ausente.`);
  const dir = workDir(root, slug, 'reviews');
  return updateWork(root, slug, state => {
    openWork(state);
    const plan = plan_snapshot(root, state);
    const current = fingerprint(root);
    const checks = readProjectConfig(root).checks;
    if (verdict === 'pass') {
      const next = assess(root, { ...state, reviews: [] }, plan, () => current);
      if (next.step !== 'review') throw new LosError('not_ready', next.reason, next.step);
      required(code, '--code');
      required(key, '--review-key');
    }
    if ((code && code !== current) || (key && key !== review_key(state, plan, current, checks))) {
      throw new LosError('stale_review', 'O código ou o contexto da revisão mudou.', 'Releia o estado atual e refaça a revisão.');
    }
    const decisions = review_rules(plan.trace, text, verdict);
    const round = state.reviews.length + 1;
    mkdirSync(dir, { recursive: true });
    const copy = workDir(root, slug, 'reviews', `${round}.md`);
    writeFileSync(copy, text, { flag: 'wx' });
    record_artifact(root, copy, text, 'review_copy', [{ source:'los://review/report', sha256:sha256(text) }, { source:'los://review/code', revision:current }]);
    const review = {
      round, verdict, by, report_sha256: sha256(text), fingerprint: current,
      requirements: decisions,
      review_key: key, plan_sha256: plan.plan_sha256, checks, verification_count: state.verifications.length,
      spec_sha256: plan.spec_sha256, identity: 'declared', at: now(),
    };
    state.reviews.push(review);
    return review;
  });
}

export function planning_step(state, plan) {
  if (state.status !== 'open') return { step: state.status, reason: state.status === 'done' ? 'Entrega concluída.' : 'Entrega interrompida.' };
  const specHash = plan.spec_sha256;
  if (!specHash) return { step: 'spec', reason: 'Preencha a especificação e retire os marcadores pendentes.' };
  if (state.route === 'full') {
    if (!state.approval) return { step: 'approve', reason: 'A pessoa responsável precisa aprovar a especificação.' };
    if (state.approval.spec_sha256 !== specHash) return { step: 'approve', reason: 'A especificação mudou após a aprovação.' };
    if (!state.tickets.length) return { step: 'plan', reason: 'Crie as tarefas da especificação aprovada.' };
    if (plan.trace.required && plan.trace.issues.length) {
      const issue = plan.trace.issues[0];
      const where = issue.ticket ?? plan.tickets.find(item => !item.key)?.id ?? issue.requirement;
      return { step: 'plan', reason: `Confira os vínculos dos requisitos em ${where}. Consulte trace.issues.` };
    }
    if (review_pending(plan)) {
      const reason = plan.plan_review.status === 'changes' && plan.plan_review.round >= 3
        ? 'Apresente o impasse à pessoa. Só uma decisão expressa permite los council waive.'
        : !council_enabled() ? 'Reative com los council enable. Sem veto pendente, uma decisão expressa permite los council waive.'
          : 'Confira o plano com outro modelo antes de executar. Consulte plan_review.';
      return { step: 'plan', reason };
    }
  }
  if (plan.tickets.every(ticket => ticket.status === 'done')) return null;
  return build_queue(state, plan);
}

export function assess(root, state, plan = plan_snapshot(root, state), read_code = () => fingerprint(root)) {
  const pending = planning_step(state, plan);
  if (pending) return pending;
  if (has_conflicts(root)) return { step: 'fix', reason: 'Há conflitos de merge sem resolver.' };
  const current = read_code();
  if (current === state.base_fingerprint) return { step: 'build', reason: 'O código continua igual ao do início da entrega.', ready_tickets: [] };
  const latest = state.verifications.at(-1);
  if (latest && !latest.passed && latest.fingerprint === current) {
    if (latest.reconsider && latest.proof_sha256 === (latest.ticket ? plan.tickets.find(t => t.id === latest.ticket)?.key : plan.plan_sha256)) {
      return { step: 'fix', reason: 'A mesma asserção falhou em revisões distintas. Use los-debug para rever a abordagem antes de tentar outro ajuste.' };
    }
    return { step: 'fix', reason: latest.stable ? 'A última verificação falhou. Corrija a causa e repita os testes do projeto.' : 'A verificação mudou os arquivos ou o plano. Confira as mudanças e repita os testes.' };
  }
  const check = state.verifications.findLast(item => !item.passed || (item.kind === 'project_checks' && !item.ticket));
  if (!check?.passed || check.fingerprint !== current || check.proof_sha256 !== plan.plan_sha256 || !same(check.checks, readProjectConfig(root).checks)) {
    return { step: 'verify', reason: 'Execute os testes do projeto no código atual.' };
  }
  const pending_proofs = pending_cases(state, plan, current);
  if (pending_proofs.length) {
    return { step: 'verify', reason: 'Repita os casos pendentes na versão atual.', pending_cases: pending_proofs };
  }
  const review = state.reviews.at(-1);
  if (!review || state.verifications.slice(review.verification_count).some(item => !item.passed || item.case_id || item.prevention_checks)) {
    return { step: 'review', reason: 'Falta revisar o trabalho após a última correção.' };
  }
  const report = workDir(root, state.slug, 'reviews', state.reviews.length + '.md');
  if (!existsSync(report) || sha256(readText(report)) !== review.report_sha256) {
    return { step: 'review', reason: 'O parecer salvo mudou ou está ausente. Confira a revisão novamente.' };
  }
  const checks = readProjectConfig(root).checks;
  if (review.fingerprint !== current || review.spec_sha256 !== plan.spec_sha256 || review.plan_sha256 !== plan.plan_sha256 || !same(review.checks, checks)) {
    return { step: 'review', reason: 'O código, a especificação, as tarefas ou os testes configurados mudaram após a última revisão.' };
  }
  if (review.verdict === 'changes') return { step: 'fix', reason: 'A última revisão pediu mudanças.' };
  if (review.review_key !== review_key(state, plan, current, checks, review)) {
    return { step: 'review', reason: 'Confira o aceite, as prevenções e as provas na versão atual antes de aprovar.' };
  }
  return { step: 'finish', reason: 'Os testes e o parecer conferem com a versão atual.' };
}

/** Runs the checks once more: state.json may come from another machine, and ignored files are outside the fingerprint. */
export function finishWork(root, slug) {
  const before = assess(root, readWork(root, slug));
  if (before.step !== 'finish') throw new LosError('not_ready', before.reason, `Siga a etapa ${before.step}.`);
  const last = verifyWork(root, slug, {});
  if (!last.passed) throw new LosError('checks_failed', 'Os testes do projeto falharam no fechamento.', `los status ${slug}`);
  updateWork(root, slug, state => {
    const plan = plan_snapshot(root, state);
    const again = assess(root, state, plan);
    if (again.step !== 'finish') throw new LosError('not_ready', again.reason, `Siga a etapa ${again.step}.`);
    if (plan.outcome) state.outcome_plan = plan.outcome;
    if (plan.trace) state.final_trace = plan.trace;
    if (plan.plan_review?.waiver) state.plan_review = plan.plan_review;
    Object.assign(state, { status: 'done', finished_at: now(), final_fingerprint: state.reviews.at(-1).fingerprint });
  });
  return last.warnings;
}

export function abandonWork(root, slug, { reason }) {
  required(reason, '--reason');
  return updateWork(root, slug, state => {
    openWork(state);
    Object.assign(state, { status: 'abandoned', abandon_reason: reason });
  });
}
