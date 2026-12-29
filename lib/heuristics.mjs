import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LosError, STATE_DIR, project_environment } from './git.mjs';
import { SCHEMA_VERSION, listWork, now, readJson, readWork, sha256, with_lock, workDir, writeJson } from './store.mjs';

import { authorship, evidence_refs, external_origin, identity_of } from './provenance.mjs';

const CLI = fileURLToPath(new URL('../scripts/los.mjs', import.meta.url));
const KEY = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const EPISODE = /^[a-z0-9][a-z0-9_.:/-]{0,79}$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
export const CLASSES = ['values', 'domain', 'governance', 'compensation'];
export const MOMENTS = ['spec', 'plan', 'build', 'debug', 'review', 'ship', 'learn'];
// Names used by older stores and callers. Translate on read and never rewrite what is already saved.
const RENAMED_MOMENTS = { shape: 'spec' };
const current_moment = name => Object.hasOwn(RENAMED_MOMENTS, name) ? RENAMED_MOMENTS[name] : name;
export const ZONES = ['genialidade', 'excelencia', 'impacto'];
export const GAH_AXES = ['vocabulary_strip', 'cross_domain', 'other_human', 'anti_test'];
const GAH_SCORES = ['pass', 'flag', 'fail'];
const DISCARD_ZONES = ['merda', '80%', 'zone_80', 'discard', 'generic', 'noise'];
const RECLASSIFY_TARGETS = ['check', 'repo_doc', 'company_brain', 'discard'];
const ZONE_WEIGHTS = { genialidade: 1.12, excelencia: 1.05, impacto: 1 };
const OPS = ['add', 'refine', 'supersede', 'retire'];
const REASONS = ['declared', 'hypothesis', 'absent'];
const OUTCOMES = ['helpful', 'harmful', 'false_veto'];

const STOP = new Set([
  'a', 'o', 'as', 'os', 'um', 'uma', 'de', 'do', 'da', 'dos', 'das', 'em', 'no', 'na', 'nos', 'nas', 'por', 'para',
  'com', 'sem', 'sob', 'sobre', 'entre', 'e', 'ou', 'mas', 'que', 'se', 'como', 'quando', 'onde', 'qual', 'isso',
  'este', 'esta', 'esse', 'essa', 'ja', 'nao', 'sim', 'mais', 'menos', 'muito', 'todo', 'toda', 'todos', 'todas',
  'ser', 'estar', 'ter', 'fazer', 'foi', 'sao', 'tem', 'entao', 'nunca', 'sempre', 'the', 'and', 'for', 'that',
  'with', 'this', 'from', 'have', 'not', 'are', 'was', 'were', 'will', 'your', 'you', 'what', 'when', 'where',
  'which', 'how', 'why', 'can', 'should', 'into', 'about', 'more', 'than', 'then', 'there', 'all', 'any', 'use',
  'of', 'to', 'in', 'on', 'an', 'is', 'it', 'at', 'by', 'or', 'be', 'as', 'if',
]);

// Each concept counts once, even if the same word occurs in several fields or languages.
const TERMS = new Map([
  ['seam', 'costura'], ['boundary', 'fronteira'], ['adapter', 'adaptador'], ['contract', 'contrato'],
  ['source', 'fonte'], ['canonical', 'canonico', 'canonica'], ['projection', 'projecao'], ['derived', 'derivado', 'derivada'], ['mirror', 'espelho'],
  ['workaround', 'gambiarra', 'remendo', 'shim'], ['debt', 'divida'], ['structural', 'estrutural', 'estruturais'],
  ['fix', 'fixing', 'fixes', 'corrigir', 'correcao', 'consertar', 'conserto'], ['refactor', 'refatorar', 'refatoracao'],
  ['adjacent', 'adjacente'], ['module', 'modulo'], ['file', 'arquivo'], ['scope', 'escopo'], ['minimal', 'minimo', 'minima'],
  ['sample', 'amostra'], ['whole', 'inteiro', 'inteira', 'completo', 'completa'], ['sweep', 'varredura'], ['partial', 'parcial'], ['domain', 'dominio'],
  ['delete', 'apagar', 'remover', 'drop'], ['irreversible', 'irreversivel', 'irreversiveis'], ['destructive', 'destrutivo', 'destrutiva'], ['migration', 'migracao'],
  ['create', 'criar', 'criando', 'criacao'], ['new', 'novo', 'nova', 'add', 'adding', 'adicionar', 'adicionando', 'incluir', 'incluindo', 'acrescentar'],
  ['reuse', 'reusar', 'reaproveitar'], ['duplicate', 'duplicar', 'duplicado', 'duplicada'], ['abstraction', 'abstracao'],
  ['surface', 'superficie', 'facade', 'fachada', 'catalog', 'catalogo', 'namespace'],
  ['orchestrator', 'orquestrador', 'orquestradores'], ['specialist', 'especialista', 'subcommand', 'subcomando', 'subfunction', 'subrotina', 'funcaozinha'],
  ['entry', 'entries', 'entrypoint', 'entrada'], ['command', 'comando'],
  ['deserve', 'merece', 'merecer'],
  ['standalone', 'separate', 'separar', 'separado', 'separada', 'avulso', 'avulsa', 'proprio', 'propria', 'dedicado', 'dedicada', 'sozinho', 'sozinha'],
  ['subtract', 'subtraction', 'subtrair', 'subtracao', 'consolidate', 'consolidar', 'bloat', 'inchaco', 'proliferate', 'proliferation', 'proliferacao', 'fragment', 'fragmentar', 'fragmentacao'],
  ['determinism', 'deterministico', 'deterministica'], ['exact', 'exato', 'exata'], ['validator', 'validador', 'validadores'], ['prose', 'prosa'],
  ['impact', 'impacto'], ['regression', 'regressao'], ['revert', 'reverter'],
  ['verify', 'verificar'], ['read', 'ler'], ['inspect', 'inspecionar'], ['physical', 'fisico', 'fisica'], ['assume', 'assumir'], ['disk', 'disco'],
  ['test', 'teste'], ['reproduce', 'reproduzir'], ['signal', 'sinal'], ['secret', 'segredo'], ['credential', 'credencial', 'token'],
  ['lock', 'bloqueio', 'trava'], ['race', 'corrida'],
  ['permission', 'permissao'], ['security', 'seguranca'], ['parallel', 'paralelo', 'paralela'], ['concurrent', 'concorrente'],
  ['atomic', 'atomico', 'atomica'], ['idempotent', 'idempotente'], ['ask', 'perguntar'], ['question', 'duvida'], ['option', 'opcao'],
  ['escalate', 'escalar'], ['autonomy', 'autonomia'], ['block', 'bloquear'], ['approve', 'aprovar'], ['proceed', 'seguir'], ['preserve', 'preservar'],
].flatMap(group => group.map(word => [word, group[0]])));

const DEFAULT_SYNONYMS = {
  new: ['create', 'register', 'registrando', 'materialize', 'materializar', 'surface', 'entry', 'proliferate'],
  create: ['new', 'register', 'registrando', 'materialize', 'materializar', 'surface', 'entry'],
  standalone: ['surface', 'orchestrator', 'specialist', 'task', 'entry'],
  virar: ['materialize', 'materializar', 'transformar', 'create', 'standalone', 'surface'],
  deserve: ['standalone', 'surface', 'orchestrator', 'specialist', 'task', 'entry'],
  skill: ['surface', 'orchestrator', 'specialist', 'task', 'entry', 'plugin'],
};

const expand = value => path.resolve(value.replace(/^~(?=$|\/)/, homedir()));
const normalize = value => String(value || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

function tokenize(value) {
  const tokens = new Set();
  for (const word of normalize(value).match(/[a-z0-9_]+/g) || []) {
    if (word.length < 2 || STOP.has(word)) continue;
    const stem = word.length > 4 ? word.replace(/(?:ing|(?<![su])s)$/, '') : word;
    tokens.add(TERMS.get(word) || TERMS.get(stem) || stem);
  }
  return tokens;
}

function build_aliases(query, causal_synonyms) {
  const aliases = new Map();
  const add_entries = entries => {
    for (const [word, peers] of Object.entries(entries ?? {})) {
      if (!Array.isArray(peers)) continue;
      const [term] = tokenize(word);
      if (!term || !query.has(term)) continue;
      const set = aliases.get(term) ?? new Set();
      for (const peer of tokenize(peers.join(' '))) {
        if (!query.has(peer)) set.add(peer);
      }
      if (set.size) aliases.set(term, set);
    }
  };
  add_entries(DEFAULT_SYNONYMS);
  add_entries(causal_synonyms);
  return new Map([...aliases].map(([term, set]) => [term, [...set]]));
}

function machine_path(env = process.env, ...parts) {
  const home = env.LOS_HOME || path.join(homedir(), '.lendario-os');
  if (lstatSync(home, { throwIfNoEntry: false })?.isSymbolicLink()) {
    throw new LosError('unsafe_path', `Confira o link simbólico em ${home} antes de continuar.`);
  }
  let current = home;
  for (const part of ['heuristics', ...parts]) {
    if (!part || path.basename(part) !== part || part === '.' || part === '..') {
      throw new LosError('unsafe_path', 'Caminho de heurísticas inválido.');
    }
    current = path.join(current, part);
    if (lstatSync(current, { throwIfNoEntry: false })?.isSymbolicLink()) {
      throw new LosError('unsafe_path', `Confira o link simbólico em ${current} antes de continuar.`);
    }
  }
  return current;
}

const store_file = env => machine_path(env, 'cards.json');
const lookups_file = env => machine_path(env, 'lookups.jsonl');
const calibration_file = env => machine_path(env, 'calibration.jsonl');

function empty_store() {
  return { schema_version: SCHEMA_VERSION, updated_at: null, total_lookups: 0, causal_synonyms: {}, cards: [] };
}

export const history_notes = (env = process.env) => machine_path(env, 'history', 'messages.md');

export function readHeuristicsStore(env = process.env) {
  const file = store_file(env);
  const stored = readJson(file, null);
  if (!stored) return empty_store();
  if (typeof stored !== 'object' || Array.isArray(stored) || stored.schema_version !== SCHEMA_VERSION || !Array.isArray(stored.cards)) {
    throw new LosError('invalid_heuristics', `Formato inválido em ${file}.`, 'Restaure cards.json ou corrija o schema.');
  }
  return { total_lookups: 0, ...stored };
}

function update_store(env, change) {
  const file = store_file(env);
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  return with_lock(file + '.lock', () => {
    const store = readHeuristicsStore(env);
    const result = change(store);
    store.updated_at = now();
    writeJson(file, store, 0o600);
    return result ?? store;
  });
}

function append_telemetry(env, event) {
  try {
    const file = lookups_file(env);
    mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    appendFileSync(file, `${JSON.stringify(event)}\n`, { mode: 0o600 });
  } catch {
    // Passive telemetry must never break decision lookup.
  }
}

function append_calibration(env, record) {
  const file = calibration_file(env);
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  appendFileSync(file, `${JSON.stringify({ schema: 'gah-calibration-v1', ...record })}\n`, { mode: 0o600 });
}

function read_calibration_summary(env) {
  const file = calibration_file(env);
  if (!existsSync(file)) {
    return { total_reviewed: 0, approved: 0, rejected: 0, matches: 0, match_rate: null, sessions_reviewed: 0, qualified_sessions_calibrated: 0, calibrated: false };
  }
  const rows = readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .filter(Boolean)
    .map(line => {
      try { return JSON.parse(line); } catch { return null; }
    })
    .filter(Boolean);
  let approved = 0;
  let rejected = 0;
  let matches = 0;
  const bySession = new Map();
  for (const row of rows) {
    if (row.operator_decision === 'approved') approved += 1;
    if (row.operator_decision === 'rejected') rejected += 1;
    if (row.matches === true) matches += 1;
    const sid = row.session || 'default';
    if (!bySession.has(sid)) bySession.set(sid, { total: 0, matches: 0 });
    const bucket = bySession.get(sid);
    bucket.total += 1;
    if (row.matches === true) bucket.matches += 1;
  }
  const total_reviewed = rows.length;
  const match_rate = total_reviewed ? Number((matches / total_reviewed).toFixed(3)) : null;
  const qualified = [...bySession.values()].filter(s => s.total >= 5);
  const recentThree = qualified.slice(-3);
  const qualified_sessions_calibrated = recentThree.filter(s => s.matches / s.total >= 0.8).length;
  const calibrated = (recentThree.length === 3 && qualified_sessions_calibrated === 3) || (total_reviewed >= 5 && match_rate >= 0.8);
  return {
    total_reviewed,
    approved,
    rejected,
    matches,
    match_rate,
    sessions_reviewed: bySession.size,
    qualified_sessions_calibrated,
    calibrated,
  };
}

function add_days(isoDate, days) {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function required_text(value, field, position) {
  if (typeof value !== 'string' || !value.trim()) {
    const where = position !== undefined ? ` na proposta ${position + 1}` : '';
    throw new LosError('invalid_heuristic', `Preencha ${field}${where}.`);
  }
  return value.trim();
}

function optional_text(value, field, key) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' || !value.trim()) throw new LosError('invalid_heuristic', `${field} deve ser um texto (${key}).`);
  return value.trim();
}

const is_date = value => typeof value === 'string' && ISO_DATE.test(value)
  && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;

// The index only shows titles, so a title must carry the situation and the choice.
const CLEAR_TITLE = /^(?:quando|sempre que|enquanto|se|ao|aos|antes d[eao]s?|depois d[eao]s?|em caso d[eao]s?|na dúvida|when|whenever|while|if|before|after)\s+\S.+?,\s+\p{L}{2,}/iu;
function clear_title(title, key) {
  if (/[\r\n|]/.test(title) || title.length > 160 || !CLEAR_TITLE.test(title)) {
    throw new LosError('unclear_title', `O título de "${key}" precisa dizer a situação e a escolha em até 160 caracteres.`, 'Escreva como "Quando definir a cobrança, escolha o plano anual".');
  }
  return title;
}

// The person's calendar decides the last valid day, not UTC.
const local_day = (date = new Date()) => [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(part => String(part).padStart(2, '0')).join('-');
const is_expired = card => Boolean(card.valid_until && card.valid_until < local_day());
const in_force = store => store.cards.filter(card => card.status === 'active' && !is_expired(card));
const rule_sha256 = card => sha256(JSON.stringify([card.scope, card.trigger, card.rule, card.proceed_when, card.veto_when, card.anti_pattern]));
const title_outdated = card => Boolean(card.index_title && card.index_title_source !== rule_sha256(card));
const index_label = card => (card.index_title || card.title).replace(/\s+/g, ' ').trim();

// Text the person pasted or a tool returned is not the person speaking.
const FOREIGN_TAG = /<(\/?)((?:pasted_content|system-reminder|system_reminder|tool_result|tool_use|task-notification|cross-session-message|untrusted-document)[\w-]*)\b[^<>]*>/gi;
function own_words(text) {
  const open = [];
  const waiting = new Map();
  const count = (name, step) => waiting.set(name, (waiting.get(name) ?? 0) + step);
  const foreign = [];
  for (const match of text.matchAll(FOREIGN_TAG)) {
    const name = match[2].toLowerCase();
    if (!match[1]) {
      open.push({ name, start: match.index });
      count(name, 1);
      continue;
    }
    if (!waiting.get(name)) continue;
    let block;
    do {
      block = open.pop();
      count(block.name, -1);
    } while (block.name !== name);
    foreign.push([block.start, match.index + match[0].length]);
  }
  // A block cut off before its closing tag starts its own line. A tag named inside a sentence is the person talking about it.
  const cut = open.find(({ start }) => {
    let at = start - 1;
    while (text[at] === ' ' || text[at] === '\t') at -= 1;
    return at < 0 || text[at] === '\n';
  });
  if (cut) foreign.push([cut.start, text.length]);
  let kept = '';
  let from = 0;
  for (const [start, end] of foreign.sort((a, b) => a[0] - b[0])) {
    if (start >= from) kept += `${text.slice(from, start)}\n`;
    from = Math.max(from, end);
  }
  return kept + text.slice(from);
}

function safe_source_text(root, slug, baseDir, source, approvalText) {
  if (source === 'approval') {
    if (!approvalText) throw new LosError('invalid_heuristic', 'Esta entrega ainda não possui declaração de aprovação registrada.');
    return { label: `lendario-os://work/${slug}/approval`, text: approvalText };
  }
  if (typeof source !== 'string' || !source.trim() || path.isAbsolute(source)) {
    throw new LosError('invalid_heuristic', 'Informe em source um caminho relativo seguro (ex.: spec.md, outcome.md, reviews/1.md).');
  }
  const clean = source.trim();
  let candidate;
  let allowedRoot;
  if (slug) {
    const segments = clean.split('/').filter(Boolean);
    if (!segments.length || segments.some(part => part === '.' || part === '..')) {
      throw new LosError('unsafe_path', `Caminho de fonte inválido: ${clean}.`);
    }
    candidate = workDir(root, slug, ...segments);
    allowedRoot = realpathSync(root);
  } else {
    allowedRoot = realpathSync(baseDir || root);
    candidate = path.resolve(allowedRoot, clean);
  }
  if (!existsSync(candidate)) {
    throw new LosError('missing_source', `Fonte não encontrada: ${clean}.`);
  }
  if (lstatSync(candidate).isSymbolicLink()) {
    throw new LosError('unsafe_path', `Link simbólico não permitido na fonte ${clean}.`);
  }
  const real = realpathSync(candidate);
  if (real !== allowedRoot && !real.startsWith(allowedRoot + path.sep)) {
    throw new LosError('unsafe_path', `A fonte ${clean} aponta para fora do diretório permitido.`);
  }
  let text;
  try { text = readFileSync(real, 'utf8'); } catch {
    throw new LosError('unreadable_source', `Não foi possível ler a fonte ${clean}.`, 'Confira se é um arquivo de texto com permissão de leitura.');
  }
  return { label: slug ? `lendario-os://work/${slug}/${clean}` : path.relative(allowedRoot, real), text };
}

function locate_excerpt(text, excerpt) {
  const offset = text.indexOf(excerpt);
  if (text.indexOf(excerpt, offset + 1) !== -1) return null;
  const start = text.slice(0, offset).split('\n').length;
  return [start, start + excerpt.split('\n').length - 1];
}

function validate_reason(item, idx, position) {
  const episode = item.episode || `evidence[${idx}]`;
  const reason_kind = item.reason_kind || 'absent';
  if (!REASONS.includes(reason_kind)) {
    throw new LosError('invalid_heuristic', `reason_kind aceita ${REASONS.join(', ')}.`);
  }
  if (reason_kind !== 'declared' && String(item.reason_excerpt ?? '').trim()) {
    throw new LosError('fabricated_reason', `Só use reason_excerpt para um motivo declarado (${episode}).`);
  }
  if (reason_kind !== 'hypothesis' && String(item.reason_note ?? '').trim()) {
    throw new LosError('fabricated_reason', `Só use reason_note para uma hipótese (${episode}).`);
  }
  if (reason_kind === 'declared') {
    const reason_excerpt = required_text(item.reason_excerpt, `evidence[${idx}].reason_excerpt`, position);
    if (reason_excerpt === item.decision_excerpt.trim()) {
      throw new LosError('fabricated_reason', `Separe a escolha do trecho que explica o motivo (${episode}).`, 'Se a pessoa só escolheu uma opção, use absent ou identifique a hipótese em reason_note.');
    }
    return { reason_kind, reason_excerpt };
  }
  if (reason_kind === 'hypothesis') {
    return { reason_kind, reason_note: required_text(item.reason_note, `evidence[${idx}].reason_note`, position) };
  }
  return { reason_kind };
}

function validate_evidence(list, { root, slug, baseDir, approvalText }, position) {
  if (!Array.isArray(list) || !list.length) {
    throw new LosError('invalid_heuristic', `Inclua ao menos uma evidência literal na proposta ${position + 1}.`);
  }
  return list.map((item, idx) => {
    const episode = required_text(item?.episode, `evidence[${idx}].episode`, position);
    if (!EPISODE.test(episode)) {
      throw new LosError('invalid_heuristic', `Use um identificador simples em evidence[${idx}].episode (ex.: ep-refund-14d).`);
    }
    if (item?.speaker !== 'user') {
      throw new LosError('unattributed_speaker', `A evidência ${idx + 1} da proposta ${position + 1} deve ter speaker="user". Sugestões do assistente ou de terceiros não provam heurística do usuário.`);
    }
    const decision_excerpt = required_text(item?.decision_excerpt, `evidence[${idx}].decision_excerpt`, position);
    const reason = validate_reason(item, idx, position);
    const { label, text } = safe_source_text(root, slug, baseDir, item?.source, approvalText);
    if (!text.includes(decision_excerpt)) {
      throw new LosError('excerpt_not_found', `O trecho decision_excerpt de ${episode} não consta literalmente em ${item.source}.`, 'Copie as palavras exatas da decisão do usuário.');
    }
    const spoken = own_words(text);
    if (!spoken.includes(decision_excerpt)) {
      throw new LosError('unattributed_speaker', `O trecho de ${episode} só aparece em texto colado, do sistema ou de ferramenta.`, 'Cite palavras que a própria pessoa escreveu.');
    }
    if (reason.reason_excerpt && text.includes(reason.reason_excerpt) && !spoken.includes(reason.reason_excerpt)) {
      throw new LosError('unattributed_speaker', `O motivo de ${episode} só aparece em texto colado, do sistema ou de ferramenta.`, 'Use reason_kind="absent" quando a pessoa não declarou o motivo.');
    }
    if (reason.reason_excerpt && !text.includes(reason.reason_excerpt)) {
      throw new LosError('excerpt_not_found', `O trecho reason_excerpt de ${episode} não consta literalmente em ${item.source}.`, 'Use reason_kind="absent" ou "hypothesis" quando a pessoa não declarou o motivo no texto.');
    }
    return {
      episode,
      speaker: 'user',
      source: label,
      source_sha256: sha256(text),
      lines: locate_excerpt(text, decision_excerpt),
      decision_excerpt,
      ...reason,
      ...(reason.reason_excerpt ? { reason_lines: locate_excerpt(text, reason.reason_excerpt) } : {}),
    };
  });
}

function normalize_zone(rawZone, { required, fallback = 'impacto' }, position, key) {
  if (rawZone === undefined || rawZone === null || rawZone === '') {
    if (required) {
      const where = position !== undefined ? ` na proposta ${position + 1}` : '';
      throw new LosError('invalid_heuristic', `Classifique zone pelo Pareto ao Cubo (${ZONES.join(', ')})${where} (${key}).`);
    }
    return fallback;
  }
  const clean = normalize(String(rawZone).trim());
  if (DISCARD_ZONES.includes(clean)) {
    throw new LosError('pareto_discard', `A candidata "${key}" foi classificada na faixa de 80% ("${rawZone}"). Descarte itens genéricos e formalize apenas ${ZONES.join(', ')}.`);
  }
  if (!ZONES.includes(clean)) {
    throw new LosError('invalid_heuristic', `zone aceita ${ZONES.join(', ')} (${key}).`);
  }
  return clean;
}

function validate_gah(rawGah, { required, allowFlagged = false }, position, key) {
  if (rawGah === undefined || rawGah === null) {
    if (!required) return null;
    const where = position !== undefined ? ` na proposta ${position + 1}` : '';
    throw new LosError('missing_gah', `Execute o Gate de Admissibilidade Heurística (gah: { ${GAH_AXES.join(', ')} })${where} (${key}).`);
  }
  if (typeof rawGah !== 'object' || Array.isArray(rawGah)) {
    throw new LosError('invalid_gah', `gah deve ser um objeto com os 4 testes (${GAH_AXES.join(', ')}) em "${key}".`);
  }
  let passes = 0;
  let flags = 0;
  let fails = 0;
  const axes = {};
  for (const axis of GAH_AXES) {
    const score = typeof rawGah[axis] === 'string' ? rawGah[axis].trim().toLowerCase() : '';
    if (!GAH_SCORES.includes(score)) {
      throw new LosError('invalid_gah', `gah.${axis} aceita ${GAH_SCORES.join(', ')} (${key}).`);
    }
    axes[axis] = score;
    if (score === 'pass') passes += 1;
    else if (score === 'flag') flags += 1;
    else fails += 1;
  }
  const verdict = fails >= 2
    ? 'reject'
    : (fails === 1 || flags >= 2)
      ? 'rewrite_required'
      : flags === 1
        ? 'admit_with_rewrite'
        : 'admit';

  let reclassify_as = null;
  if (rawGah.reclassify_as !== undefined && rawGah.reclassify_as !== null && rawGah.reclassify_as !== '') {
    const target = String(rawGah.reclassify_as).trim().toLowerCase();
    if (!RECLASSIFY_TARGETS.includes(target)) {
      throw new LosError('invalid_gah', `gah.reclassify_as aceita ${RECLASSIFY_TARGETS.join(', ')} (${key}).`);
    }
    reclassify_as = target;
  }
  const domains = Array.isArray(rawGah.domains)
    ? rawGah.domains.filter(d => typeof d === 'string' && d.trim()).map(d => d.trim()).slice(0, 6)
    : undefined;
  const opposite_valid_when = typeof rawGah.opposite_valid_when === 'string' && rawGah.opposite_valid_when.trim()
    ? rawGah.opposite_valid_when.trim()
    : undefined;
  const notes = typeof rawGah.notes === 'string' && rawGah.notes.trim()
    ? rawGah.notes.trim()
    : undefined;

  if (!allowFlagged) {
    if (verdict === 'reject') {
      const hint = reclassify_as ? ` Destino sugerido: ${reclassify_as}.` : ' Reclassifique para check (teste/lint), repo_doc, company_brain ou discard.';
      throw new LosError('gah_rejected', `Candidata "${key}" reprovou no GAH (${fails} falhas em 4 testes) e não é heurística transferível.${hint}`);
    }
    if (verdict === 'rewrite_required') {
      throw new LosError('gah_rewrite_required', `Candidata "${key}" exige reescrita no GAH (${fails} falha, ${flags} alerta(s)) antes de propor.`);
    }
  }

  return {
    ...axes,
    verdict,
    ...(domains?.length ? { domains } : {}),
    ...(opposite_valid_when ? { opposite_valid_when } : {}),
    ...(reclassify_as ? { reclassify_as } : {}),
    ...(notes ? { notes } : {}),
  };
}

function user_decision(item, key) {
  // Older imports substituted the rule itself for a missing user statement.
  return item?.speaker === 'user' && typeof item.decision_excerpt === 'string' && item.decision_excerpt.trim()
    && !(item.episode === 'import-' + key && String(item.source ?? '').startsWith('import://'));
}

function count_episodes(evidence, key) {
  const episodes = new Set();
  for (const item of evidence ?? []) {
    if (!user_decision(item, key) || typeof item.episode !== 'string') continue;
    const episode = item.episode.trim();
    if (episode) episodes.add(episode);
  }
  return episodes.size;
}

function can_promote(independent_episodes, promoted_to) {
  return Number.isSafeInteger(independent_episodes) && independent_episodes >= 3 && !promoted_to;
}

function normalize_proposal(entry, position, ctx, existingByKey) {
  const op = entry?.op || 'add';
  if (!OPS.includes(op)) throw new LosError('invalid_heuristic', `op aceita ${OPS.join(', ')}.`);
  const key = required_text(entry?.key, 'key', position);
  if (!KEY.test(key)) {
    throw new LosError('invalid_heuristic', `Chave inválida "${key}": use letras minúsculas, números, hífen ou sublinhado.`);
  }
  const existing = existingByKey.get(key);
  if (op === 'add' && existing && existing.status === 'active') {
    throw new LosError('duplicate_heuristic', `A heurística "${key}" já está ativa. Use op="refine" ou op="supersede".`);
  }
  if (['refine', 'retire'].includes(op) && !existing) {
    throw new LosError('unknown_heuristic', `A heurística "${key}" não existe para ${op}.`);
  }
  if (op === 'retire') {
    return { op, key, reason: required_text(entry?.reason, 'reason', position) };
  }
  const supersedes = op === 'supersede' ? required_text(entry?.supersedes, 'supersedes', position) : null;
  if (supersedes && (!KEY.test(supersedes) || supersedes === key)) {
    throw new LosError('invalid_heuristic', 'Informe em supersedes a chave válida da heurística substituída.');
  }

  const base = op === 'refine' ? existing : {};
  const isNewCard = op !== 'refine';
  const zone = normalize_zone(entry?.zone, { required: isNewCard, fallback: base.zone || 'impacto' }, position, key);
  const gah = validate_gah(entry?.gah, { required: isNewCard, allowFlagged: ctx.allowFlagged }, position, key) ?? base.gah ?? null;
  const cardClass = entry?.class ?? base.class;
  if (!CLASSES.includes(cardClass)) {
    throw new LosError('invalid_heuristic', `class aceita ${CLASSES.join(', ')} (${key}).`);
  }
  const declared_moments = entry?.moments ?? base.moments;
  const moments = Array.isArray(declared_moments) ? declared_moments.map(current_moment) : [];
  if (!moments.length || moments.some(m => !MOMENTS.includes(m))) {
    throw new LosError('invalid_heuristic', `moments deve conter um ou mais valores entre: ${MOMENTS.join(', ')} (${key}).`);
  }
  const title = required_text(entry?.title ?? base.title, 'title', position);
  if (op !== 'refine' || title !== base.title) clear_title(title, key);
  const scope = required_text(entry?.scope ?? base.scope, 'scope', position);
  const trigger = required_text(entry?.trigger ?? base.trigger, 'trigger', position);
  const rule = required_text(entry?.rule ?? base.rule, 'rule', position);

  // Bipolar Approval Symmetry gate: blocks one-sided rules that turn the assistant into a false-veto machine.
  const proceed_when = required_text(entry?.proceed_when ?? base.proceed_when, 'proceed_when', position);
  const preserve = required_text(entry?.preserve ?? base.preserve, 'preserve', position);
  const veto_when = required_text(entry?.veto_when ?? base.veto_when, 'veto_when', position);
  const change = required_text(entry?.change ?? base.change, 'change', position);
  if (normalize(proceed_when) === normalize(veto_when)) {
    throw new LosError('asymmetric_heuristic', `proceed_when e veto_when não podem ser idênticos em "${key}". Delimite quando aprovar e quando vetar.`);
  }

  const review_after = entry?.review_after ?? base.review_after ?? null;
  if (cardClass === 'compensation') {
    if (typeof review_after !== 'string' || !ISO_DATE.test(review_after)) {
      throw new LosError('missing_review_after', `Heurísticas class="compensation" exigem review_after no formato YYYY-MM-DD (${key}).`);
    }
  } else if (review_after !== null && (typeof review_after !== 'string' || !ISO_DATE.test(review_after))) {
    throw new LosError('invalid_heuristic', `review_after deve usar YYYY-MM-DD (${key}).`);
  }

  // null clears the saved value. An absent field keeps it.
  const given = field => (entry && Object.hasOwn(entry, field) ? entry[field] : base[field]);
  const rejected_alternative = optional_text(given('rejected_alternative'), 'rejected_alternative', key);
  const ends_when = optional_text(given('ends_when'), 'ends_when', key);
  const valid_until = given('valid_until') ?? null;
  if (entry?.valid_until && is_date(valid_until) && valid_until < local_day()) {
    throw new LosError('invalid_heuristic', `valid_until de "${key}" já passou.`);
  }
  if (valid_until !== null && !is_date(valid_until)) {
    throw new LosError('invalid_heuristic', `valid_until deve ser uma data real em YYYY-MM-DD (${key}).`);
  }

  const tension_with = entry?.tension_with ?? base.tension_with ?? [];
  if (!Array.isArray(tension_with) || tension_with.some(item => !KEY.test(item || '') || item === key)) {
    throw new LosError('invalid_heuristic', `tension_with deve listar chaves válidas distintas de "${key}".`);
  }
  const resolution = typeof (entry?.resolution ?? base.resolution) === 'string' ? (entry?.resolution ?? base.resolution).trim() : '';
  if (tension_with.length && !resolution) {
    throw new LosError('missing_tension_resolution', `Defina resolution explicando o desempate para tension_with em "${key}".`);
  }

  const newEvidence = validate_evidence(entry?.evidence, ctx, position);
  const mergedEvidence = op === 'refine' ? [...(base.evidence || []), ...newEvidence] : newEvidence;
  const uniqueEvidence = [];
  const seenSig = new Set();
  for (const ev of mergedEvidence) {
    const sig = `${ev.episode}|${ev.decision_excerpt}`;
    if (!seenSig.has(sig)) {
      seenSig.add(sig);
      uniqueEvidence.push(ev);
    }
  }
  const independent_episodes = count_episodes(uniqueEvidence, key);
  const promoted_to = typeof (entry?.promoted_to ?? base.promoted_to) === 'string' && (entry?.promoted_to ?? base.promoted_to).trim()
    ? (entry?.promoted_to ?? base.promoted_to).trim()
    : null;
  const promotion_candidate = can_promote(independent_episodes, promoted_to);
  const always_on = entry?.always_on ?? base.always_on ?? existingByKey.get(entry?.supersedes)?.always_on ?? false;
  if (typeof always_on !== 'boolean') {
    throw new LosError('invalid_heuristic', `always_on aceita true ou false (${key}).`);
  }

  return {
    op,
    key,
    ...(supersedes ? { supersedes } : {}),
    card: {
      key,
      title,
      zone,
      class: cardClass,
      moments: [...new Set(moments)],
      scope,
      trigger,
      rule,
      proceed_when,
      preserve,
      veto_when,
      change,
      anti_pattern: typeof (entry?.anti_pattern ?? base.anti_pattern) === 'string' ? (entry?.anti_pattern ?? base.anti_pattern).trim() : '',
      tension_with: [...new Set(tension_with)],
      resolution,
      calibrated_on: typeof (entry?.calibrated_on ?? base.calibrated_on) === 'string' ? (entry?.calibrated_on ?? base.calibrated_on).trim() : null,
      review_after,
      ...(rejected_alternative ? { rejected_alternative } : {}),
      ...(valid_until ? { valid_until } : {}),
      ...(ends_when ? { ends_when } : {}),
      ...(gah ? { gah } : {}),
      evidence: uniqueEvidence,
      independent_episodes,
      ...(promoted_to ? { promoted_to } : {}),
      promotion_candidate,
      ...(always_on || base.always_on !== undefined ? { always_on } : {}),
    },
  };
}

export function heuristicsBrief(env = process.env) {
  try {
    const store = readHeuristicsStore(env);
    const active = store.cards.filter(card => card.status === 'active').length;
    const pending = store.cards.filter(card => card.status === 'pending' || card.pending_proposal).length;
    if (!active && !pending) return null;
    const hint = active ? ` These are decisions this person already made. When a request leaves you a choice of approach, including advice and work without code, run node ${JSON.stringify(CLI)} heuristics index before you answer. Read the whole list, never filter it by words. Then open up to three rules with node ${JSON.stringify(CLI)} heuristics show KEY and follow the one that describes the situation. Clear tasks and simple facts need no lookup.` : '';
    return `User heuristics: ${active} active${pending ? `, ${pending} pending approval` : ''}.${hint}`;
  } catch {
    return 'User heuristics: unreadable store (run los doctor).';
  }
}

export function heuristicsStatus(env = process.env) {
  const store = readHeuristicsStore(env);
  const today = now().slice(0, 10);
  const by_class = { values: 0, domain: 0, governance: 0, compensation: 0 };
  const by_zone = { genialidade: 0, excelencia: 0, impacto: 0 };
  let active = 0;
  let pending = 0;
  let retired = 0;
  let rejected = 0;
  const expired_compensation = [];
  const flagged_false_veto = [];
  const promotion_candidates = [];
  const pending_keys = [];
  const expired = [];
  const outdated_index_titles = [];
  const provenance = { active:0, with_model:0, with_time:0, with_sources:0, complete:0 };
  let dormant = 0;

  for (const card of store.cards) {
    if (card.status === 'active') {
      active += 1;
      if (is_expired(card)) expired.push(card.key);
      if (title_outdated(card)) outdated_index_titles.push(card.key);
      const { model, generated_at, inputs } = card.provenance ?? {};
      const sourced = (inputs ?? evidence_refs(card.evidence)).some(item => item.source && item.sha256);
      provenance.active += 1;
      if (model) provenance.with_model += 1;
      if (generated_at) provenance.with_time += 1;
      if (sourced) provenance.with_sources += 1;
      if (model && generated_at && sourced) provenance.complete += 1;
      if (card.class in by_class) by_class[card.class] += 1;
      const zone = ZONES.includes(card.zone) ? card.zone : 'impacto';
      by_zone[zone] += 1;
      if (card.class === 'compensation' && card.review_after && card.review_after < today) {
        expired_compensation.push({ key: card.key, review_after: card.review_after, calibrated_on: card.calibrated_on });
      }
      const stats = card.stats || {};
      if ((stats.false_veto || 0) >= 2 || (stats.harmful || 0) > (stats.helpful || 0)) {
        flagged_false_veto.push({ key: card.key, false_veto: stats.false_veto || 0, harmful: stats.harmful || 0, helpful: stats.helpful || 0 });
      }
      const independent_episodes = count_episodes(card.evidence, card.key);
      if (can_promote(independent_episodes, card.promoted_to)) {
        promotion_candidates.push({
          key: card.key,
          title: card.title,
          zone,
          class: card.class,
          independent_episodes,
        });
      }
      if ((store.total_lookups || 0) >= 20 && !(stats.lookups > 0)) dormant += 1;
      if (card.pending_proposal) {
        pending += 1;
        const pCard = card.pending_proposal.card;
        pending_keys.push({
          key: card.key,
          op: card.pending_proposal.op,
          ...(pCard?.zone ? { zone: pCard.zone } : {}),
          ...(pCard?.gah?.verdict ? { gah_verdict: pCard.gah.verdict } : {}),
        });
      }
    } else if (card.status === 'pending') {
      pending += 1;
      pending_keys.push({
        key: card.key,
        op: card.pending_op || 'add',
        ...(card.zone ? { zone: card.zone } : {}),
        ...(card.gah?.verdict ? { gah_verdict: card.gah.verdict } : {}),
      });
    } else if (card.status === 'retired') {
      retired += 1;
    } else if (card.status === 'rejected') {
      rejected += 1;
    }
  }

  return {
    mode: active > 0 ? 'configured' : 'empty',
    total_lookups: store.total_lookups || 0,
    counts: { active, pending, retired, rejected, dormant },
    provenance,
    by_class,
    by_zone,
    pending_keys,
    promotion_candidates,
    expired,
    outdated_index_titles,
    expired_compensation,
    flagged_false_veto,
    calibration: read_calibration_summary(env),
  };
}

function checked_moment(requested) {
  const moment = current_moment(requested ?? null);
  if (moment !== null && !MOMENTS.includes(moment)) {
    throw new LosError('invalid_arguments', `--moment aceita: ${MOMENTS.join(', ')}.`);
  }
  return moment;
}

export function heuristicsContext(root, task, { moment: requested_moment = null, limit = 4, env = process.env } = {}) {
  const moment = checked_moment(requested_moment);
  if (typeof task !== 'string' || !task.trim()) {
    throw new LosError('missing_argument', 'Descreva a decisão ou situação em palavras simples.');
  }
  const maxItems = Math.max(1, Math.min(Number(limit) || 4, 5));
  const store = readHeuristicsStore(env);
  const active = in_force(store);
  if (!active.length) {
    return {
      status: 'empty',
      moment: moment || null,
      decision_rule: decision_rule(moment, false),
      note: 'Nenhuma heurística ativa do usuário. O critério abaixo é do LendárioOS.',
      items: [],
      tensions: [],
    };
  }

  const input = normalize(task.trim());
  const exact = active.find(card => card.key === input);
  const query = tokenize(input);
  // Imported associations can span different meanings of a word. Keep literal matches intact.
  const aliases = build_aliases(query, store.causal_synonyms);
  const explicit_keys = new Set(input.match(/\b[a-z0-9][a-z0-9_-]{2,63}\b/g) || []);
  const df = new Map();
  const indexed = (exact ? [exact] : active).map(card => {
    const scope = tokenize(`${card.scope} ${card.trigger}`);
    const title = tokenize(`${card.key.replace(/[-_]/g, ' ')} ${card.title}`);
    const rule = tokenize(card.rule);
    const bounds = tokenize(`${card.proceed_when} ${card.veto_when} ${card.anti_pattern || ''}`);
    const terms = new Set([...scope, ...title, ...rule, ...bounds]);
    for (const term of terms) df.set(term, (df.get(term) || 0) + 1);
    return { card, scope, title, rule, terms };
  });

  const today = now().slice(0, 10);
  const n = active.length;
  const scored = [];

  for (const { card, scope, title, rule, terms } of indexed) {
    const explicit = card === exact || explicit_keys.has(card.key);
    let score = explicit ? 20 : 0;
    let direct_match = false;
    const hits = new Set();
    for (const requested of query) {
      const term = terms.has(requested) ? requested : aliases.get(requested)?.find(peer => terms.has(peer));
      if (!term || hits.has(term)) continue;
      hits.add(term);
      const direct = term === requested;
      if ((direct || query.size === 1) && (scope.has(term) || title.has(term) || rule.has(term))) direct_match = true;
      const weight = !direct ? 1.7 : scope.has(term) ? 2.8 : title.has(term) ? 2.3 : 1.2;
      score += weight * Math.log(1 + n / df.get(term));
    }
    // A broad word like "contract" needs a second signal in a longer request.
    if (!explicit && (!direct_match || (hits.size < 2 && query.size > 1))) continue;

    if (moment) {
      if (card.moments?.some(name => current_moment(name) === moment)) score *= 1.25;
      else if (!['values', 'governance'].includes(card.class)) score *= 0.72;
    }
    score *= ZONE_WEIGHTS[card.zone] || 1;

    const stats = card.stats || {};
    const warnings = [];
    if ((stats.helpful || 0) > (stats.harmful || 0)) {
      score *= 1 + 0.08 * Math.log1p(stats.helpful - (stats.harmful || 0));
    }
    if ((stats.false_veto || 0) >= 2 || (stats.harmful || 0) > (stats.helpful || 0)) {
      score *= 0.65;
      warnings.push('high_false_veto_history: verify scope and proceed_when carefully');
    }
    if (card.class === 'compensation' && card.review_after && card.review_after < today) {
      score *= 0.5;
      warnings.push(`compensation_review_overdue:${card.review_after}`);
    }

    if (score >= 1.6) scored.push({ score, card, warnings });
  }

  scored.sort((a, b) => b.score - a.score || a.card.key.localeCompare(b.card.key));
  const top = scored.slice(0, maxItems);
  const selectedKeys = top.map(entry => entry.card.key);

  // MECH-0 zero-token passive usage telemetry.
  update_store(env, current => {
    current.total_lookups = (current.total_lookups || 0) + 1;
    if (selectedKeys.length) {
      const hitSet = new Set(selectedKeys);
      const stamp = now();
      for (const card of current.cards) {
        if (hitSet.has(card.key)) {
          card.stats = card.stats || { lookups: 0, helpful: 0, harmful: 0, false_veto: 0, last_used_at: null };
          card.stats.lookups = (card.stats.lookups || 0) + 1;
          card.stats.last_used_at = stamp;
        }
      }
    }
  });
  append_telemetry(env, {
    ts: now(),
    event: 'context_lookup',
    repo: root ? sha256(root).slice(0, 12) : null,
    moment: moment || null,
    query_sha256: sha256(task.trim()).slice(0, 16),
    matched: selectedKeys,
  });

  if (!top.length) {
    return {
      status: 'no_match',
      moment: moment || null,
      decision_rule: decision_rule(moment, false),
      note: 'Nenhuma heurística casou com essas palavras. Isso não é veto. Se a escolha muda o resultado, leia os títulos com los heuristics index.',
      items: [],
      tensions: [],
    };
  }

  const activeByKey = new Map(active.map(card => [card.key, card]));
  const tensions = [];
  const seenPairs = new Set();
  for (const { card } of top) {
    for (const otherKey of card.tension_with || []) {
      const pair = [card.key, otherKey].sort().join('<->');
      if (seenPairs.has(pair)) continue;
      seenPairs.add(pair);
      const other = activeByKey.get(otherKey);
      tensions.push({
        between: [card.key, otherKey],
        other_title: other?.title ?? null,
        resolution: card.resolution || other?.resolution || null,
      });
    }
  }

  return {
    status: 'matched',
    moment: moment || null,
    decision_rule: decision_rule(moment, true),
    items: top.map(({ score, card, warnings }) => ({
      key: card.key,
      title: card.title,
      zone: ZONES.includes(card.zone) ? card.zone : 'impacto',
      class: card.class,
      scope: card.scope,
      ...(card.trigger && card.trigger !== card.scope ? { trigger: card.trigger } : {}),
      rule: card.rule,
      ...(card.proceed_when && !is_synthetic_proceed(card.proceed_when) ? { proceed_when: card.proceed_when } : {}),
      ...(card.preserve && card.preserve !== DEFAULT_PRESERVE ? { preserve: card.preserve } : {}),
      veto_when: card.veto_when,
      ...(card.change && card.change !== card.rule ? { change: card.change } : {}),
      ...(card.anti_pattern && card.anti_pattern !== card.veto_when ? { anti_pattern: card.anti_pattern } : {}),
      ...(card.tension_with?.length ? { tension_with: card.tension_with, resolution: card.resolution } : {}),
      ...(can_promote(count_episodes(card.evidence, card.key), card.promoted_to) ? { promotion_candidate: true } : {}),
      ...(warnings.length ? { warnings } : {}),
      score: Number(score.toFixed(3)),
    })),
    tensions,
  };
}

function decision_rule(moment, personal) {
  const criteria = [
    'Recover the goal, constraints and granted scope from the original request and later corrections. Ignore option order and recommendation labels.',
    'A recommendation grants no permission. First decide what the owner should approve, including necessary work beyond the easiest step. Then name exactly what can run now and what must wait.',
    'Never ask what evidence settles. After a rejection, drop the method and verify a compliant alternative within scope. Respect a stop request.',
  ];
  if (moment === 'spec' || moment === 'review') {
    criteria.push('Compare the delivered result against the actual acceptance criterion. Count the manual work, duplicate ownership and missing proof left for the user. Prefer the option that completes the useful workflow. Use simplicity to break ties between equivalent results. Do not redefine success.');
  }
  if (moment === 'spec' || moment === 'debug') {
    criteria.push('When a safeguard blocks legitimate work, first adapt what you control to fit it, then prove it still blocks a forbidden case. Reopen a costly exception even if previously approved. Keep the protection intact.');
  }
  if (moment === 'plan' || moment === 'build') {
    criteria.push('Plan through real use and representative verification. If the evidence contradicts a live result, correct the source and dependent outputs with a trace. Preserve historical records, concurrent work and working contracts. Stage execution when necessary without shrinking the goal.');
  }
  if (moment === 'learn') {
    criteria.push('A selection records a choice. Treat any inferred reason as a hypothesis. Check the surrounding user statements and a contrary case before generalizing.');
  }
  if (personal) criteria.push('Apply relevant active heuristics in scope and cite [HEU:<key>].');
  return criteria.join(' ');
}

const DEFAULT_PRESERVE = 'Approved user scope and working behaviour outside the targeted boundary.';
const is_synthetic_veto = card => card.veto_when?.startsWith(`Proposal inside scope (${card.scope}) violates: `);
const is_synthetic_proceed = value => typeof value === 'string' && value.startsWith('Proceed directly when the proposal already satisfies "');

// The model picks by reading titles. Word matching missed most rules that a reader of the same list found.
export function heuristicsIndex({ moment: requested_moment = null, env = process.env } = {}) {
  const moment = checked_moment(requested_moment);
  const cards = in_force(readHeuristicsStore(env)).sort((a, b) => a.key.localeCompare(b.key));
  if (!cards.length) return `Nenhuma decisão guardada. Siga sem regra.\n${decision_rule(moment, false)}`;
  return [
    `${cards.length} decisions of this person, with key and title. Read the whole list, never filter it by words. Match the situation in the person's own words, then open up to three with los heuristics show KEY. Choose the titles that name this situation before broad ones.`,
    'A rule settles a choice only when it describes this situation. If it is only similar, say so and treat it as a new choice. If none changes the decision, go on without a rule.',
    ...cards.map(card => `${card.key} | ${index_label(card)}`),
    decision_rule(moment, false),
    'Next: when a title describes this request, run show for it before you reply, even if a file, an access or an answer is still missing.',
  ].join('\n');
}

export function showHeuristics(root, keys, { env = process.env } = {}) {
  const wanted = [...new Set(keys.map(key => String(key).trim().toLowerCase()))].filter(Boolean);
  if (!wanted.length) throw new LosError('missing_argument', 'Informe de uma a três chaves.', 'los heuristics index');
  if (wanted.length > 3) throw new LosError('invalid_arguments', 'Abra no máximo três regras por vez.', 'Escolha pelos títulos as que descrevem a situação.');
  const active = new Map(readHeuristicsStore(env).cards.filter(card => card.status === 'active').map(card => [card.key, card]));
  const unknown = wanted.filter(key => !active.has(key));
  if (unknown.length) throw new LosError('unknown_heuristic', `Heurística não encontrada em vigor: ${unknown.join(', ')}.`, 'los heuristics index');
  const items = wanted.map(key => {
    const card = active.get(key);
    const spoken = (card.evidence ?? []).filter(item => item.speaker === 'user' && item.decision_excerpt);
    const reasons = spoken.filter(item => item.reason_kind === 'declared' && item.reason_excerpt).map(item => item.reason_excerpt);
    const rejected = card.rejected_alternative || card.anti_pattern;
    return {
      key,
      title: index_label(card),
      situation: card.trigger && card.trigger !== card.scope ? `${card.trigger} (${card.scope})` : card.scope,
      choice: card.rule,
      ...(reasons.length ? { reason: [...new Set(reasons)].join(' ') } : {}),
      ...(card.proceed_when && !is_synthetic_proceed(card.proceed_when) ? { exception: card.proceed_when } : {}),
      ...(rejected ? { rejected } : {}),
      ...(card.veto_when && card.veto_when !== rejected && !is_synthetic_veto(card) ? { veto_when: card.veto_when } : {}),
      ...(card.preserve && card.preserve !== DEFAULT_PRESERVE ? { preserve: card.preserve } : {}),
      ...(card.tension_with?.length ? { tension_with: card.tension_with, resolution: card.resolution } : {}),
      ...(spoken.length ? { said: [...new Set(spoken.map(item => item.decision_excerpt))] } : {}),
      ...(card.valid_until ? { valid_until: card.valid_until } : {}),
      ...(card.ends_when ? { ends_when: card.ends_when } : {}),
      ...(is_expired(card) ? { expired: true } : {}),
    };
  });
  update_store(env, current => {
    current.total_lookups = (current.total_lookups || 0) + 1;
    for (const card of current.cards.filter(item => wanted.includes(item.key))) {
      card.stats = { lookups: 0, helpful: 0, harmful: 0, false_veto: 0, ...card.stats, last_used_at: now() };
      card.stats.lookups += 1;
    }
  });
  append_telemetry(env, { ts: now(), event: 'show', repo: root ? sha256(root).slice(0, 12) : null, matched: wanted });
  return { items, use: 'Follow a rule only if it describes this situation, then name the decision in one plain sentence. Ask once, with a recommendation, about a new choice of taste, business or risk.' };
}

// Index titles live beside the rule: refining an imported card would stop its sync.
export function setIndexTitles(file, { dryRun = false, confirm, by, statement, env = process.env } = {}) {
  if (dryRun && confirm !== undefined) throw new LosError('conflicting_arguments', 'Use --dry-run ou --confirm, um de cada vez.');
  if (confirm !== undefined && !(by && statement)) throw new LosError('missing_argument', 'Informe --by e --statement com as palavras de quem aprovou os títulos.');
  if (!file) throw new LosError('missing_argument', 'Informe o arquivo JSON com {"chave": "título"}.');
  const target = expand(file);
  if (!existsSync(target)) throw new LosError('missing_source', `Arquivo não encontrado: ${file}.`);
  if (lstatSync(target).isSymbolicLink()) throw new LosError('unsafe_path', `Link simbólico não permitido em ${file}.`);
  const entries = readJson(target, null);
  if (!entries || typeof entries !== 'object' || Array.isArray(entries) || !Object.keys(entries).length) {
    throw new LosError('invalid_heuristic', 'Use um objeto JSON com {"chave": "título"}.');
  }
  const preview_of = store => {
    const active = new Map(store.cards.filter(card => card.status === 'active').map(card => [card.key, card]));
    const titles = Object.entries(entries).map(([key, value]) => {
      if (!active.has(key)) throw new LosError('unknown_heuristic', `Heurística "${key}" não encontrada em vigor.`);
      return { key, current: index_label(active.get(key)), index_title: clear_title(required_text(value, `título de ${key}`), key) };
    });
    return { titles, confirmation: sha256(JSON.stringify(titles.map(item => [item, rule_sha256(active.get(item.key))]))) };
  };
  if (confirm === undefined) return { saved: false, ...preview_of(readHeuristicsStore(env)) };
  const approval = { by: required_text(by, '--by'), statement: required_text(statement, '--statement'), at: now(), identity: 'declared' };
  return update_store(env, current => {
    const { titles, confirmation } = preview_of(current);
    if (confirm !== confirmation) throw new LosError('stale_preview', 'As regras ou os títulos mudaram desde a prévia.', `los heuristics titles "${file}" --dry-run`);
    const chosen = new Map(titles.map(item => [item.key, item.index_title]));
    for (const card of current.cards.filter(item => chosen.has(item.key))) {
      Object.assign(card, { index_title: chosen.get(card.key), index_title_source: rule_sha256(card), index_title_approval: approval });
    }
    return { saved: true, count: titles.length };
  });
}

const drop_index_title = card => { for (const field of ['index_title', 'index_title_source', 'index_title_approval']) delete card[field]; };

export function heuristicsOverlap(candidateText, { limit = 5, env = process.env } = {}) {
  if (typeof candidateText !== 'string' || !candidateText.trim()) {
    throw new LosError('missing_argument', 'Descreva o título, gatilho ou regra da heurística candidata.');
  }
  const maxItems = Math.max(1, Math.min(Number(limit) || 5, 10));
  const store = readHeuristicsStore(env);
  const pool = store.cards.filter(card => card.status === 'active' || card.status === 'pending');
  if (!pool.length) {
    return { status: 'distinct', recommended_action: 'add', matches: [] };
  }

  const input = normalize(candidateText.trim());
  const query = tokenize(input);
  const aliases = build_aliases(query, store.causal_synonyms);
  const explicit_keys = new Set(input.match(/\b[a-z0-9][a-z0-9_-]{2,63}\b/g) || []);
  const matches = [];

  for (const card of pool) {
    const view = card.pending_proposal?.card || card;
    const coreTokens = tokenize(`${card.key.replace(/[-_]/g, ' ')} ${view.title} ${view.scope} ${view.trigger}`);
    const ruleTokens = tokenize(`${view.rule} ${view.proceed_when || ''} ${view.veto_when || ''}`);
    const allTokens = new Set([...coreTokens, ...ruleTokens]);
    if (!allTokens.size) continue;

    const shared = [];
    let coreHits = 0;
    for (const requested of query) {
      const term = allTokens.has(requested) ? requested : aliases.get(requested)?.find(peer => allTokens.has(peer));
      if (!term || shared.includes(term)) continue;
      shared.push(term);
      if (coreTokens.has(term)) coreHits += 1;
    }

    const explicit = explicit_keys.has(card.key);
    if (!explicit && (shared.length === 0 || (query.size > 1 && shared.length < 2))) continue;

    const queryCoverage = query.size ? shared.length / query.size : 0;
    const coreCoverage = coreTokens.size ? coreHits / Math.min(Math.max(query.size, 1), coreTokens.size) : 0;
    const coreUnion = new Set([...query, ...coreTokens]).size || 1;
    const coreJaccard = coreHits / coreUnion;
    const multiConceptBonus = coreHits >= 4 ? 0.08 : 0;
    const similarity = Math.min(1, Number((explicit ? 1 : 0.5 * queryCoverage + 0.35 * coreCoverage + 0.15 * coreJaccard + multiConceptBonus).toFixed(3)));
    if (!explicit && similarity < 0.25) continue;

    const independent_episodes = count_episodes(view.evidence, card.key);
    const promoted_to = view.promoted_to || card.promoted_to || null;
    matches.push({
      key: card.key,
      status: card.status,
      zone: ZONES.includes(view.zone) ? view.zone : 'impacto',
      title: view.title,
      scope: view.scope,
      rule: view.rule,
      independent_episodes,
      promotion_candidate: can_promote(independent_episodes, promoted_to),
      similarity,
      shared_concepts: shared.slice(0, 10),
      suggested_op: similarity >= 0.55 ? 'refine' : 'check_tension_or_refine',
    });
  }

  matches.sort((a, b) => b.similarity - a.similarity || a.key.localeCompare(b.key));
  const top = matches.slice(0, maxItems);
  const topSim = top[0]?.similarity ?? 0;
  return {
    status: top.length ? 'overlap_found' : 'distinct',
    recommended_action: topSim >= 0.55 ? 'refine' : top.length ? 'review_overlap' : 'add',
    matches: top,
  };
}

function inspect_work_eligibility(root, slug) {
  const state = readWork(root, slug);
  const specPath = workDir(root, slug, 'spec.md');
  const specText = existsSync(specPath) ? readFileSync(specPath, 'utf8') : '';
  const spec_filled = Boolean(specText.trim()) && !specText.includes('[[fill:');
  const bodyLines = specText
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(l => l && !l.startsWith('#') && !l.startsWith('[[fill:'));

  const decisionsMatch = specText.match(/^##\s+(?:Decisões|Decisions)\s*\n([\s\S]*?)(?=^##\s+|(?![\s\S]))/im);
  const decisionsBody = decisionsMatch ? decisionsMatch[1].replace(/\[\[fill:[\s\S]*?\]\]/g, '').trim() : '';
  const has_decisions_section = decisionsBody.length >= 20;
  const has_tradeoff_markers = /\b(descartad|rejeitad|alternativa|instead of|em vez de|sem criar|rejected|trade-?off|fronteira|limite)\b/i.test(specText);
  const has_approval = Boolean(state.approval?.statement && state.approval.statement.trim());

  const reviewsDir = workDir(root, slug, 'reviews');
  const reviewFiles = existsSync(reviewsDir)
    ? readdirSync(reviewsDir).filter(f => f.endsWith('.md')).sort().map(f => `reviews/${f}`)
    : [];
  const review_rounds = Array.isArray(state.reviews) ? state.reviews.length : 0;
  const review_changes = Array.isArray(state.reviews) ? state.reviews.filter(r => r?.verdict === 'changes').length : 0;
  const verifications = Array.isArray(state.verifications) ? state.verifications : [];
  const red_green_cycle = verifications.some(v => v && !v.passed) && verifications.some(v => v && v.passed);

  const outcomePath = workDir(root, slug, 'outcome.md');
  const has_outcome = existsSync(outcomePath) && Boolean(readFileSync(outcomePath, 'utf8').trim());
  const already_extracted = existsSync(workDir(root, slug, 'heuristics.json'));

  const sources = [
    ...(existsSync(specPath) ? ['spec.md'] : []),
    ...(has_approval ? ['approval'] : []),
    ...reviewFiles,
    ...(has_outcome ? ['outcome.md'] : []),
  ];

  const decision_signals = [
    ...(has_decisions_section ? ['spec_decisions_section'] : []),
    ...(spec_filled && has_tradeoff_markers ? ['spec_tradeoff_markers'] : []),
    ...(has_approval ? ['human_approval_statement'] : []),
    ...(review_changes > 0 ? ['review_requested_changes'] : []),
    ...(red_green_cycle ? ['red_green_failure_cycle'] : []),
    ...(has_outcome ? ['measured_outcome'] : []),
  ];

  const reasons = [];
  if (!spec_filled) reasons.push('unfilled_spec');
  if (bodyLines.length < 2) reasons.push('thin_spec');
  if (!decision_signals.length) reasons.push('no_decision_signals');

  return {
    slug,
    status: state.status,
    route: state.route,
    eligible: spec_filled && bodyLines.length >= 2 && decision_signals.length > 0,
    already_extracted,
    signals: {
      spec_filled,
      has_decisions_section,
      has_tradeoff_markers,
      has_approval,
      review_rounds,
      review_changes,
      red_green_cycle,
      has_outcome,
      decision_signal_count: decision_signals.length,
    },
    decision_signals,
    reasons,
    sources,
  };
}

function inspect_git_session(root, sinceHours) {
  const mechanicalRe = /(chore\(outputs\)|score[_.-]?card|baseline|metrics\.jsonl)/i;
  const decisionCommitRe = /^(feat|fix|refactor|perf|arch)(\([^)]+\))?!?:/i;
  const ignoredFileRe = /^(\.lendario-os\/|outputs\/|docs\/sessions\/|.*\.jsonl$|.*score_card\.yaml$)/;

  let logRaw = '';
  try {
    logRaw = execFileSync('git', ['log', `--since=${sinceHours} hours ago`, '--format=%H%x09%at%x09%s'], {
      cwd: root,
      env: project_environment(),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return {
      total_commits: 0,
      substantive_commits: 0,
      mechanical_commits: 0,
      mechanical_ratio: 0,
      duration_minutes: 0,
      code_files: 0,
      eligible: false,
      reasons: ['no_git_history'],
    };
  }

  const commits = logRaw ? logRaw.split(/\r?\n/).filter(Boolean).map(line => {
    const [hash, ts, subject = ''] = line.split('\t');
    return { hash, ts: Number(ts) || 0, subject };
  }) : [];

  const total_commits = commits.length;
  const mechanical_commits = commits.filter(c => mechanicalRe.test(c.subject)).length;
  const substantive_commits = commits.filter(c => !mechanicalRe.test(c.subject) && decisionCommitRe.test(c.subject)).length;
  const timestamps = commits.map(c => c.ts).filter(Boolean);
  const duration_minutes = timestamps.length >= 2
    ? Math.max(0, Math.round((Math.max(...timestamps) - Math.min(...timestamps)) / 60))
    : 0;
  const mechanical_ratio = total_commits ? Number((mechanical_commits / total_commits).toFixed(2)) : 0;

  const touched = new Set();
  try {
    if (total_commits > 0) {
      const names = execFileSync('git', ['log', `--since=${sinceHours} hours ago`, '--name-only', '--format='], {
        cwd: root,
        env: project_environment(),
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).split(/\r?\n/).map(s => s.trim()).filter(Boolean);
      for (const f of names) if (!ignoredFileRe.test(f)) touched.add(f);
    }
    const dirty = execFileSync('git', ['status', '--porcelain'], {
      cwd: root,
      env: project_environment(),
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).split(/\r?\n/).filter(Boolean).map(line => line.slice(3).trim());
    for (const f of dirty) if (f && !ignoredFileRe.test(f)) touched.add(f);
  } catch {}

  const code_files = touched.size;
  const reasons = [];
  if (total_commits === 0) reasons.push('no_recent_commits');
  if (mechanical_ratio > 0.7) reasons.push('mechanical_commits_gt_70pct');
  if (substantive_commits < 2) reasons.push('fewer_than_2_decision_commits');
  if (duration_minutes < 20 && substantive_commits < 3) reasons.push('duration_below_20m');
  if (code_files < 3) reasons.push('fewer_than_3_code_files');

  const eligible = total_commits > 0 &&
    mechanical_ratio <= 0.7 &&
    substantive_commits >= 2 &&
    code_files >= 3 &&
    (duration_minutes >= 20 || substantive_commits >= 3);

  return {
    since_hours: sinceHours,
    total_commits,
    substantive_commits,
    mechanical_commits,
    mechanical_ratio,
    duration_minutes,
    code_files,
    decision_commits: commits
      .filter(c => !mechanicalRe.test(c.subject) && decisionCommitRe.test(c.subject))
      .slice(0, 10)
      .map(c => `${c.hash.slice(0, 7)} ${c.subject}`),
    eligible,
    reasons,
  };
}

export function heuristicsScan(root, slug = null, { sinceHours = 6 } = {}) {
  const hours = Number(sinceHours);
  if (!Number.isFinite(hours) || hours <= 0 || hours > 720) {
    throw new LosError('invalid_arguments', 'Informe --since em horas entre 1 e 720.');
  }
  if (slug) {
    const workItem = inspect_work_eligibility(root, slug);
    return {
      mode: 'work',
      eligible: workItem.eligible,
      work: workItem,
      next: workItem.eligible
        ? 'Leia as fontes listadas em work.sources, aplique CDM + GAH (4 testes) + Pareto ao Cubo e cheque los heuristics overlap antes de propor.'
        : 'Entrega rasa ou sem decisões registradas: diga à pessoa que não há heurística durável para extrair.',
    };
  }

  const workItems = existsSync(path.join(root, STATE_DIR))
    ? listWork(root).map(itemSlug => {
        try { return inspect_work_eligibility(root, itemSlug); } catch { return null; }
      }).filter(Boolean)
    : [];
  const pendingExtraction = workItems.filter(w => w.eligible && !w.already_extracted);
  const gitSession = inspect_git_session(root, hours);
  const eligible = pendingExtraction.length > 0 || gitSession.eligible;

  return {
    mode: 'session',
    eligible,
    eligible_work_slugs: pendingExtraction.map(w => w.slug),
    work_items: workItems,
    git_session: gitSession,
    reasons: eligible ? [] : [...new Set([...(pendingExtraction.length ? [] : ['no_unextracted_eligible_work']), ...gitSession.reasons])],
    next: eligible
      ? 'Sessão elegível: peça confirmação ou extraia apenas decisões atribuídas ao usuário passando pelo GAH e los heuristics overlap.'
      : 'Sessão mecânica ou rasa: pule a extração de heurísticas.',
  };
}

export function heuristic_provenance(key, env = process.env) {
  const card = readHeuristicsStore(env).cards.find(item => item.key === key);
  if (!card) throw new LosError('unknown_heuristic', `Heurística "${key}" não encontrada.`);
  const current = card.provenance ?? { ...external_origin(null), kind: 'legacy',
    first_recorded_at: card.created_at ?? null, inputs: evidence_refs(card.evidence) };
  return { key, status: card.status, current, pending: card.pending_proposal?.provenance ?? null,
    history: (card.history ?? []).flatMap(entry => entry.provenance ?
      [{ ...entry.provenance, event:entry.event ?? 'superseded', event_at:entry.at, by:entry.by ?? entry.prev_approval?.by ?? null }] : []),
    rejection:card.rejection ? { by:card.rejection.by, at:card.rejection.at } : null,
    approval: card.approval ? { by: card.approval.by, at: card.approval.at } : null };
}

export function proposeHeuristics(root, slug, { model, harness, fromFile, dryRun = false, allowFlagged = false, session = null, confirm, env = process.env } = {}) {
  if (dryRun && confirm !== undefined) {
    throw new LosError('conflicting_arguments', 'Use --dry-run ou --confirm, um de cada vez.');
  }
  if (slug && fromFile) {
    throw new LosError('conflicting_arguments', 'Informe o SLUG da entrega ou --from FILE, um de cada vez.');
  }
  let entries;
  let baseDir = root;
  let approvalText = null;
  if (fromFile) {
    const target = expand(fromFile);
    if (!existsSync(target)) throw new LosError('missing_source', `Arquivo de propostas não encontrado: ${fromFile}.`);
    if (lstatSync(target).isSymbolicLink()) throw new LosError('unsafe_path', `Link simbólico não permitido em ${fromFile}.`);
    entries = readJson(target, null);
    baseDir = path.dirname(realpathSync(target));
  } else {
    if (!slug) throw new LosError('missing_argument', 'Informe o SLUG da entrega ou --from FILE.');
    const state = readWork(root, slug);
    approvalText = state.approval?.statement ?? null;
    entries = readJson(workDir(root, slug, 'heuristics.json'), null);
  }

  if (!Array.isArray(entries) || !entries.length) {
    throw new LosError('no_heuristics', 'Nenhuma proposta encontrada.', slug ? `Preencha .lendario-os/work/${slug}/heuristics.json.` : 'Forneça uma lista JSON de propostas.');
  }
  if (entries.length > 100) {
    throw new LosError('invalid_heuristic', 'Envie até 100 propostas de heurísticas por lote.');
  }

  const store = readHeuristicsStore(env);
  const existingByKey = new Map(store.cards.map(card => [card.key, card]));
  const batchKeys = new Set();
  const sessionId = (typeof session === 'string' && session.trim())
    ? session.trim()
    : slug || (fromFile ? path.basename(fromFile, path.extname(fromFile)) : now().slice(0, 10));
  const proposals = entries.map((entry, idx) => {
    const normalized = normalize_proposal(entry, idx, { root, slug, baseDir, approvalText, allowFlagged }, existingByKey);
    if (batchKeys.has(normalized.key)) {
      throw new LosError('invalid_heuristic', `Chave repetida no mesmo lote: "${normalized.key}".`);
    }
    batchKeys.add(normalized.key);
    return normalized;
  });

  const gah_warnings = proposals
    .filter(item => item.card?.gah && item.card.gah.verdict !== 'admit')
    .map(item => ({ key: item.key, verdict: item.card.gah.verdict }));
  const author = authorship(root, { model, harness }, env);
  const basis = { source: slug ? `lendario-os://work/${slug}/heuristics.json` : path.basename(fromFile),
    normalized_sha256: sha256(JSON.stringify(entries)), session_label_sha256: sha256(sessionId) };
  const confirmation = sha256(JSON.stringify([proposals, basis, identity_of(author)]));
  if (confirm === undefined) {
    return {
      saved: false,
      pending_human_approval: true,
      confirmation,
      count: proposals.length,
      extractor: identity_of(author),
      ...(gah_warnings.length ? { gah_warnings } : {}),
      proposals,
    };
  }
  if (confirm !== confirmation) {
    throw new LosError('stale_preview', 'As propostas mudaram desde a prévia.', slug ? `los heuristics propose ${slug} --dry-run` : `los heuristics propose --from ${fromFile} --dry-run`);
  }

  update_store(env, current => {
    const byKey = new Map(current.cards.map(card => [card.key, card]));
    const stamp = now();
    for (const item of proposals) {
      const prev = byKey.get(item.key);
      const provenance = { ...author, kind: item.op, generated_at: stamp, recorded_at:stamp, time_source:'recorded',
        proposal: basis, content_sha256: sha256(JSON.stringify(item.card ?? item)),
        previous_sha256: (item.supersedes ? byKey.get(item.supersedes) : prev)?.provenance?.content_sha256 ?? null,
        inputs: evidence_refs(item.card?.evidence ?? prev?.evidence) };
      if (item.card) item.card.provenance = provenance;
      if (item.op === 'add' || (item.op === 'supersede' && !prev)) {
        const record = {
          ...item.card,
          status: 'pending',
          pending_op: item.op,
          pending_session: sessionId,
          ...(item.supersedes ? { supersedes: item.supersedes } : {}),
          approval: null,
          rejection: null,
          stats: prev?.stats ?? { lookups: 0, helpful: 0, harmful: 0, false_veto: 0, last_used_at: null },
          history: prev?.provenance ? [...prev.history ?? [], { at: stamp, event: 'replaced', provenance: prev.provenance }] : prev?.history ?? [],
          created_at: prev?.created_at ?? stamp,
          updated_at: stamp,
        };
        // A new proposal never inherits the standing status of an earlier card.
        if (prev && item.card.always_on === undefined) delete prev.always_on;
        if (prev) for (const field of ['rejected_alternative', 'valid_until', 'ends_when']) delete prev[field];
        if (prev) drop_index_title(prev);
        if (prev) Object.assign(prev, record);
        else current.cards.push(record);
      } else if (item.op === 'refine' || item.op === 'supersede') {
        prev.pending_proposal = {
          op: item.op,
          session: sessionId,
          ...(item.supersedes ? { supersedes: item.supersedes } : {}),
          card: item.card,
          provenance,
          proposed_at: stamp,
        };
        prev.updated_at = stamp;
      } else if (item.op === 'retire') {
        prev.pending_proposal = { op: 'retire', session: sessionId, reason: item.reason, provenance, proposed_at: stamp };
        prev.updated_at = stamp;
      }
    }
  });

  return {
    saved: true,
    pending_human_approval: true,
    count: proposals.length,
    keys: proposals.map(item => item.key),
    ...(gah_warnings.length ? { gah_warnings } : {}),
    next: 'Use los heuristics approve <key> --by "<nome>" --statement "<palavras>" ou los heuristics reject <key> --by "<nome>" --reason "<motivo>".',
  };
}

export function approveHeuristic(key, { by, statement, env = process.env } = {}) {
  if (!KEY.test(key || '')) throw new LosError('invalid_heuristic', 'Informe uma chave válida para aprovar.');
  const approver = required_text(by, '--by');
  const words = required_text(statement, '--statement');
  let calibrationEntry = null;

  const result = update_store(env, current => {
    const card = current.cards.find(item => item.key === key);
    if (!card) throw new LosError('unknown_heuristic', `Heurística "${key}" não encontrada.`);
    if (card.status !== 'pending' && !card.pending_proposal) {
      throw new LosError('nothing_pending', `A heurística "${key}" não possui proposta pendente.`);
    }
    const stamp = now();
    let supersedesKey = card.supersedes || null;
    const evaluatedGah = card.pending_proposal?.card?.gah || (card.status === 'pending' ? card.gah : null) || null;
    const evaluatedOp = card.pending_proposal?.op || card.pending_op || 'add';
    const evaluatedSession = card.pending_proposal?.session || card.pending_session || stamp.slice(0, 10);

    if (card.pending_proposal) {
      const pending = card.pending_proposal;
      const snapshot = {
        at: stamp,
        prev_status: card.status,
        prev_rule: card.rule,
        prev_approval: card.approval,
        provenance: pending.op === 'retire' ? pending.provenance : card.provenance,
      };
      card.history = [...(card.history || []), snapshot];
      if (pending.op === 'retire') {
        delete card.pending_proposal;
        card.status = 'retired';
        card.retired_reason = pending.reason;
        card.approval = { by: approver, statement: words, op: 'retire', at: stamp, identity: 'declared' };
        card.updated_at = stamp;
        return { key: card.key, status: card.status, approval: card.approval };
      }
      supersedesKey = pending.supersedes || null;
      if (pending.card.title !== card.title) drop_index_title(card);
      for (const field of ['rejected_alternative', 'valid_until', 'ends_when']) delete card[field];
      Object.assign(card, pending.card);
      delete card.pending_proposal;
      card.status = 'active';
    } else {
      card.status = 'active';
      delete card.pending_op;
      delete card.pending_session;
    }

    if (supersedesKey) {
      const old = current.cards.find(item => item.key === supersedesKey);
      if (old && old.status !== 'retired') {
        old.status = 'retired';
        old.superseded_by = card.key;
        old.updated_at = stamp;
      }
    }

    card.independent_episodes = count_episodes(card.evidence, card.key);
    card.promotion_candidate = can_promote(card.independent_episodes, card.promoted_to);
    card.approval = {
      by: approver,
      statement: words,
      card_sha256: sha256(JSON.stringify([card.key, card.rule, card.proceed_when, card.veto_when, card.scope])),
      at: stamp,
      identity: 'declared',
    };
    card.updated_at = stamp;
    if (evaluatedGah?.verdict) {
      calibrationEntry = {
        ts: stamp,
        session: evaluatedSession,
        key: card.key,
        op: evaluatedOp,
        zone: card.zone || 'impacto',
        gah_verdict: evaluatedGah.verdict,
        gah: {
          vocabulary_strip: evaluatedGah.vocabulary_strip,
          cross_domain: evaluatedGah.cross_domain,
          other_human: evaluatedGah.other_human,
          anti_test: evaluatedGah.anti_test,
        },
        operator_decision: 'approved',
        reclassify_as: null,
        matches: ['admit', 'admit_with_rewrite'].includes(evaluatedGah.verdict),
        by: approver,
      };
    }
    return {
      key: card.key,
      status: card.status,
      zone: card.zone || 'impacto',
      independent_episodes: card.independent_episodes,
      promotion_candidate: card.promotion_candidate,
      approval: card.approval,
    };
  });

  if (calibrationEntry) append_calibration(env, calibrationEntry);
  return result;
}

export function rejectHeuristic(key, { by, reason, reclassify = null, env = process.env } = {}) {
  if (!KEY.test(key || '')) throw new LosError('invalid_heuristic', 'Informe uma chave válida para rejeitar.');
  const reviewer = required_text(by, '--by');
  const words = required_text(reason, '--reason');
  let reclassify_as = null;
  if (reclassify !== null && reclassify !== undefined && reclassify !== '') {
    const clean = String(reclassify).trim().toLowerCase();
    if (!RECLASSIFY_TARGETS.includes(clean)) {
      throw new LosError('invalid_arguments', `--reclassify aceita: ${RECLASSIFY_TARGETS.join(', ')}.`);
    }
    reclassify_as = clean;
  }

  let calibrationEntry = null;
  const result = update_store(env, current => {
    const card = current.cards.find(item => item.key === key);
    if (!card) throw new LosError('unknown_heuristic', `Heurística "${key}" não encontrada.`);
    if (card.status !== 'pending' && !card.pending_proposal) {
      throw new LosError('nothing_pending', `A heurística "${key}" não possui proposta pendente para rejeitar.`);
    }
    const stamp = now();
    const evaluatedGah = card.pending_proposal?.card?.gah || (card.status === 'pending' ? card.gah : null) || null;
    const evaluatedOp = card.pending_proposal?.op || card.pending_op || 'add';
    const evaluatedZone = card.pending_proposal?.card?.zone || card.zone || 'impacto';
    const evaluatedSession = card.pending_proposal?.session || card.pending_session || stamp.slice(0, 10);
    const rejection = {
      by: reviewer,
      reason: words,
      op: evaluatedOp,
      ...(reclassify_as ? { reclassify_as } : {}),
      at: stamp,
      identity: 'declared',
    };

    if (card.pending_proposal) {
      card.history = [...(card.history || []), { at: stamp, event: 'rejected_proposal', ...rejection, provenance: card.pending_proposal.provenance }];
      delete card.pending_proposal;
      card.updated_at = stamp;
    } else {
      card.status = 'rejected';
      card.rejection = rejection;
      delete card.pending_op;
      delete card.pending_session;
      card.updated_at = stamp;
    }

    if (evaluatedGah?.verdict) {
      calibrationEntry = {
        ts: stamp,
        session: evaluatedSession,
        key: card.key,
        op: evaluatedOp,
        zone: evaluatedZone,
        gah_verdict: evaluatedGah.verdict,
        gah: {
          vocabulary_strip: evaluatedGah.vocabulary_strip,
          cross_domain: evaluatedGah.cross_domain,
          other_human: evaluatedGah.other_human,
          anti_test: evaluatedGah.anti_test,
        },
        operator_decision: 'rejected',
        reclassify_as: reclassify_as || evaluatedGah.reclassify_as || null,
        matches: ['reject', 'rewrite_required'].includes(evaluatedGah.verdict),
        by: reviewer,
      };
    }

    return {
      key: card.key,
      status: card.status,
      rejected_op: evaluatedOp,
      rejection,
    };
  });

  if (calibrationEntry) append_calibration(env, calibrationEntry);
  return result;
}

export function recordHeuristicFeedback(key, { outcome, note = '', env = process.env } = {}) {
  if (!KEY.test(key || '')) throw new LosError('invalid_heuristic', 'Informe uma chave válida.');
  if (!OUTCOMES.includes(outcome)) throw new LosError('invalid_arguments', `--outcome aceita: ${OUTCOMES.join(', ')}.`);

  const updated = update_store(env, current => {
    const card = current.cards.find(item => item.key === key);
    if (!card) throw new LosError('unknown_heuristic', `Heurística "${key}" não encontrada.`);
    card.stats = card.stats || { lookups: 0, helpful: 0, harmful: 0, false_veto: 0, last_used_at: null };
    card.stats[outcome] = (card.stats[outcome] || 0) + 1;
    card.updated_at = now();
    return { key: card.key, stats: card.stats };
  });

  append_telemetry(env, {
    ts: now(),
    event: 'feedback',
    key,
    outcome,
    ...(note && String(note).trim() ? { note: String(note).trim().slice(0, 240) } : {}),
  });
  return updated;
}

// Lightweight zero-dependency reader for flat/list MMOS decision-cards.yaml files.
function parse_mmos_yaml_cards(raw) {
  const cards = [];
  let current = null;
  let cardIndent = null;
  let blockField = null;
  let blockIndent = 0;

  for (const rawLine of raw.split(/\r?\n/)) {
    if (!rawLine.trim() || rawLine.trim().startsWith('#')) continue;
    const indent = rawLine.match(/^ */)[0].length;
    const trimmed = rawLine.trim();

    if (blockField && current) {
      if (indent > blockIndent) {
        current[blockField] = (current[blockField] ? `${current[blockField]}\n` : '') + trimmed;
        continue;
      }
      blockField = null;
    }

    const itemMatch = rawLine.match(/^( *)- (id|key):\s*(.+)$/);
    if (itemMatch) {
      if (current) cards.push(current);
      cardIndent = itemMatch[1].length + 2;
      current = { [itemMatch[2]]: unquote(itemMatch[3]) };
      continue;
    }

    if (current && cardIndent !== null && indent === cardIndent) {
      const kv = trimmed.match(/^([a-zA-Z0-9_]+):\s*(.*)$/);
      if (kv) {
        const [, field, rest] = kv;
        if (rest === '|' || rest === '>' || rest === '|-' || rest === '>-') {
          current[field] = '';
          blockField = field;
          blockIndent = indent;
        } else if (rest) {
          current[field] = unquote(rest);
        }
      }
    }
  }
  if (current) cards.push(current);
  return cards;
}

function unquote(value) {
  const s = value.trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1);
  }
  return s;
}

function is_core_external(raw) {
  return normalize(String(raw?.status || raw?.tier || '')) === 'core'
    || raw?.always_on === true
    || normalize(String(raw?.always_on || '')) === 'true';
}

function map_external_moments(raw) {
  if (is_core_external(raw)) return [...MOMENTS];
  const m = String(raw.trigger_moment || raw.domain || '').toLowerCase();
  const moments = Array.isArray(raw.moments) ? [...new Set(raw.moments.map(current_moment))] : [];
  if (moments.length && moments.every(x => MOMENTS.includes(x))) return moments;
  if (m.includes('design') || m.includes('create') || m.includes('priorit') || m.includes('product') || m.includes('architecture')) return ['spec', 'plan', 'build', 'review'];
  if (m.includes('db') || m.includes('edit') || m.includes('exec') || m.includes('runtime') || m.includes('database')) return ['build', 'review'];
  if (m.includes('error') || m.includes('debug')) return ['debug'];
  if (m.includes('valid') || m.includes('review')) return ['review'];
  if (m.includes('close') || m.includes('ship')) return ['ship', 'learn'];
  return ['spec', 'plan', 'build', 'review'];
}

function map_external_class(raw) {
  const c = String(raw.class || raw.epistemic_class || raw.nature || '').toLowerCase();
  if (c === 'compensation' || c === 'model_compensation') return 'compensation';
  if (c === 'governance') return 'governance';
  if (c === 'domain' || c === 'domain_invariant' || c === 'framework' || c === 'technique') return 'domain';
  return 'values';
}

function map_external_zone(raw) {
  const z = normalize(String(raw.zone || '').trim());
  if (DISCARD_ZONES.includes(z)) return null;
  if (['genialidade', '0.8%', '0,8%', 'zone_0.8', 'paradigm'].includes(z)) return 'genialidade';
  if (['excelencia', '4%', 'zone_4', 'guardrail', 'framework'].includes(z)) return 'excelencia';
  if (['impacto', '20%', 'zone_20', 'practice'].includes(z)) return 'impacto';
  const status = normalize(String(raw.status || ''));
  const nature = normalize(String(raw.nature || ''));
  if (status === 'core' || nature === 'principle') return 'excelencia';
  return 'impacto';
}

const external_key = raw => String(raw?.key || raw?.id || '').trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 64);
const was_imported = card => card.provenance?.kind === 'import'
  || (!card.provenance && card.evidence?.length > 0 && card.evidence.every(item => String(item?.source || '').startsWith('import://')));

// Where an imported rule came from. Older cards only know the file name.
const import_origin = card => card.import_origin
  ?? [...card.provenance?.inputs ?? [], ...card.evidence ?? []].map(item => String(item?.source || '')).find(source => source.startsWith('import://')) ?? null;

function adapt_external_card(raw, today) {
  if (!raw || typeof raw !== 'object') return null;
  const rawStatus = String(raw.status || 'active').toLowerCase();
  if (['archived', 'deprecated', 'removed', 'absorbed', 'retired', 'rejected'].includes(rawStatus)) return null;
  const zone = map_external_zone(raw);
  if (!zone) return null;

  const key = external_key(raw);
  if (!KEY.test(key)) return null;

  const title = String(raw.title || raw.name || key).trim();
  const rule = String(raw.rule || raw.text || '').trim();
  const trigger = String(raw.trigger || raw.intent || title).trim();
  if (!rule || !trigger) return null;

  const cardClass = map_external_class(raw);
  const rawReview = typeof raw.review_after === 'string' ? raw.review_after.slice(0, 10) : null;
  const review_after = ISO_DATE.test(rawReview || '') ? rawReview : (cardClass === 'compensation' ? add_days(today, 90) : null);

  const scope = String(raw.scope || raw.scope_object || raw.domain || trigger).trim();
  const exception = String(raw.exception || raw.misapplication_boundary || '').trim();
  const anti = String(raw.anti_pattern || '').trim();
  const vetoTrigger = typeof raw.veto_condition === 'object' && raw.veto_condition
    ? String(raw.veto_condition.trigger || '').trim()
    : '';
  const vetoAction = typeof raw.veto_condition === 'object' && raw.veto_condition
    ? String(raw.veto_condition.action || '').trim()
    : '';

  const proceed_when = String(raw.proceed_when || (exception
    ? `Proceed without extra blocks when within exception or outside veto boundary: ${exception}`
    : `Proceed directly when the proposal already satisfies "${title}" or sits outside scope (${scope}).`)).trim();
  const preserve = String(raw.preserve || DEFAULT_PRESERVE).trim();
  const veto_when = String(raw.veto_when || vetoTrigger || anti || `Proposal inside scope (${scope}) violates: ${trigger}`).trim();
  const change = String(raw.change || vetoAction || rule).trim();

  let tension_with = [];
  let resolution = String(raw.resolution || '').trim();
  const pushTensionId = candidate => {
    const normId = String(candidate || '').toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
    if (KEY.test(normId) && normId !== key) tension_with.push(normId);
  };
  if (Array.isArray(raw.tension_with)) {
    raw.tension_with.forEach(pushTensionId);
  }
  if (Array.isArray(raw.tensions)) {
    for (const item of raw.tensions) {
      if (typeof item === 'string') pushTensionId(item);
      else if (item && typeof item === 'object') {
        pushTensionId(item.with || item.id || item.card);
        if (!resolution && item.resolution) resolution = String(item.resolution).trim();
      }
    }
  }
  if (raw.sys_tension) {
    if (typeof raw.sys_tension === 'object') {
      const matches = String(raw.sys_tension.tension_with || '').match(/\b[A-Z]{2,5}_[A-Z0-9]{1,5}_\d+\b/g) || [];
      matches.forEach(pushTensionId);
      resolution = resolution || String(raw.sys_tension.resolution || '').trim();
    } else if (typeof raw.sys_tension === 'string') {
      const text = raw.sys_tension.trim();
      const matches = text.match(/\b[A-Z]{2,5}_[A-Z0-9]{1,5}_\d+\b/g) || [];
      matches.forEach(pushTensionId);
      const resMatch = text.match(/['"]resolution['"]\s*:\s*(['"])([\s\S]*?)\1\s*\}?$/);
      resolution = resolution || (resMatch ? resMatch[2].trim() : text.slice(0, 280));
    }
  }
  if (Array.isArray(raw.graph_neighbors) && !tension_with.length) {
    raw.graph_neighbors.slice(0, 3).forEach(pushTensionId);
  }
  if (tension_with.length && !resolution) resolution = 'Arbitrate by inspecting the physical repository state and requested blast radius.';

  const evidence = Array.isArray(raw.evidence) ? raw.evidence.filter(item => user_decision(item, key)) : [];
  for (const [idx, item] of evidence.entries()) validate_reason(item, idx);
  const independent_episodes = count_episodes(evidence, key);
  const reported_episodes = Math.max(0, ...[raw.independent_episodes, raw.confirmed_sessions, raw.reported_episodes]
    .map(Number).filter(Number.isSafeInteger));
  const rawPromoted = raw.promoted_to || raw.promoted_to_rule || raw.promoted_to_token || null;
  const promoted_to = typeof rawPromoted === 'string' && rawPromoted.trim() ? rawPromoted.trim() : null;
  const promotion_candidate = can_promote(independent_episodes, promoted_to);

  return {
    key,
    title,
    zone,
    class: cardClass,
    ...(is_core_external(raw) ? { always_on: true } : {}),
    moments: map_external_moments(raw),
    scope,
    trigger,
    rule,
    proceed_when,
    preserve,
    veto_when,
    change,
    anti_pattern: anti,
    tension_with: [...new Set(tension_with)],
    resolution,
    calibrated_on: typeof raw.calibrated_on === 'string' && raw.calibrated_on.trim() ? raw.calibrated_on.trim() : null,
    review_after,
    evidence,
    independent_episodes,
    ...(reported_episodes > independent_episodes ? { reported_episodes } : {}),
    ...(promoted_to ? { promoted_to } : {}),
    promotion_candidate,
  };
}

export function importHeuristics(sourcePath, { model, harness, root = process.cwd(), dryRun = false, sync = false, confirm, by, statement, env = process.env } = {}) {
  if (!sourcePath) throw new LosError('missing_argument', 'Informe o arquivo ou pasta de heurísticas para importar.');
  if (dryRun && confirm !== undefined) {
    throw new LosError('conflicting_arguments', 'Use --dry-run ou --confirm, um de cada vez.');
  }
  if (Boolean(by) !== Boolean(statement)) {
    throw new LosError('missing_argument', 'Informe --by e --statement juntos para ativar na importação, ou omita ambos para importar como pendente.');
  }
  if (sync && !(by && statement)) {
    throw new LosError('missing_argument', 'O modo --sync atualiza regras importadas em vigor e exige --by e --statement.');
  }

  let target = expand(sourcePath);
  if (!existsSync(target)) throw new LosError('missing_source', `Caminho não encontrado: ${sourcePath}.`);
  if (lstatSync(target).isSymbolicLink()) throw new LosError('unsafe_path', `Link simbólico não permitido em ${sourcePath}.`);

  if (lstatSync(target).isDirectory()) {
    const candidates = [
      path.join(target, 'compiled-index.json'),
      path.join(target, 'cards.json'),
      path.join(target, 'heuristics', 'decision-cards.yaml'),
      path.join(target, 'decision-cards.yaml'),
    ];
    const found = candidates.find(file => existsSync(file));
    if (!found) throw new LosError('missing_source', `Nenhum compiled-index.json, cards.json ou decision-cards.yaml encontrado em ${sourcePath}.`);
    target = found;
  }
  if (lstatSync(target).isSymbolicLink()) throw new LosError('unsafe_path', `Link simbólico não permitido em ${target}.`);

  const rawText = readFileSync(target, 'utf8');
  const sourceHash = sha256(rawText);
  const sourceLabel = `import://${path.basename(target)}`;
  const today = now().slice(0, 10);
  let rawCards = [];
  let importedSynonyms = null;

  if (target.endsWith('.yaml') || target.endsWith('.yml')) {
    rawCards = parse_mmos_yaml_cards(rawText);
  } else {
    const parsed = readJson(target, null);
    if (Array.isArray(parsed)) rawCards = parsed;
    else if (parsed && typeof parsed === 'object') {
      if (parsed.causal_synonyms && typeof parsed.causal_synonyms === 'object' && !Array.isArray(parsed.causal_synonyms)) {
        importedSynonyms = parsed.causal_synonyms;
      }
      if (Array.isArray(parsed.cards)) rawCards = parsed.cards;
      else {
        if (Array.isArray(parsed.policy_cards)) rawCards.push(...parsed.policy_cards);
        if (Array.isArray(parsed.decision_cards)) rawCards.push(...parsed.decision_cards);
      }
    }
  }

  const seen = new Set();
  const adapted = [];
  const origin = new Map();
  for (const raw of rawCards) {
    const card = adapt_external_card(raw, today);
    if (!card || seen.has(card.key)) continue;
    seen.add(card.key);
    adapted.push(card);
    origin.set(card.key, external_origin(raw));
  }
  if (!adapted.length) {
    throw new LosError('no_heuristics', `Nenhuma heurística ativa reconhecida em ${sourcePath}.`);
  }

  const listed = new Set(rawCards.map(raw => external_key(raw)).filter(Boolean));
  const incoming = new Map(adapted.map(card => [card.key, card]));
  const this_file = sha256(realpathSync(target));
  // Rules of this source: those saved from this same file or, when it moved, from where its rules came before.
  const missing_cards = store => {
    if (!sync) return [];
    const active = store.cards.filter(card => card.status === 'active');
    const known = new Set(active.filter(card => listed.has(card.key)).map(import_origin).filter(Boolean));
    // An older card only knows the file name, so it is reported but never recorded as belonging here.
    const origins = known.has(this_file) ? new Set([sourceLabel]) : known;
    origins.add(this_file);
    return active.filter(card => origins.has(import_origin(card)) && !incoming.has(card.key));
  };
  const sync_warnings = (store, missing = missing_cards(store)) => {
    if (!sync) return {};
    return {
      missing_in_source: missing.map(card => ({ key: card.key, source_status: listed.has(card.key) ? 'inactive' : 'absent' })),
      outdated_index_titles: store.cards.filter(card => card.status === 'active' && card.index_title
        && title_outdated(was_imported(card) && !card.pending_proposal && incoming.has(card.key) ? { ...card, ...incoming.get(card.key) } : card)).map(card => card.key),
    };
  };

  const activate = Boolean(by && statement);
  const importer = authorship(root, { model, harness }, env, true);
  const confirmation = sha256(JSON.stringify([sourceHash, sourceLabel, identity_of(importer), activate, sync, by || null, statement || null, adapted.map(c => c.key)]));
  if (confirm === undefined) {
    return {
      imported: false,
      sync,
      target_status: activate ? 'active' : 'pending',
      count: adapted.length,
      causal_synonym_terms: importedSynonyms ? Object.keys(importedSynonyms).length : 0,
      sample: adapted.slice(0, 5).map(c => ({ key: c.key, title: c.title, zone: c.zone, class: c.class, moments: c.moments })),
      ...sync_warnings(readHeuristicsStore(env)),
      confirmation,
    };
  }
  if (confirm !== confirmation) {
    throw new LosError('stale_preview', 'A origem ou os parâmetros mudaram desde a prévia.', `los heuristics import "${sourcePath}" --dry-run`);
  }

  const stamp = now();
  const summary = update_store(env, current => {
    if (importedSynonyms) {
      current.causal_synonyms = { ...(current.causal_synonyms || {}), ...importedSynonyms };
    }
    const missing = missing_cards(current);
    const byKey = new Map(current.cards.map(card => [card.key, card]));
    let added = 0;
    let updated = 0;
    let skipped_existing = 0;
    for (const card of adapted) {
      const existing = byKey.get(card.key);
      card.provenance = { ...origin.get(card.key), kind: 'import', content_sha256: sha256(JSON.stringify(card)),
        previous_sha256: existing?.provenance?.content_sha256 ?? null, imported_by: importer,
        inputs: [{ source:sourceLabel, sha256:sourceHash, key:card.key },
          ...evidence_refs(card.evidence).filter(item => item.source !== sourceLabel || item.sha256 !== sourceHash)] };
      card.import_origin = this_file;
      const nextApproval = activate
        ? {
            by: by.trim(),
            statement: statement.trim(),
            card_sha256: sha256(JSON.stringify([card.key, card.rule, card.proceed_when, card.veto_when, card.scope])),
            at: stamp,
            identity: 'declared',
          }
        : null;
      if (existing) {
        if (sync && activate && was_imported(existing) && existing.status === 'active' && !existing.pending_proposal) {
          delete existing.always_on;
          delete existing.reported_episodes;
          Object.assign(existing, {
            ...card,
            status: 'active',
            approval: nextApproval,
            stats: existing.stats || { lookups: 0, helpful: 0, harmful: 0, false_veto: 0, last_used_at: null },
            history: existing.provenance ? [...existing.history ?? [], { at: stamp, event: 'sync', provenance: existing.provenance }] : existing.history || [],
            updated_at: stamp,
          });
          updated += 1;
        } else {
          skipped_existing += 1;
        }
        continue;
      }
      added += 1;
      current.cards.push({
        ...card,
        status: activate ? 'active' : 'pending',
        ...(activate ? {} : { pending_op: 'add' }),
        approval: nextApproval,
        stats: { lookups: 0, helpful: 0, harmful: 0, false_veto: 0, last_used_at: null },
        history: [],
        created_at: stamp,
        updated_at: stamp,
      });
    }
    return {
      imported: true,
      status: activate ? 'active' : 'pending',
      added,
      updated,
      skipped_existing,
      causal_synonym_terms: Object.keys(current.causal_synonyms || {}).length,
      total: current.cards.length,
      ...sync_warnings(current, missing),
    };
  });

  return summary;
}
