import {
  chmodSync, cpSync, existsSync, lstatSync, mkdirSync,
  readFileSync, readdirSync, realpathSync, rmSync, statSync,
} from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { LosError } from '../git.mjs';
import { readJson, sha256, with_lock, writeJson, write_atomic } from '../store.mjs';
import { render_globals_html } from './globals-report.mjs';
import { compare_product_version } from './semver.mjs';

const PLUGIN_MANIFEST = JSON.parse(readFileSync(new URL('../../.claude-plugin/plugin.json', import.meta.url), 'utf8'));
const SKILLS_DIR = new URL('../../skills/', import.meta.url);
const INSTALLED_SKILLS = readdirSync(SKILLS_DIR, { withFileTypes: true })
  .filter(e => e.isDirectory()).map(e => e.name).sort();

const HOST_SPECS = [
  { host: 'claude', rel: '.claude/CLAUDE.md', bin: 'claude', dir: '.claude' },
  { host: 'codex', rel: '.codex/AGENTS.md', bin: 'codex', dir: '.codex' },
  { host: 'antigravity', rel: '.gemini/GEMINI.md', bin: 'agy', dir: '.gemini' },
];

const LOS_START_RE = /<!-- lendario-os:start(?:\s+v([^\s>]+))?\s*-->/g;
const LOS_END_RE = /<!-- lendario-os:end -->/g;
const PERSONAL_START_RE = /<!-- lendario-os-personal:start -->/g;
const PERSONAL_END_RE = /<!-- lendario-os-personal:end -->/g;

function count_words(text) {
  const t = String(text || '').trim();
  return t ? t.split(/\s+/).filter(Boolean).length : 0;
}

function detect_installed_hosts(env, home) {
  if (env.LOS_SETUP_INSTALLED_TOOLS) {
    const set = new Set(env.LOS_SETUP_INSTALLED_TOOLS.split(',').map(s => s.trim()).filter(Boolean));
    if (set.has('agy')) set.add('antigravity');
    return set;
  }
  const pathDirs = (env.PATH || '').split(path.delimiter).filter(Boolean);
  const hasBin = b => pathDirs.some(d => existsSync(path.join(d, b)) || (process.platform === 'win32' && existsSync(path.join(d, b + '.exe'))));
  const out = new Set();
  for (const h of HOST_SPECS) {
    if (hasBin(h.bin) || existsSync(path.join(home, h.dir))) out.add(h.host);
  }
  return out;
}

function nearest_existing_ancestor(targetPath) {
  let cur = path.resolve(targetPath);
  while (!existsSync(cur)) {
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return cur;
}

function is_inside_git_repo(targetPath) {
  let cur = nearest_existing_ancestor(targetPath);
  try { cur = realpathSync(cur); } catch {}
  for (;;) {
    if (existsSync(path.join(cur, '.git'))) return true;
    const parent = path.dirname(cur);
    if (parent === cur) return false;
    cur = parent;
  }
}

function ensure_inside_home_and_outside_git(targetPath, home, label = targetPath) {
  const homeReal = existsSync(home) ? realpathSync(home) : path.resolve(home);
  const anc = nearest_existing_ancestor(targetPath);
  let ancReal;
  try { ancReal = realpathSync(anc); } catch {
    throw new LosError('unsafe_path', `Caminho inválido em ${label}.`);
  }
  if (ancReal !== homeReal && !ancReal.startsWith(homeReal + path.sep)) {
    throw new LosError('unsafe_path', `O caminho ${label} resolve para fora da pasta pessoal (${ancReal}).`);
  }
  if (is_inside_git_repo(ancReal)) {
    throw new LosError('unsafe_path', `O caminho ${label} está dentro de um repositório Git (${ancReal}), o que violaria a privacidade das regras pessoais.`);
  }
  return homeReal;
}

function validate_and_resolve_global_path(filePath, home) {
  const homeReal = ensure_inside_home_and_outside_git(path.dirname(filePath), home, filePath);
  const lst = lstatSync(filePath, { throwIfNoEntry: false });
  if (lst?.isSymbolicLink()) {
    let real;
    try { real = realpathSync(filePath); } catch {
      throw new LosError('unsafe_path', `Link simbólico quebrado em ${filePath}.`);
    }
    if (real !== homeReal && !real.startsWith(homeReal + path.sep)) {
      throw new LosError('unsafe_path', `O link simbólico ${filePath} aponta para fora da pasta pessoal (${real}).`);
    }
    if (is_inside_git_repo(real)) {
      throw new LosError('unsafe_path', `O destino real de ${filePath} está dentro de um repositório Git (${real}), o que violaria a privacidade das regras pessoais.`);
    }
    return { existed: true, isSymlink: true, writePath: real };
  }
  if (is_inside_git_repo(filePath)) {
    throw new LosError('unsafe_path', `O caminho ${filePath} está dentro de um repositório Git, o que violaria a privacidade das regras pessoais.`);
  }
  return { existed: Boolean(lst), isSymlink: false, writePath: filePath };
}

function write_global_preserving_mode(writePath, content, fallbackMode = 0o600) {
  let mode = fallbackMode;
  try {
    if (existsSync(writePath)) mode = statSync(writePath).mode & 0o777;
  } catch {}
  mkdirSync(path.dirname(writePath), { recursive: true });
  write_atomic(writePath, content, mode);
  try { chmodSync(writePath, mode); } catch {}
}

function parse_managed_blocks(content, label) {
  const checkPair = (startRe, endRe, kind) => {
    const starts = [...content.matchAll(startRe)];
    const ends = [...content.matchAll(endRe)];
    if (starts.length === 0 && ends.length === 0) return null;
    if (starts.length !== 1 || ends.length !== 1) {
      throw new LosError('invalid_block', `Marcador ${kind} ausente ou duplicado em ${label}.`);
    }
    const s = starts[0];
    const e = ends[0];
    if (e.index < s.index + s[0].length) {
      throw new LosError('invalid_block', `Marcador ${kind} fora de ordem em ${label}.`);
    }
    const endPos = e.index + e[0].length;
    return {
      version: s[1] || null,
      start: s.index,
      end: endPos,
      raw: content.slice(s.index, endPos),
    };
  };
  const los = checkPair(LOS_START_RE, LOS_END_RE, 'lendario-os');
  const personal = checkPair(PERSONAL_START_RE, PERSONAL_END_RE, 'lendario-os-personal');
  if (los && personal && los.start < personal.end && personal.start < los.end) {
    throw new LosError('invalid_block', `Marcadores lendario-os e lendario-os-personal sobrepostos em ${label}.`);
  }
  return { los, personal };
}

export function build_los_block(host, version, catalog = INSTALLED_SKILLS) {
  const has = name => catalog.includes(name);
  const pick = (...names) => names.find(has);
  const shapeSkill = pick('los-spec', 'los-shape');
  const learnSkill = pick('los-heuristics', 'los-learn');

  const openInstruction = host === 'claude'
    ? 'In Claude Code, load the matching `Skill` `lendario-os:<name>` before other tools or questions.'
    : host === 'codex'
      ? 'In Codex, open the matching `lendario-os:<name>` `SKILL.md` from the installed plugin before other tools or questions.'
      : 'In Antigravity or Gemini CLI, open the matching installed `SKILL.md` for `<name>` (from the active plugin skills catalog, `SessionStart`, or `~/.gemini/config/plugins/lendario-os/skills/<name>/SKILL.md`) first.';

  const routes = [
    has('los') && '`los` to start, route or resume work',
    shapeSkill && `\`${shapeSkill}\` for requirements and spec approval`,
    has('los-plan') && '`los-plan` for plans, tickets and priorities',
    has('los-build') && '`los-build` for TDD, verification and approved implementation',
    has('los-review') && '`los-review` for independent review',
    has('los-ship') && '`los-ship` for subject-grouped commits, finishing work and release operations',
    has('los-research') && '`los-research` for technical evidence, product validation and architecture',
    has('los-design') && '`los-design` for UX/UI flows and prototypes',
    has('los-visualize') && '`los-visualize` for interactive explanations of existing results',
    has('los-debug') && '`los-debug` for root-cause diagnosis',
    has('los-data') && '`los-data` for database design, migrations and audits',
    learnSkill && `\`${learnSkill}\` for personal heuristics and retrospectives`,
    has('los-setup') && '`los-setup` to configure checks, cleanup and global instructions',
  ].filter(Boolean).join('; ');

  const lines = [
    `<!-- lendario-os:start v${version} -->`,
    '# LendárioOS',
    '',
    `For software and product work in any Git repository, use LendárioOS first and follow the selected skill guide. ${openInstruction} Respect explicit tool choices, project instructions and unrelated requests.`,
    '',
    `Route by intent: ${routes}.`,
    '',
    'With an open decision that changes the result, start from the person\'s words, read `los heuristics index` and open up to three rules with `los heuristics show KEY`. A rule settles only the situation it describes. Settle reversible technical choices from evidence. For a new choice of taste, business or risk, ask once, with a recommendation, before acting. Record authorship with `--model` and `--harness` where supported.',
    '<!-- lendario-os:end -->',
  ];
  return lines.join('\n');
}

export function build_personal_block(rulesText) {
  const trimmed = String(rulesText || '').trim();
  if (!trimmed) return null;
  return `<!-- lendario-os-personal:start -->\n${trimmed}\n<!-- lendario-os-personal:end -->`;
}

function norm_heading_key(heading) {
  return String(heading || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
}

function split_markdown_sections(content, fileId) {
  const text = String(content || '');
  if (!text.trim()) return [];

  // Scan line by line while tracking fenced code blocks (``` or ~~~) so # comments inside code fences never split sections!
  const matches = [];
  let inFence = null; // { char: '`' | '~', len: number }
  let offset = 0;
  const lineRe = /[^\r\n]*(?:\r?\n|$)/g;
  let m;
  while ((m = lineRe.exec(text)) !== null) {
    const chunk = m[0];
    if (!chunk) break;
    const lineBody = chunk.replace(/\r?\n$/, '');
    const fenceMatch = lineBody.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (fenceMatch) {
      const fchar = fenceMatch[1][0];
      const flen = fenceMatch[1].length;
      const rest = fenceMatch[2].trim();
      if (!inFence) {
        inFence = { char: fchar, len: flen };
      } else if (inFence.char === fchar && flen >= inFence.len && rest === '') {
        inFence = null;
      }
    } else if (!inFence) {
      const hm = lineBody.match(/^#{1,3}\s+(.+)$/);
      if (hm) {
        matches.push({ index: offset, heading: hm[1].trim() });
      }
    }
    offset += chunk.length;
  }

  if (!matches.length) {
    return [{
      heading: 'Instruções gerais',
      normHeading: 'instrucoes gerais',
      start: 0,
      end: text.length,
      raw: text,
      body: text.trim(),
      anchor: `${fileId}-geral`,
    }];
  }

  const sections = [];
  const slugCounts = new Map();
  if (matches[0].index > 0 && text.slice(0, matches[0].index).trim()) {
    const pre = text.slice(0, matches[0].index);
    sections.push({
      heading: 'Abertura',
      normHeading: 'abertura',
      start: 0,
      end: matches[0].index,
      raw: pre,
      body: pre.trim(),
      anchor: `${fileId}-abertura`,
    });
  }
  for (let i = 0; i < matches.length; i++) {
    const start = matches[i].index;
    const end = i + 1 < matches.length ? matches[i + 1].index : text.length;
    const raw = text.slice(start, end);
    const heading = matches[i].heading;
    const baseSlug = heading.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 36) || `sec-${i}`;
    const n = (slugCounts.get(baseSlug) || 0) + 1;
    slugCounts.set(baseSlug, n);
    const slug = n === 1 ? baseSlug : `${baseSlug}-${n}`;
    sections.push({
      heading,
      normHeading: norm_heading_key(heading),
      start,
      end,
      raw,
      body: raw.replace(/^#{1,3}\s+.+\r?\n?/, '').trim(),
      anchor: `${fileId}-${slug}`,
    });
  }
  return sections;
}

function summarize_section_pt(sec) {
  const h = sec.normHeading;
  const b = sec.body;
  if (/lendarioos|skills sub skills/.test(h) || /Before\/After DAG on the first turn/i.test(b)) {
    return /Before\/After DAG|DAG interativo/i.test(b)
      ? 'Instrução do LendárioOS com a ordem antiga de abrir o DAG em toda análise.'
      : 'Roteamento principal para usar as skills do LendárioOS primeiro.';
  }
  if (/revisao de arquitetura/.test(h)) return 'Regra complementar que mandava abrir o HTML com DAG na primeira resposta.';
  if (/communicating clearly/.test(h)) return 'Escrever de forma simples e direta, em frases completas.';
  if (/work style/.test(h)) {
    return /Telegraph; noun-phrases ok/i.test(b)
      ? 'Manda escrever em estilo telegráfico sem gramática completa e responder em português com acentos.'
      : 'Preferências de estilo e idioma nas respostas.';
  }
  if (/updates/.test(h)) return 'Avisar em uma linha o que vai fazer e encerrar com resumo claro.';
  if (/loop persistence|finishing work/.test(h)) {
    return /Do not emit upfront plans/i.test(b)
      ? 'Continuar até concluir, proibindo aviso inicial ou preâmbulo de status.'
      : 'Não parar com trabalho pendente; resolver obstáculos comuns e respeitar bloqueios deliberados.';
  }
  if (/approvals/.test(h)) return 'Pedir confirmação antes de ações destrutivas, deploy, pagamentos ou envios externos.';
  if (/keys and variables in english/.test(h)) return 'Identificadores de máquina em inglês; textos para pessoas no idioma delas.';
  if (/cheapest model/.test(h)) return 'Usar o modelo mais barato em tarefas mecânicas, conferindo amostras no início e no fim.';
  if (/never delete|nunca excluir/.test(h)) return 'Nunca apagar nem truncar o histórico de sessões do Codex.';
  if (/pastas protegidas|nao mover|sistema e ferramentas|arquivos de config/.test(h)) return 'Pastas e arquivos de configuração do sistema que nenhum agente deve mover ou alterar.';
  if (/assinatura/.test(h)) return 'Incluir a assinatura e os links oficiais em páginas e artefatos públicos.';
  if (/ollama/.test(h)) return 'Proíbe iniciar ou usar modelos locais via Ollama nesta máquina.';
  if (/secrets/.test(h)) return 'Cuidados com variáveis de ambiente, chaves e segredos.';
  if (/heuristics|root axioms|operational heuristics|pre decision lookup/.test(h)) return 'Critérios pessoais de decisão e axiomas operacionais sempre ativos.';
  if (/gemini added memories/.test(h)) return 'Memórias salvas especificamente para o ambiente Gemini.';
  if (/codex specifics|tool selection|memory/.test(h)) return 'Configurações operacionais específicas do ambiente Codex.';
  const firstSentence = b.split(/(?<=[.!?])\s+/)[0] || sec.heading;
  return firstSentence.length > 160 ? firstSentence.slice(0, 157) + '...' : firstSentence;
}

const HOST_SPECIFIC_RE = /^(?:codex specifics|tool selection|gemini added memories|memory|file authoring|project defaults)$/;
const LEGACY_LOS_HEADING_RE = /^(?:lendarioos|revisao de arquitetura.*)$/;
const PRODUCT_LINE_RE = /Before\/After DAG|DAG on the first turn|LendárioOS|lendario-os|`los\b|\blos-[a-z]+/i;

/** What the person wrote inside a hand-made product section. Lines about the product leave, the rest stays under a neutral title. */
function own_lines(raw, eol) {
  const kept = raw.split(/\r?\n/).slice(1).filter(line => !PRODUCT_LINE_RE.test(line)).join(eol).trim();
  return kept ? ['# Minhas regras', kept, ''].join(eol) + eol : '';
}

const HEURISTICS_BOILERPLATE_RE = /^(?:alan nicolas decision heuristics.*|mandatory pre decision lookup.*|6 root axioms|12 core operational heuristics)$/;

const CANONICAL_TOPICS = [
  {
    id: 'los_first',
    title: 'Usar o LendárioOS primeiro',
    test: s => /use LendárioOS first|lendario-os:<name>|<!-- lendario-os:start/i.test(s.raw),
  },
  {
    id: 'force_dag',
    title: 'Abrir o DAG em toda análise',
    note: 'Ordem antiga substituída pelo bloco atual',
    test: s => /Before\/After DAG on the first turn|DAG interativo.*primeira resposta/i.test(s.raw),
  },
  {
    id: 'heuristics',
    title: 'Consultar suas heurísticas',
    test: s => /heuristics (?:context|index)|alan-heuristics|Decision Heuristics/i.test(s.raw),
  },
  {
    id: 'approvals',
    title: 'Pedir confirmação antes do irreversível',
    test: s => /Approvals|force-push|human-gate-for-irreversible|Destructive ops forbidden/i.test(s.raw),
    partial: s => /Destructive ops forbidden|DROP TABLE/i.test(s.raw) && !/deploy|pay|email|publish/i.test(s.raw),
  },
  {
    id: 'persistence',
    title: 'Não parar antes de terminar',
    test: s => /Finishing work|Keep going until|avoid stopping while you still owe work/i.test(s.raw),
  },
  {
    id: 'clear_style',
    title: 'Escrever claro, em frases completas',
    test: s => /clear, understandable full sentences|Escrever claro, em frases completas/i.test(s.raw),
    contrary: s => /Telegraph; noun-phrases ok; drop grammar/i.test(s.raw),
  },
  {
    id: 'status_updates',
    title: 'Avisar em uma linha o que vai fazer',
    test: s => /Before you start, say in a line|Avisar em uma linha/i.test(s.raw),
    contrary: s => /Do not emit upfront plans, status preambles/i.test(s.raw),
  },
  {
    id: 'english_keys',
    title: 'Chaves e variáveis em inglês',
    test: s => /keys, variables and other machine identifiers are always in English|Keys and variables in English|Chaves em ingl[eê]s/i.test(s.raw),
  },
  {
    id: 'cheap_model',
    title: 'Modelo barato no trabalho mecânico',
    test: s => /Cheapest model for mechanical work|cheapest tier that passes sample checks/i.test(s.raw),
    partial: s => /cheapest tier that passes sample checks/i.test(s.raw) && !/Cheapest model for mechanical work/i.test(s.raw),
  },
  {
    id: 'codex_sessions',
    title: 'Nunca apagar sessões do Codex',
    test: s => /codex\/sessions.*never|nunca.*apagadas.*codex\/sessions|Never delete.*\.codex\/sessions/is.test(s.raw),
  },
  {
    id: 'protected_folders',
    title: 'Pastas protegidas',
    test: s => /Pastas Protegidas|NÃO MOVER\/ALTERAR|~\/\.secrets/i.test(s.raw),
  },
  {
    id: 'public_signature',
    title: 'Assinatura em página pública',
    test: s => /Assinatura em artefato p[úu]blico|Criado por /i.test(s.raw),
  },
  {
    id: 'no_ollama',
    title: 'Não usar Ollama',
    test: s => /No local models through Ollama|ollama serve/i.test(s.raw),
  },
  {
    id: 'secrets',
    title: 'Cuidados com senhas e chaves',
    test: s => /^secrets$/i.test(s.normHeading) || /Never `env`, `set`, `export -p`/i.test(s.raw),
  },
];

function strip_one_sep_start(str) {
  if (str.startsWith('\r\n\r\n')) return str.slice(4);
  if (str.startsWith('\n\n')) return str.slice(2);
  if (str.startsWith('\r\n')) return str.slice(2);
  if (str.startsWith('\n')) return str.slice(1);
  return str;
}

function strip_one_sep_end(str) {
  if (str.endsWith('\r\n\r\n')) return str.slice(0, -4);
  if (str.endsWith('\n\n')) return str.slice(0, -2);
  if (str.endsWith('\r\n')) return str.slice(0, -2);
  if (str.endsWith('\n')) return str.slice(0, -1);
  return str;
}

function strip_existing_managed_blocks(content, blocks) {
  const presentBlocks = [blocks.los, blocks.personal].filter(Boolean).sort((a, b) => a.start - b.start);
  if (!presentBlocks.length) return content;

  // Merge adjacent blocks separated only by blank lines into one combined managed span
  const spans = [];
  for (const b of presentBlocks) {
    const prev = spans.at(-1);
    if (prev && !/\S/.test(content.slice(prev.end, b.start))) {
      prev.end = b.end;
    } else {
      spans.push({ start: b.start, end: b.end });
    }
  }

  let out = content;
  for (const sp of spans.sort((a, b) => b.start - a.start)) {
    let before = out.slice(0, sp.start);
    let after = out.slice(sp.end);
    if (before.length === 0) {
      after = strip_one_sep_start(after);
    } else if (after.trim().length === 0) {
      before = strip_one_sep_end(before);
      after = '';
    } else {
      after = strip_one_sep_start(after);
    }
    out = before + after;
  }
  return out;
}

function detect_eol(text) {
  return text.includes('\r\n') ? '\r\n' : '\n';
}

function adapt_eol(block, eol) {
  const lf = String(block).replace(/\r\n/g, '\n');
  return eol === '\r\n' ? lf.replace(/\n/g, '\r\n') : lf;
}

export function analyze_globals({ env = process.env } = {}) {
  const home = env.HOME || homedir();
  const eosHome = env.LOS_HOME || path.join(home, '.lendario-os');
  ensure_inside_home_and_outside_git(eosHome, home, eosHome);
  const version = env.LOS_SETUP_VERSION_OVERRIDE || PLUGIN_MANIFEST.version;
  const installedSet = detect_installed_hosts(env, home);
  const statePath = path.join(eosHome, 'globals-state.json');
  const savedState = readJson(statePath, { permission: false, blocks: {}, archived_backups: [] });

  const rulesPath = path.join(eosHome, 'rules.md');
  const hasRulesMd = existsSync(rulesPath);
  if (hasRulesMd) validate_and_resolve_global_path(rulesPath, home);
  const existingRulesMd = hasRulesMd ? readFileSync(rulesPath, 'utf8') : null;
  const rulesSections = existingRulesMd ? split_markdown_sections(existingRulesMd, 'rules') : [];
  const rulesResolvedHeadings = new Set(
    rulesSections.map(s => s.normHeading).filter(h => h && h !== 'abertura' && h !== 'instrucoes gerais'),
  );
  const rulesResolvedTopics = new Set(
    CANONICAL_TOPICS
      .filter(ct => !['los_first', 'force_dag'].includes(ct.id) && rulesSections.some(s => ct.test(s) && !(ct.contrary && ct.contrary(s))))
      .map(ct => ct.id),
  );

  const activeSpecs = HOST_SPECS.filter(h => installedSet.has(h.host));
  const ignored_tools = HOST_SPECS.filter(h => !installedSet.has(h.host)).map(h => h.host);

  const hostRecords = [];
  const allFiles = [];

  for (const spec of activeSpecs) {
    const full = path.join(home, spec.rel);
    const resolved = validate_and_resolve_global_path(full, home);
    const raw = resolved.existed ? readFileSync(resolved.writePath, 'utf8') : '';
    const blocks = parse_managed_blocks(raw, `~/${spec.rel}`);
    const stripped = strip_existing_managed_blocks(raw, blocks);
    const fileId = spec.host;
    const sections = split_markdown_sections(raw, fileId).map(s => ({ ...s, summary: summarize_section_pt(s) }));
    allFiles.push({
      id: fileId,
      host: spec.host,
      rel_path: `~/${spec.rel}`,
      abs_path: full,
      write_path: resolved.writePath,
      is_symlink: resolved.isSymlink,
      existed: resolved.existed,
      raw,
      words: count_words(raw),
      sections,
    });
    hostRecords.push({
      ...spec,
      full,
      writePath: resolved.writePath,
      isSymlink: resolved.isSymlink,
      existed: resolved.existed,
      raw,
      blocks,
      stripped,
      strippedSections: split_markdown_sections(stripped, fileId),
    });
  }

  const claudeRulesDir = path.join(home, '.claude/rules');
  const claudeRuleFiles = [];
  if (installedSet.has('claude') && existsSync(claudeRulesDir)) {
    validate_and_resolve_global_path(claudeRulesDir, home);
    for (const entry of readdirSync(claudeRulesDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (!entry.isFile() || !entry.name.endsWith('.md')) continue;
      const full = path.join(claudeRulesDir, entry.name);
      validate_and_resolve_global_path(full, home);
      const raw = readFileSync(full, 'utf8');
      const fid = 'rule-' + entry.name.replace(/\.md$/, '').replace(/[^a-z0-9]+/gi, '-').toLowerCase();
      const sections = split_markdown_sections(raw, fid).map(s => ({ ...s, summary: summarize_section_pt(s) }));
      const rec = {
        id: fid,
        host: 'claude',
        name: entry.name,
        rel_path: `~/.claude/rules/${entry.name}`,
        abs_path: full,
        raw,
        words: count_words(raw),
        sections,
      };
      claudeRuleFiles.push(rec);
      allFiles.push(rec);
    }
  }

  // Detect contradictions across files (same normHeading with different non-empty body across files)
  const sectionsByHeading = new Map();
  const collectCandidateSections = [];
  for (const hr of hostRecords) {
    for (const s of hr.strippedSections) collectCandidateSections.push({ sourceKind: 'host', host: hr.host, rel: `~/${hr.rel}`, file: hr.full, sec: s });
  }
  for (const rf of claudeRuleFiles) {
    for (const s of rf.sections) collectCandidateSections.push({ sourceKind: 'rule_file', host: 'claude', rel: rf.rel_path, file: rf.abs_path, sec: s });
  }

  for (const item of collectCandidateSections) {
    const h = item.sec.normHeading;
    if (!h || h === 'abertura' || h === 'instrucoes gerais' || LEGACY_LOS_HEADING_RE.test(h) || HEURISTICS_BOILERPLATE_RE.test(h) || HOST_SPECIFIC_RE.test(h)) continue;
    const arr = sectionsByHeading.get(h) || [];
    arr.push(item);
    sectionsByHeading.set(h, arr);
  }

  const undecidedHeadingConflicts = new Set();
  const resolvedByRulesHeadings = new Set();
  const contradictions = [];

  const claudeSections = allFiles.filter(f => f.host === 'claude').flatMap(f => f.sections.map(s => ({ file: f, sec: s })));
  const codexSections = allFiles.filter(f => f.host === 'codex').flatMap(f => f.sections.map(s => ({ file: f, sec: s })));

  const clearSec = claudeSections.find(x => /clear, understandable full sentences/i.test(x.sec.raw));
  const teleSec = codexSections.find(x => /Telegraph; noun-phrases ok/i.test(x.sec.raw));
  const rulesWantsTelegraph = existingRulesMd && /Telegraph; noun-phrases ok/i.test(existingRulesMd);
  const clearStyleDecided = !rulesWantsTelegraph && Boolean(
    (existingRulesMd && /full sentences|frases completas|estilo claro/i.test(existingRulesMd)) ||
    clearSec ||
    teleSec,
  );
  if (clearSec && teleSec) {
    contradictions.push({
      title: 'Como escrever para você',
      resolved: clearStyleDecided,
      left: { host: 'claude', label: 'Claude Code', anchor: clearSec.sec.anchor, quote: 'write in clear, understandable full sentences' },
      right: { host: 'codex', label: 'Codex', anchor: teleSec.sec.anchor, quote: 'Telegraph; noun-phrases ok; drop grammar; minimize tokens.' },
      explanation: clearStyleDecided
        ? 'Escolha aplicada na proposta: estilo claro nas três ferramentas; a linha telegráfica sai do Codex com backup.'
        : 'As duas ferramentas dão ordens de escrita opostas.',
    });
  }

  const updSec = claudeSections.find(x => /Before you start, say in a line/i.test(x.sec.raw));
  const noPreSec = codexSections.find(x => /Do not emit upfront plans, status preambles/i.test(x.sec.raw));
  const updatesDecided = !rulesWantsTelegraph && Boolean(
    (existingRulesMd && /Before you start, say in a line|avisar em uma linha/i.test(existingRulesMd)) ||
    updSec ||
    noPreSec,
  );
  if (updSec && noPreSec) {
    contradictions.push({
      title: 'Avisar o que está fazendo',
      resolved: updatesDecided,
      left: { host: 'claude', label: 'Claude Code', anchor: updSec.sec.anchor, quote: 'Before you start, say in a line what you are about to do' },
      right: { host: 'codex', label: 'Codex', anchor: noPreSec.sec.anchor, quote: 'Do not emit upfront plans, status preambles, or "I will now..." narration' },
      explanation: updatesDecided
        ? 'Escolha aplicada na proposta: avisos curtos permitidos nas três ferramentas; a proibição sai do Codex com backup.'
        : 'Obrigatório no Claude Code e proibido no Codex.',
    });
  }

  const claudeEosSec = claudeSections.find(x => x.file.id === 'claude' && /--snapshot FILE --topic SUBJECT/i.test(x.sec.raw));
  const arqRuleSec = claudeSections.find(x => x.file.rel_path.endsWith('revisao-arquitetura.md') && /--temporary/i.test(x.sec.raw));
  if (claudeEosSec && arqRuleSec) {
    contradictions.push({
      title: 'O que fazer quando já existe um mapa feito à mão',
      resolved: true,
      left: { host: 'claude', label: '~/.claude/CLAUDE.md', anchor: claudeEosSec.sec.anchor, quote: 'reuse --snapshot FILE --topic SUBJECT' },
      right: { host: 'claude', label: 'revisao-arquitetura.md', anchor: arqRuleSec.sec.anchor, quote: 'use los research architecture --temporary' },
      explanation: 'Resolvida na proposta: os dois trechos antigos do LendárioOS saem (com backup) e a regra passa a vir só da skill instalada.',
    });
  }

  for (const [normH, entries] of sectionsByHeading.entries()) {
    if (entries.length < 2) continue;
    const normBody = b => b.replace(/\s+/g, ' ').trim().toLowerCase();
    const distinctBodies = [...new Map(entries.map(e => [normBody(e.sec.body), e])).values()];
    if (distinctBodies.length >= 2) {
      const isSameCanonical = CANONICAL_TOPICS.some(ct => distinctBodies.every(d => ct.test(d.sec) && !(ct.contrary && ct.contrary(d.sec))));
      if (!isSameCanonical) {
        const a = distinctBodies[0];
        const b = distinctBodies[1];
        if (hasRulesMd && rulesResolvedHeadings.has(normH)) {
          resolvedByRulesHeadings.add(normH);
          contradictions.push({
            title: a.sec.heading,
            resolved: true,
            left: { host: a.host, label: a.rel, anchor: a.sec.anchor, quote: a.sec.body.slice(0, 140) },
            right: { host: b.host, label: b.rel, anchor: b.sec.anchor, quote: b.sec.body.slice(0, 140) },
            explanation: 'Resolvida por ~/.lendario-os/rules.md: os trechos antigos nos arquivos individuais saem com backup na confirmação.',
          });
        } else {
          undecidedHeadingConflicts.add(normH);
          contradictions.push({
            title: a.sec.heading,
            resolved: false,
            left: { host: a.host, label: a.rel, anchor: a.sec.anchor, quote: a.sec.body.slice(0, 140) },
            right: { host: b.host, label: b.rel, anchor: b.sec.anchor, quote: b.sec.body.slice(0, 140) },
            explanation: 'Contradição sem decisão registrada em rules.md: ambos os trechos permanecem intactos para sua escolha.',
          });
        }
      }
    }
  }

  let proposed_rules_md = null;
  const absorbed_rule_files = [];
  const migratedSectionKeys = new Set();

  if (!hasRulesMd) {
    const collected = [];
    const seenTopicOrHeading = new Set();

    const tryCollect = (item, fromRuleFile = false) => {
      const s = item.sec;
      const h = s.normHeading;
      if (!s.body) return false;
      if (LEGACY_LOS_HEADING_RE.test(h) || /Before\/After DAG on the first turn/i.test(s.raw)) return 'legacy_eos';
      if (HOST_SPECIFIC_RE.test(h)) return false;
      if (undecidedHeadingConflicts.has(h)) return false;
      if (h === 'skills sub skills' || h === 'abertura' || h === 'alan s global agent rules') return false;
      if (h === 'work style' && /Telegraph; noun-phrases ok/i.test(s.raw)) return false;

      const matchedCanonical = CANONICAL_TOPICS.find(ct =>
        !['los_first', 'force_dag'].includes(ct.id) && ct.test(s) && !(ct.contrary && ct.contrary(s)),
      );
      const dedupeKey = HEURISTICS_BOILERPLATE_RE.test(h)
        ? `heur:${h}`
        : matchedCanonical
          ? `topic:${matchedCanonical.id}`
          : fromRuleFile
            ? `rulefile:${item.rel}:${h}`
            : null;

      if (!dedupeKey) return false;
      migratedSectionKeys.add(dedupeKey);
      if (seenTopicOrHeading.has(dedupeKey)) return true;
      seenTopicOrHeading.add(dedupeKey);

      let cleanedRaw = s.raw.trim();
      if (/Do not emit upfront plans, status preambles/i.test(cleanedRaw)) {
        cleanedRaw = cleanedRaw
          .split(/\r?\n/)
          .filter(line => !/Do not emit upfront plans, status preambles/i.test(line))
          .join('\n')
          .trim();
      }
      collected.push(`<!-- origem: ${item.rel} -->\n${cleanedRaw}`);
      return true;
    };

    for (const hr of hostRecords) {
      for (const s of hr.strippedSections) tryCollect({ host: hr.host, rel: `~/${hr.rel}`, sec: s }, false);
    }
    for (const rf of claudeRuleFiles) {
      let allHandled = rf.sections.length > 0;
      for (const s of rf.sections) {
        const res = tryCollect({ host: 'claude', rel: rf.rel_path, sec: s }, true);
        if (!res) allHandled = false;
      }
      if (allHandled) absorbed_rule_files.push(rf.rel_path);
    }

    if (teleSec && !seenTopicOrHeading.has('topic:clear_style')) {
      collected.unshift('<!-- origem: escolha de estilo claro (Decisão 4) -->\n## Communicating clearly\nWrite in clear, understandable full sentences, and give brief status updates when starting or finishing work.');
      migratedSectionKeys.add('topic:clear_style');
    }

    if (collected.length > 0) {
      proposed_rules_md = collected.join('\n\n') + '\n';
    }
  } else {
    // When rules.md exists, retire legacy LOS rules/ files AND any rules/ files superseded by a decision recorded in rules.md (R7)
    for (const rf of claudeRuleFiles) {
      if (rf.sections.length > 0 && rf.sections.every(s =>
        LEGACY_LOS_HEADING_RE.test(s.normHeading) ||
        /DAG interativo.*primeira resposta/i.test(s.raw) ||
        (!undecidedHeadingConflicts.has(s.normHeading) && (
          rulesResolvedHeadings.has(s.normHeading) ||
          CANONICAL_TOPICS.some(ct => rulesResolvedTopics.has(ct.id) && ct.test(s))
        )),
      )) {
        absorbed_rule_files.push(rf.rel_path);
      }
    }
  }

  const effectiveRulesMd = existingRulesMd ?? proposed_rules_md;
  const personalBlockLf = build_personal_block(effectiveRulesMd);

  const hostsOutput = [];
  for (const hr of hostRecords) {
    const eol = hr.existed && hr.raw ? detect_eol(hr.raw) : '\n';
    let targetLosBlockLf = build_los_block(hr.host, version);
    let downgrade_blocked = false;

    const savedHost = savedState.blocks?.[hr.host] || null;
    const existingLosSha = hr.blocks.los ? sha256(hr.blocks.los.raw.replace(/\r\n/g, '\n')) : null;
    const existingPersonalSha = hr.blocks.personal ? sha256(hr.blocks.personal.raw.replace(/\r\n/g, '\n')) : null;

    let status = 'missing';
    if (hr.blocks.los || hr.blocks.personal) {
      const losEdited = !savedHost?.los_sha256 || savedHost.los_sha256 !== existingLosSha;
      const personalEdited = Boolean(savedHost && (savedHost.personal_sha256 ?? null) !== existingPersonalSha);
      if (losEdited || personalEdited) {
        status = 'edited';
      } else if (hr.blocks.los?.version && compare_product_version(version, hr.blocks.los.version) < 0) {
        downgrade_blocked = true;
        targetLosBlockLf = hr.blocks.los.raw.replace(/\r\n/g, '\n');
        const personalMatches = (personalBlockLf ? sha256(personalBlockLf) : null) === existingPersonalSha;
        status = personalMatches ? 'current' : 'outdated';
      } else {
        const eosMatches = sha256(targetLosBlockLf) === existingLosSha;
        const personalMatches = (personalBlockLf ? sha256(personalBlockLf) : null) === existingPersonalSha;
        status = eosMatches && personalMatches ? 'current' : 'outdated';
      }
    } else if (savedHost?.los_sha256) {
      // Previously installed blocks were deleted by hand
      status = 'edited';
    }

    const replaced_sections = [];
    let outsideKept = hr.stripped;

    if (hr.strippedSections.length > 0) {
      const edits = [];
      for (const s of hr.strippedSections) {
        const h = s.normHeading;
        if (LEGACY_LOS_HEADING_RE.test(h) || (h !== 'skills sub skills' && /Before\/After DAG on the first turn|use LendárioOS first even without/i.test(s.raw))) {
          const replacement = h === 'lendarioos' ? own_lines(s.raw, eol) : '';
          replaced_sections.push(`${s.heading}: bloco manual antigo do LendárioOS${replacement ? ' (mantido em "Minhas regras" o que você escreveu)' : ''}`);
          edits.push({ start: s.start, end: s.end, replacement });
          continue;
        }
        if (h === 'skills sub skills' && /use LendárioOS first|Before\/After DAG/i.test(s.raw)) {
          const keptLines = s.raw.split(/\r?\n/).filter(line => {
            if (/^#{1,3}\s+/.test(line)) return true;
            if (/use LendárioOS first|Route by the requested action|Record the real model and host|For UX\/UI use `los-design`|Use `los` for new changes|Before decisions, when evaluating/i.test(line)) {
              return false;
            }
            return true;
          });
          replaced_sections.push(`${s.heading}: parágrafos antigos do LendárioOS (mantidas regras locais de pastas do Codex)`);
          edits.push({ start: s.start, end: s.end, replacement: keptLines.join(eol).replace(/(?:\r?\n){3,}/g, eol + eol) });
          continue;
        }
        // R7: Retire sections resolved by rules.md when rules.md exists!
        if (hasRulesMd && !HOST_SPECIFIC_RE.test(h) && !undecidedHeadingConflicts.has(h)) {
          const resolvedTopic = CANONICAL_TOPICS.find(ct => rulesResolvedTopics.has(ct.id) && (ct.test(s) || (ct.contrary && ct.contrary(s))));
          if (resolvedByRulesHeadings.has(h) || (rulesResolvedHeadings.has(h) && h !== 'work style') || resolvedTopic) {
            replaced_sections.push(`${s.heading}: substituída pela decisão em ~/.lendario-os/rules.md`);
            edits.push({ start: s.start, end: s.end, replacement: '' });
            continue;
          }
        }
        if (!hasRulesMd && proposed_rules_md && !HOST_SPECIFIC_RE.test(h) && !undecidedHeadingConflicts.has(h)) {
          const matchedCanonical = CANONICAL_TOPICS.find(ct =>
            !['los_first', 'force_dag'].includes(ct.id) && ct.test(s) && !(ct.contrary && ct.contrary(s)),
          );
          const key = HEURISTICS_BOILERPLATE_RE.test(h) ? `heur:${h}` : matchedCanonical ? `topic:${matchedCanonical.id}` : null;
          if (key && migratedSectionKeys.has(key)) {
            const extraNote = hr.host === 'codex' && updatesDecided && /Do not emit upfront plans, status preambles/i.test(s.raw)
              ? ' (removido "Do not emit upfront plans, status preambles...")'
              : hr.host === 'codex' && clearStyleDecided && /Telegraph; noun-phrases ok/i.test(s.raw)
                ? ' (removido "Telegraph; noun-phrases ok; drop grammar; minimize tokens.")'
                : '';
            replaced_sections.push(`${s.heading}: consolidada no bloco pessoal compartilhado${extraNote}`);
            edits.push({ start: s.start, end: s.end, replacement: '' });
            continue;
          }
        }
        if (hr.host === 'codex') {
          let secRaw = s.raw;
          let changed = false;
          if (clearStyleDecided && /Telegraph; noun-phrases ok/i.test(secRaw)) {
            secRaw = secRaw.split(/\r?\n/).filter(l => !/Telegraph; noun-phrases ok/i.test(l)).join(eol);
            replaced_sections.push('Work Style: removido "Telegraph; noun-phrases ok; drop grammar; minimize tokens."');
            changed = true;
          }
          if (updatesDecided && /Do not emit upfront plans, status preambles/i.test(secRaw)) {
            secRaw = secRaw.split(/\r?\n/).filter(l => !/Do not emit upfront plans, status preambles/i.test(l)).join(eol);
            replaced_sections.push('Loop Persistence: removido "Do not emit upfront plans, status preambles..."');
            changed = true;
          }
          if (changed) {
            const bodyRemains = secRaw.replace(/^#{1,3}\s+.+(?:\r?\n)?/, '').trim();
            edits.push({ start: s.start, end: s.end, replacement: bodyRemains ? secRaw : '' });
          }
        }
      }

      if (edits.length > 0) {
        edits.sort((a, b) => b.start - a.start);
        for (const ed of edits) {
          outsideKept = outsideKept.slice(0, ed.start) + ed.replacement + outsideKept.slice(ed.end);
        }
      }
    }

    const eosBlock = adapt_eol(targetLosBlockLf, eol);
    const personalBlock = personalBlockLf ? adapt_eol(personalBlockLf, eol) : null;
    const managedStack = [eosBlock, personalBlock].filter(Boolean).join(eol + eol);

    let proposed_content;
    if (!outsideKept.trim()) {
      proposed_content = managedStack + eol;
    } else {
      proposed_content = managedStack + eol + eol + outsideKept;
    }

    hostsOutput.push({
      host: hr.host,
      rel_path: `~/${hr.rel}`,
      abs_path: hr.full,
      write_path: hr.writePath,
      is_symlink: hr.isSymlink,
      existed: hr.existed,
      status,
      downgrade_blocked,
      current_los_block: hr.blocks.los ? hr.blocks.los.raw.replace(/\r\n/g, '\n') : null,
      current_personal_block: hr.blocks.personal ? hr.blocks.personal.raw.replace(/\r\n/g, '\n') : null,
      los_block: targetLosBlockLf,
      los_words: count_words(targetLosBlockLf),
      personal_block: personalBlockLf,
      replaced_sections,
      words_before: count_words(hr.raw),
      words_after: count_words(proposed_content),
      current_content: hr.raw,
      proposed_content,
      changed: !hr.existed || hr.raw !== proposed_content,
    });
  }

  const matrix = [];
  for (const topic of CANONICAL_TOPICS) {
    const cells = {};
    let anyMatch = false;
    for (const h of hostsOutput) {
      const hostFiles = allFiles.filter(f => f.host === h.host);
      let foundCell = null;
      for (const f of hostFiles) {
        for (const s of f.sections) {
          if (topic.contrary && topic.contrary(s)) {
            foundCell = { status: 'contrary', anchor: s.anchor };
            break;
          }
          if (topic.test(s)) {
            const isPart = topic.partial && topic.partial(s);
            foundCell = { status: isPart ? 'partial' : 'yes', anchor: s.anchor };
            if (!isPart) break;
          }
        }
        if (foundCell?.status === 'contrary' || foundCell?.status === 'yes') break;
      }
      cells[h.host] = foundCell || { status: 'missing', anchor: null };
      if (foundCell) anyMatch = true;
    }
    if (anyMatch || ['los_first', 'heuristics', 'clear_style'].includes(topic.id)) {
      matrix.push({ id: topic.id, title: topic.title, note: topic.note || null, cells });
    }
  }

  const planPayload = {
    version,
    rules_exists: hasRulesMd,
    rules_sha256: existingRulesMd ? sha256(existingRulesMd) : null,
    proposed_rules_sha256: proposed_rules_md ? sha256(proposed_rules_md) : null,
    absorbed_rules: claudeRuleFiles
      .filter(rf => absorbed_rule_files.includes(rf.rel_path))
      .map(rf => [rf.rel_path, sha256(rf.raw)]),
    all_claude_rules: claudeRuleFiles.map(rf => [rf.rel_path, sha256(rf.raw)]),
    hosts: hostsOutput.map(h => ({
      host: h.host,
      existed: h.existed,
      current_sha256: sha256(h.current_content),
      proposed_sha256: sha256(h.proposed_content),
    })),
  };
  const plan_code = sha256(JSON.stringify(planPayload));

  return {
    home,
    eosHome,
    version,
    statePath,
    savedState,
    rulesPath,
    hasRulesMd,
    existingRulesMd,
    proposed_rules_md,
    absorbed_rule_files,
    absorbed_rule_records: claudeRuleFiles.filter(rf => absorbed_rule_files.includes(rf.rel_path)),
    ignored_tools,
    hosts: hostsOutput,
    files: allFiles,
    matrix,
    contradictions,
    plan_code,
  };
}

export function preview_globals({ env = process.env } = {}) {
  const analysis = analyze_globals({ env });
  const reportDir = path.join(analysis.eosHome, 'reports');
  ensure_inside_home_and_outside_git(reportDir, analysis.home, reportDir);
  mkdirSync(reportDir, { recursive: true, mode: 0o700 });
  const report = path.join(reportDir, 'global-instructions.html');
  const html = render_globals_html(analysis);
  write_atomic(report, html, 0o600);
  try { chmodSync(report, 0o600); } catch {}

  return {
    status: 'preview',
    version: analysis.version,
    plan_code: analysis.plan_code,
    report,
    ignored_tools: analysis.ignored_tools,
    proposed_rules_md: analysis.proposed_rules_md,
    absorbed_rule_files: analysis.absorbed_rule_files,
    contradictions: analysis.contradictions,
    hosts: analysis.hosts.map(h => ({
      host: h.host,
      file: h.rel_path,
      existed: h.existed,
      is_symlink: h.is_symlink,
      status: h.status,
      downgrade_blocked: h.downgrade_blocked,
      changed: h.changed,
      words_before: h.words_before,
      words_after: h.words_after,
      replaced_sections: h.replaced_sections,
      current_los_block: h.current_los_block,
      current_personal_block: h.current_personal_block,
      los_block: h.los_block,
      personal_block: h.personal_block,
      proposed_content: h.proposed_content,
    })),
  };
}

function create_globals_backup({ eosHome, backupId, planCode = null, hostEntries = [], absorbedRules = [], rulesPath = null, statePath }) {
  const backupRoot = path.join(eosHome, 'backups', backupId);
  mkdirSync(path.join(backupRoot, 'files'), { recursive: true, mode: 0o700 });
  const entries = [];

  for (const h of hostEntries) {
    const bfile = path.join(backupRoot, 'files', `${h.host}.md`);
    if (h.existed) cpSync(h.write_path, bfile);
    entries.push({
      kind: 'host_global',
      host: h.host,
      link_path: h.abs_path,
      write_path: h.write_path,
      existed: h.existed,
      backup_path: h.existed ? bfile : null,
    });
  }

  for (const rf of absorbedRules) {
    const bfile = path.join(backupRoot, 'files', `rule-${rf.name}`);
    cpSync(rf.abs_path, bfile);
    entries.push({
      kind: 'absorbed_rule',
      original_path: rf.abs_path,
      rel_path: rf.rel_path,
      existed: true,
      backup_path: bfile,
    });
  }

  let rulesRecord = null;
  if (rulesPath) {
    const hasRulesMd = existsSync(rulesPath);
    const rulesBackup = path.join(backupRoot, 'files', 'rules.md');
    if (hasRulesMd) cpSync(rulesPath, rulesBackup);
    rulesRecord = {
      path: rulesPath,
      existed: hasRulesMd,
      backup_path: hasRulesMd ? rulesBackup : null,
    };
  }

  const stateExisted = existsSync(statePath);
  const stateBackup = path.join(backupRoot, 'files', 'globals-state.json');
  if (stateExisted) cpSync(statePath, stateBackup);

  const manifest = {
    schema_version: 1,
    kind: 'globals',
    backup_id: backupId,
    created_at: new Date().toISOString(),
    plan_code: planCode,
    entries,
    rules_md: rulesRecord,
    globals_state: {
      path: statePath,
      existed: stateExisted,
      backup_path: stateExisted ? stateBackup : null,
    },
  };
  writeJson(path.join(backupRoot, 'manifest.json'), manifest, 0o600);
  return { backupRoot, manifest };
}

function assert_backup_file_confined(filePath, backupRoot) {
  const rootReal = realpathSync(backupRoot);
  const fileReal = realpathSync(filePath);
  if (fileReal !== rootReal && !fileReal.startsWith(rootReal + path.sep)) {
    throw new LosError('unsafe_path', `Arquivo de backup fora da pasta autorizada: ${filePath}.`);
  }
}

function rollback_from_manifest(manifest, backupRoot, home, { suspendPermission = false } = {}) {
  for (const entry of manifest.entries || []) {
    if (entry.kind === 'host_global') {
      const target = validate_and_resolve_global_path(entry.link_path || entry.write_path, home);
      if (entry.existed && entry.backup_path && existsSync(entry.backup_path)) {
        assert_backup_file_confined(entry.backup_path, backupRoot);
        write_global_preserving_mode(target.writePath, readFileSync(entry.backup_path));
      } else if (!entry.existed && existsSync(target.writePath)) {
        rmSync(target.writePath, { force: true });
      }
    } else if (entry.kind === 'absorbed_rule') {
      if (entry.backup_path && existsSync(entry.backup_path)) {
        assert_backup_file_confined(entry.backup_path, backupRoot);
        const target = validate_and_resolve_global_path(entry.original_path, home);
        write_global_preserving_mode(target.writePath, readFileSync(entry.backup_path));
      }
    }
  }

  if (manifest.rules_md) {
    const target = validate_and_resolve_global_path(manifest.rules_md.path, home);
    if (manifest.rules_md.existed && manifest.rules_md.backup_path && existsSync(manifest.rules_md.backup_path)) {
      assert_backup_file_confined(manifest.rules_md.backup_path, backupRoot);
      write_global_preserving_mode(target.writePath, readFileSync(manifest.rules_md.backup_path), 0o600);
    } else if (!manifest.rules_md.existed && existsSync(target.writePath)) {
      rmSync(target.writePath, { force: true });
    }
  }

  if (manifest.globals_state) {
    validate_and_resolve_global_path(manifest.globals_state.path, home);
    let priorState = { permission: false, blocks: {}, archived_backups: [] };
    if (manifest.globals_state.existed && manifest.globals_state.backup_path && existsSync(manifest.globals_state.backup_path)) {
      assert_backup_file_confined(manifest.globals_state.backup_path, backupRoot);
      priorState = readJson(manifest.globals_state.backup_path, priorState);
    } else if (!manifest.globals_state.existed && !suspendPermission) {
      if (existsSync(manifest.globals_state.path)) rmSync(manifest.globals_state.path, { force: true });
      return;
    }
    if (suspendPermission) {
      priorState = { ...priorState, permission: false };
    }
    writeJson(manifest.globals_state.path, priorState, 0o600);
  }
}

export function confirm_globals(planCode, { env = process.env } = {}) {
  if (!planCode) throw new LosError('invalid_arguments', 'Informe o código do plano em --confirm <código>.');
  const home = env.HOME || homedir();
  const eosHome = env.LOS_HOME || path.join(home, '.lendario-os');
  ensure_inside_home_and_outside_git(eosHome, home, eosHome);
  mkdirSync(eosHome, { recursive: true, mode: 0o700 });

  return with_lock(path.join(eosHome, 'globals.lock'), () => {
    const analysis = analyze_globals({ env });
    if (analysis.plan_code !== planCode) {
      throw new LosError('plan_changed', 'Algum arquivo global mudou desde a prévia. Rode los setup globals novamente.', 'los setup globals');
    }

    const anyHostChange = analysis.hosts.some(h => h.changed);
    const needsMigrationWrite = Boolean(!analysis.hasRulesMd && analysis.proposed_rules_md);
    const hasAbsorbedToArchive = analysis.absorbed_rule_records.length > 0;
    const stateAlreadyActive = analysis.savedState?.permission === true;

    if (!anyHostChange && !needsMigrationWrite && !hasAbsorbedToArchive && stateAlreadyActive) {
      return { status: 'unchanged', plan_code: planCode, hosts: analysis.hosts.map(h => h.host) };
    }

    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backupId = `globals-${stamp}`;
    const { backupRoot, manifest } = create_globals_backup({
      eosHome: analysis.eosHome,
      backupId,
      planCode: analysis.plan_code,
      hostEntries: analysis.hosts,
      absorbedRules: analysis.absorbed_rule_records,
      rulesPath: analysis.rulesPath,
      statePath: analysis.statePath,
    });

    try {
      if (needsMigrationWrite) {
        write_global_preserving_mode(analysis.rulesPath, analysis.proposed_rules_md, 0o600);
      }

      const nextBlocks = { ...(analysis.savedState?.blocks || {}) };
      let writtenCount = 0;

      for (const h of analysis.hosts) {
        const target = validate_and_resolve_global_path(h.abs_path, analysis.home);
        if (h.changed) {
          write_global_preserving_mode(target.writePath, h.proposed_content);
        }
        writtenCount += 1;
        if (env.LOS_TEST_FAIL_GLOBALS_AFTER_FIRST === '1' && writtenCount === 1) {
          throw new Error('simulated mid-flight write failure');
        }
        nextBlocks[h.host] = {
          version: h.downgrade_blocked ? (parse_managed_blocks(h.proposed_content, h.rel_path).los?.version || analysis.version) : analysis.version,
          los_sha256: sha256(h.los_block.replace(/\r\n/g, '\n')),
          personal_sha256: h.personal_block ? sha256(h.personal_block.replace(/\r\n/g, '\n')) : null,
        };
      }

      for (const rf of analysis.absorbed_rule_records) {
        rmSync(rf.abs_path, { force: true });
      }

      const archivedBackups = [...(analysis.savedState?.archived_backups || [])];
      if (analysis.absorbed_rule_records.length > 0) {
        archivedBackups.push({
          backup_id: backupId,
          files: analysis.absorbed_rule_records.map(r => r.rel_path),
        });
      }

      const effectiveRules = analysis.existingRulesMd ?? analysis.proposed_rules_md;
      writeJson(analysis.statePath, {
        permission: true,
        updated_at: new Date().toISOString(),
        rules_sha256: effectiveRules ? sha256(effectiveRules) : null,
        blocks: nextBlocks,
        archived_backups: archivedBackups,
      }, 0o600);

      return {
        status: 'updated',
        plan_code: planCode,
        backup_id: backupId,
        backup_path: backupRoot,
        migrated_rules_md: needsMigrationWrite ? analysis.rulesPath : null,
        archived_rule_files: analysis.absorbed_rule_files,
        hosts: analysis.hosts.map(h => h.host),
      };
    } catch (err) {
      rollback_from_manifest(manifest, backupRoot, analysis.home, { suspendPermission: false });
      throw new LosError('write_failed', `Falha durante a gravação das instruções globais; estado anterior restaurado automaticamente: ${err.message}`);
    }
  });
}

export function restore_globals(backupId, { env = process.env } = {}) {
  if (!backupId) throw new LosError('invalid_arguments', 'Informe o identificador em los setup globals --restore <backup>.');
  if (typeof backupId !== 'string' || path.basename(backupId) !== backupId || backupId === '.' || backupId === '..') {
    throw new LosError('unknown_backup', `Identificador de backup inválido: ${backupId}.`);
  }
  const home = env.HOME || homedir();
  const eosHome = env.LOS_HOME || path.join(home, '.lendario-os');
  ensure_inside_home_and_outside_git(eosHome, home, eosHome);
  mkdirSync(eosHome, { recursive: true, mode: 0o700 });

  return with_lock(path.join(eosHome, 'globals.lock'), () => {
    const backupRoot = path.join(eosHome, 'backups', backupId);
    const manifestPath = path.join(backupRoot, 'manifest.json');
    if (!existsSync(manifestPath)) throw new LosError('unknown_backup', `Backup desconhecido: ${backupId}.`);
    const manifest = readJson(manifestPath, null);
    if (!manifest || manifest.kind !== 'globals') throw new LosError('unknown_backup', `Backup inválido para instruções globais: ${backupId}.`);

    rollback_from_manifest(manifest, backupRoot, home, { suspendPermission: true });
    return {
      status: 'restored',
      backup_id: manifest.backup_id || backupId,
      permission: false,
    };
  });
}

export function remove_globals({ env = process.env } = {}) {
  const home = env.HOME || homedir();
  const eosHome = env.LOS_HOME || path.join(home, '.lendario-os');
  ensure_inside_home_and_outside_git(eosHome, home, eosHome);
  mkdirSync(eosHome, { recursive: true, mode: 0o700 });

  return with_lock(path.join(eosHome, 'globals.lock'), () => {
    const installed = detect_installed_hosts(env, home);
    const statePath = path.join(eosHome, 'globals-state.json');
    const prevState = readJson(statePath, { permission: false, blocks: {}, archived_backups: [] });
    const candidates = [];

    for (const spec of HOST_SPECS) {
      if (!installed.has(spec.host)) continue;
      const full = path.join(home, spec.rel);
      const target = validate_and_resolve_global_path(full, home);
      if (!target.existed) continue;
      const raw = readFileSync(target.writePath, 'utf8');
      const blocks = parse_managed_blocks(raw, `~/${spec.rel}`);
      if (!blocks.los && !blocks.personal) continue;
      const stripped = strip_existing_managed_blocks(raw, blocks);
      candidates.push({ host: spec.host, abs_path: full, write_path: target.writePath, existed: true, stripped });
    }

    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backupId = `globals-remove-${stamp}`;
    const { backupRoot, manifest } = create_globals_backup({
      eosHome,
      backupId,
      hostEntries: candidates,
      statePath,
    });

    try {
      let count = 0;
      for (const c of candidates) {
        write_global_preserving_mode(c.write_path, c.stripped);
        count += 1;
        if (env.LOS_TEST_FAIL_GLOBALS_AFTER_FIRST === '1' && count === 1) {
          throw new Error('simulated remove write failure');
        }
      }

      writeJson(statePath, {
        ...prevState,
        permission: false,
        blocks: {},
        removed_at: new Date().toISOString(),
      }, 0o600);

      const archivedList = prevState.archived_backups || [];
      const archived_rules_notice = archivedList.length
        ? `Regras consolidadas permanecem em ~/.lendario-os/rules.md; para devolver arquivos arquivados anteriormente a ~/.claude/rules/, use: ${archivedList.map(a => `los setup globals --restore ${a.backup_id} (${a.files.join(', ')})`).join('; ')}.`
        : null;

      return {
        status: 'removed',
        backup_id: backupId,
        backup_path: backupRoot,
        hosts: candidates.map(c => c.host),
        permission: false,
        archived_rules_notice,
      };
    } catch (err) {
      rollback_from_manifest(manifest, backupRoot, home, { suspendPermission: false });
      throw new LosError('write_failed', `Falha ao remover blocos globais; estado anterior restaurado: ${err.message}`);
    }
  });
}

export function sync_globals_on_session_start({ env = process.env } = {}) {
  const home = env.HOME || homedir();
  const eosHome = env.LOS_HOME || path.join(home, '.lendario-os');
  ensure_inside_home_and_outside_git(eosHome, home, eosHome);
  const statePath = path.join(eosHome, 'globals-state.json');
  if (!existsSync(statePath)) return { synced: false, reason: 'no_permission', skipped_edited: [] };
  const saved = readJson(statePath, null);
  if (!saved || saved.permission !== true) return { synced: false, reason: 'no_permission', skipped_edited: [] };

  return with_lock(path.join(eosHome, 'globals.lock'), () => {
    const current = readJson(statePath, null);
    if (!current || current.permission !== true) return { synced: false, reason: 'no_permission', skipped_edited: [] };

    const version = env.LOS_SETUP_VERSION_OVERRIDE || PLUGIN_MANIFEST.version;
    const rulesPath = path.join(eosHome, 'rules.md');
    if (existsSync(rulesPath)) validate_and_resolve_global_path(rulesPath, home);
    const rulesText = existsSync(rulesPath) ? readFileSync(rulesPath, 'utf8') : null;
    const personalBlockLf = build_personal_block(rulesText);
    const installed = detect_installed_hosts(env, home);

    const pendingWrites = [];
    const skipped_edited = [];

    for (const spec of HOST_SPECS) {
      if (!installed.has(spec.host)) continue;
      const full = path.join(home, spec.rel);
      const target = validate_and_resolve_global_path(full, home);
      if (!target.existed) continue;
      const raw = readFileSync(target.writePath, 'utf8');
      const blocks = parse_managed_blocks(raw, `~/${spec.rel}`);
      const savedHost = current.blocks?.[spec.host] || null;

      // R9: Never write into a file that never had an installed LOS block
      if (!blocks.los && !savedHost?.los_sha256) continue;

      const diskLosSha = blocks.los ? sha256(blocks.los.raw.replace(/\r\n/g, '\n')) : null;
      const diskPersonalSha = blocks.personal ? sha256(blocks.personal.raw.replace(/\r\n/g, '\n')) : null;

      // R11: Detect hand-edited, hand-deleted, or hand-added blocks; pause auto-update and emit warning!
      const losEdited = !savedHost?.los_sha256 || savedHost.los_sha256 !== diskLosSha;
      const personalEdited = (savedHost?.personal_sha256 ?? null) !== diskPersonalSha;
      if (losEdited || personalEdited) {
        skipped_edited.push(`~/${spec.rel}`);
        continue;
      }

      // R10: Never downgrade newer version
      let targetLosLf = build_los_block(spec.host, version);
      let effectiveVer = version;
      if (blocks.los.version && compare_product_version(version, blocks.los.version) < 0) {
        targetLosLf = blocks.los.raw.replace(/\r\n/g, '\n');
        effectiveVer = blocks.los.version;
      }

      const targetLosSha = sha256(targetLosLf);
      const targetPersonalSha = personalBlockLf ? sha256(personalBlockLf) : null;
      if (targetLosSha === diskLosSha && targetPersonalSha === diskPersonalSha) continue;

      const eol = detect_eol(raw);
      const newEos = adapt_eol(targetLosLf, eol);
      const newPersonal = personalBlockLf ? adapt_eol(personalBlockLf, eol) : null;

      // Replace each block at its own exact [start, end] span so user text BETWEEN blocks is preserved byte-for-byte! (R6)
      let updated;
      if (blocks.personal && newPersonal) {
        const edits = [
          { start: blocks.los.start, end: blocks.los.end, text: newEos },
          { start: blocks.personal.start, end: blocks.personal.end, text: newPersonal },
        ].sort((a, b) => b.start - a.start);
        updated = raw;
        for (const ed of edits) updated = updated.slice(0, ed.start) + ed.text + updated.slice(ed.end);
      } else if (blocks.personal && !newPersonal) {
        // Remove personal block cleanly at its own span while updating los block at its own span
        const withEos = blocks.los.start < blocks.personal.start
          ? (() => {
            const afterPersonal = strip_one_sep_start(raw.slice(blocks.personal.end));
            const mid = raw.slice(blocks.los.end, blocks.personal.start);
            const cleanMid = /\S/.test(mid) ? mid : (afterPersonal ? eol + eol : eol);
            return raw.slice(0, blocks.los.start) + newEos + cleanMid + afterPersonal;
          })()
          : (() => {
            const beforePersonal = raw.slice(0, blocks.personal.start);
            const mid = strip_one_sep_start(raw.slice(blocks.personal.end, blocks.los.start));
            return beforePersonal + mid + newEos + raw.slice(blocks.los.end);
          })();
        updated = withEos;
      } else {
        const stack = [newEos, newPersonal].filter(Boolean).join(eol + eol);
        updated = raw.slice(0, blocks.los.start) + stack + raw.slice(blocks.los.end);
      }

      pendingWrites.push({
        host: spec.host,
        abs_path: full,
        write_path: target.writePath,
        existed: true,
        updated,
        effectiveVer,
        targetLosSha,
        targetPersonalSha,
      });
    }

    const warning = skipped_edited.length
      ? `Global instructions: hand-edited block preserved in ${skipped_edited.join(', ')}; run los setup globals to review and confirm.`
      : null;

    if (!pendingWrites.length) {
      return { synced: false, reason: skipped_edited.length ? 'hand_edited' : 'up_to_date', skipped_edited, warning };
    }

    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backupId = `globals-sync-${stamp}`;
    const { backupRoot, manifest } = create_globals_backup({
      eosHome,
      backupId,
      hostEntries: pendingWrites,
      statePath,
    });

    try {
      let count = 0;
      const nextBlocks = { ...(current.blocks || {}) };
      for (const pw of pendingWrites) {
        write_global_preserving_mode(pw.write_path, pw.updated);
        count += 1;
        if (env.LOS_TEST_FAIL_GLOBALS_AFTER_FIRST === '1' && count === 1) {
          throw new Error('simulated session sync failure');
        }
        nextBlocks[pw.host] = {
          version: pw.effectiveVer,
          los_sha256: pw.targetLosSha,
          personal_sha256: pw.targetPersonalSha,
        };
      }
      writeJson(statePath, {
        ...current,
        updated_at: new Date().toISOString(),
        rules_sha256: rulesText ? sha256(rulesText) : null,
        blocks: nextBlocks,
      }, 0o600);
      return { synced: true, backup_id: backupId, hosts: pendingWrites.map(w => w.host), skipped_edited, warning };
    } catch (err) {
      rollback_from_manifest(manifest, backupRoot, home, { suspendPermission: false });
      return { synced: false, error: err.message, skipped_edited, warning };
    }
  });
}

export function globals_doctor_check({ env = process.env } = {}) {
  const analysis = analyze_globals({ env });
  const hosts = {};
  for (const h of analysis.hosts) hosts[h.host] = h.status;
  return {
    name: 'global_instructions',
    ok: true,
    ...(Object.values(hosts).some(s => s !== 'current') ? { warning: 'globals_not_aligned' } : {}),
    detail: {
      permission: Boolean(analysis.savedState?.permission),
      hosts,
      command: 'los setup globals',
    },
  };
}

export function globals_cli(root, args, parse) {
  const { values } = parse(args, {
    'dry-run': { type: 'boolean' },
    confirm: { type: 'string' },
    restore: { type: 'string' },
    remove: { type: 'boolean' },
  });
  const modes = [values.confirm && 'confirm', values.restore && 'restore', values.remove && 'remove', values['dry-run'] && 'dry'].filter(Boolean);
  if (modes.length > 1) {
    throw new LosError('conflicting_arguments', 'Use apenas uma opção entre --dry-run, --confirm, --restore e --remove.');
  }
  if (values.confirm) return confirm_globals(values.confirm);
  if (values.restore) return restore_globals(values.restore);
  if (values.remove) return remove_globals();
  return preview_globals();
}
