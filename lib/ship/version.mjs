// One version per project. Only a release changes it, one step at a time.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { LosError, git, project_files, resolveCommit } from '../git.mjs';
import { project_path } from '../store.mjs';
import { field } from './evidence.mjs';

const CHANGELOG = 'CHANGELOG.md';
const LEGACY = '## Numeração antiga';
const STEPS = ['patch', 'minor', 'major'];
const plugin_manifest = /(?:^|\/)\.(?:claude|codex|antigravity)-plugin\/plugin\.json$/;
const not_shipped = /(?:^|\/)(?:node_modules|vendor|tests?|__tests__|fixtures|examples?|docs?|snapshots)\//i;
const approved = /^Número aprovado por .+ em \d{2}\/\d{2}\/\d{4}: "[^"]{3,}"$/m;
const invalid = message => new LosError('invalid_arguments', message, 'los help');

function numbers(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version ?? '');
  if (!match) throw new LosError('unsupported_version', `“${version}” não segue o formato 1.2.3. Pré-lançamentos precisam da ferramenta do projeto.`);
  return match.slice(1).map(Number);
}

const lower = (a, b) => {
  const [x, y] = [numbers(a), numbers(b)];
  const i = x.findIndex((n, k) => n !== y[k]);
  return i >= 0 && x[i] < y[i];
};

/** A tag that already exists is never reused, so the next number skips it. */
function step(version, kind, tags) {
  let [major, minor, patch] = numbers(version);
  if (kind === 'major') [major, minor, patch] = [major + 1, 0, 0];
  else if (kind === 'minor') [minor, patch] = [minor + 1, 0];
  else patch++;
  while (tags.has(`v${major}.${minor}.${patch}`)) patch++;
  return `${major}.${minor}.${patch}`;
}

function parse_json(text, name) {
  try {
    const data = JSON.parse(text);
    if (data && typeof data === 'object') return data;
  } catch { /* reported below */ }
  throw new LosError('invalid_manifest', `${name} não contém um JSON válido.`);
}

const working_tree = root => ({
  names: project_files(root),
  read: name => {
    const file = project_path(root, ...name.split('/'));
    return existsSync(file) ? readFileSync(file, 'utf8') : null;
  },
});

const at_commit = (root, sha) => {
  const names = git(root, ['ls-tree', '-r', '--name-only', '-z', sha]).split('\0').filter(Boolean);
  // git() trims the output. Version and notes do not depend on outer blank lines.
  return { names, read: name => names.includes(name) ? git(root, ['show', `${sha}:${name}`]) : null };
};

const plain_name = file => String(file.data.name ?? '').replace(/^@[^/]+\//, '').trim();

/** Root package.json leads. Plugin manifests follow it when they share its name, with or without a scope. Any other plugin has its own version. */
function versions({ names, read }) {
  const load = name => { const text = read(name); return text === null ? null : { name, text, data: parse_json(text, name) }; };
  const root_package = load('package.json');
  const plugins = names.filter(name => plugin_manifest.test(name) && !not_shipped.test(name)).map(load).filter(file => file?.data.version);
  const main = root_package?.data.version ? root_package : plugins[0];
  if (!main) return null;
  const files = [main, ...plugins.filter(file => file !== main && plain_name(file) === plain_name(main))];
  const lock = main === root_package ? load('package-lock.json') : null;
  if (lock?.data.version) files.push(lock);
  const found = files.map(({ name, data }) => ({ name, version: data.version }));
  if (lock?.data.packages?.['']?.version) found.push({ name: lock.name, version: lock.data.packages[''].version });
  return {
    version: main.data.version, files,
    mismatched: found.filter(file => file.version !== main.data.version),
    independent: plugins.filter(file => !files.includes(file)).map(file => file.name),
  };
}

/** Tells, line by line, whether the text is inside a code fence. */
function fences() {
  let open = null;
  return line => {
    const mark = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (!open) { open = mark ?? null; return Boolean(mark); }
    if (mark && mark[0] === open[0] && mark.length >= open.length && line.trim() === mark) open = null;
    return true;
  };
}

/** Starts a part at each second-level heading, except inside a code fence. */
function split_sections(text) {
  const parts = [''];
  const fenced = fences();
  for (const line of text.split(/(?<=\n)/)) {
    if (!fenced(line) && line.startsWith('## ')) parts.push('');
    parts[parts.length - 1] += line;
  }
  return parts;
}

function changelog(text) {
  const source = text ?? '';
  const [head, ...parts] = split_sections(source.replaceAll('\r\n', '\n'));
  const sections = parts.map(part => {
    const [heading] = part.split('\n', 1);
    const body = part.slice(heading.length).trim();
    return { heading, body, raw: part, version: /^## \[?v?(\d+\.\d+\.\d+)\]?(?=\s|$)/.exec(heading)?.[1] ?? null };
  });
  return {
    head, sections, eol: source.includes('\r\n') ? '\r\n' : '\n',
    pending: sections.find(({ heading }) => /^## \[?(?:Não publicado|Unreleased)\]?\s*$/i.test(heading)),
    legacy: sections.find(({ heading }) => heading.trim() === LEGACY),
    of: version => sections.find(section => section.version === version),
  };
}

const link_reference = /^\[[^\]]+\]: \S+$/gm;
const notes_of = section => section?.body.replace(approved, '').replace(link_reference, '').trim() ?? '';
// Subheadings alone say nothing about what changed.
const has_notes = section => notes_of(section).split('\n').some(line => line.trim() && !/^#{1,6}(?:\s|$)/.test(line));
const line_count = section => notes_of(section).split('\n').filter(line => line.trim()).length;
const dated = section => /\d{4}-\d{2}-\d{2}/.test(section?.heading ?? '');
const version_tags = root => new Set(git(root, ['tag', '--list', 'v*']).split('\n').filter(tag => /^v\d+\.\d+\.\d+$/.test(tag)));
const current_branch = root => git(root, ['branch', '--show-current']);

function current(root) {
  const tree = working_tree(root);
  const state = versions(tree);
  if (!state) throw new LosError('no_version', 'Nenhum package.json da raiz ou plugin.json com versão foi encontrado.');
  numbers(state.version);
  return { ...state, log: changelog(tree.read(CHANGELOG)) };
}

const mismatch = state => state.mismatched.length ? [{ code: 'version_mismatch',
  message: `A versão é ${state.version}, mas há outra em ${state.mismatched.map(file => `${file.name} (${file.version})`).join(', ')}.` }] : [];

function check_base(root, ref, branch, own_tag) {
  const sha = resolveCommit(root, ref);
  if (!sha) throw new LosError('unknown_ref', 'Use uma revisão presente no Git deste projeto.', 'git fetch');
  const state = current(root);
  const { version, log } = state;
  const base_tree = at_commit(root, sha);
  const base = versions(base_tree);
  const from = base?.version ?? null;
  const base_log = changelog(base_tree.read(CHANGELOG));
  const problems = mismatch(state);
  const add = (code, message) => problems.push({ code, message });

  const detached = state.independent.filter(name => base?.files.some(file => file.name === name));
  if (detached.length) add('manifest_detached', `${detached.join(', ')} seguia a versão do projeto e trocou de nome. Use o mesmo nome do manifesto principal.`);

  if (version === from) {
    const extra = log.sections.filter(section => section.version && !base_log.of(section.version));
    if (extra.length) add('section_without_version', `O changelog abre ${extra.map(s => s.version).join(', ')} sem uma release. Escreva em “Não publicado”.`);
    // Git can place a pending note inside a published section when an old branch is merged.
    const grown = base_log.sections.filter(old => old !== base_log.pending && (old.version || old === base_log.legacy))
      .filter(old => line_count(log.sections.find(section => section.heading === old.heading)) > line_count(old));
    if (grown.length) add('released_notes_changed', `Há notas novas em ${grown.map(old => old.heading.slice(3)).join(', ')}, que já saiu. Mova para “Não publicado”.`);
    return { ok: !problems.length, kind: 'none', from, to: version, problems };
  }

  const section = log.of(version);
  const tags = version_tags(root);
  tags.delete(own_tag);
  let kind = 'first';
  if (from !== null) {
    kind = STEPS.find(name => step(from, name, tags) === version) ?? null;
    // A restart is only valid while the new number is absent from the base and the old one is filed apart.
    if (!kind && lower(version, from) && !base_log.of(version)
      && log.legacy?.raw.split('\n').some(line => line.startsWith(`### ${from} `) || line === `### ${from}` || line.startsWith(`### [${from}]`))) kind = 'restart';
  }
  if (tags.has('v' + version)) add('version_taken', `A tag v${version} já existe. Um número publicado não volta.`);
  else if (!kind) add('version_jump', `De ${from} só se passa para ${STEPS.map(name => step(from, name, tags)).join(', ')}. Para recomeçar a contagem use --restart.`);
  if (STEPS.includes(kind) && tags.size && !tags.has('v' + from)) add('previous_untagged', `A ${from} ainda não tem a tag v${from}. Publique essa versão antes de abrir outra.`);
  if (branch !== `release/${version}`) {
    add('version_outside_release', `Só a branch release/${version} pode mudar a versão. Aqui, deixe ${from ?? 'a versão'} e escreva em “Não publicado”.`);
  }
  if (['minor', 'major', 'restart'].includes(kind) && !approved.test(section?.body ?? '')) {
    add('approval_missing', `Passar de ${from} para ${version} exige no changelog a linha: Número aprovado por NOME em DD/MM/AAAA: "palavras".`);
  }
  if (!dated(section) || !has_notes(section)) add('notes_missing', `O changelog precisa da seção “## ${version} (AAAA-MM-DD)” com as mudanças.`);
  return { ok: !problems.length, kind, from, to: version, problems };
}

/** The latest commit on this line of history that still had another version. */
function before_version(root, main, version) {
  for (const sha of git(root, ['log', '--first-parent', '--format=%H', 'HEAD']).split('\n')) {
    let found = null;
    try { found = JSON.parse(git(root, ['show', `${sha}:${main}`])).version ?? null; } catch { /* absent in this commit */ }
    if (found !== version) return sha;
  }
  return null;
}

function check_tag(root, tag) {
  const sha = resolveCommit(root, `refs/tags/${tag}`);
  if (!sha) throw new LosError('unknown_ref', `A tag ${tag} não existe neste clone.`, 'git fetch --tags');
  const state = current(root);
  const problems = mismatch(state);
  const add = (code, message) => problems.push({ code, message });
  const section = state.log.of(state.version);
  if (tag !== 'v' + state.version) add('tag_mismatch', `A tag diz ${tag}, e os arquivos dizem ${state.version}.`);
  if (sha !== resolveCommit(root)) add('tag_elsewhere', `A tag ${tag} aponta para outro commit.`);
  if (!dated(section) || !has_notes(section)) add('notes_missing', `O changelog não tem as mudanças da ${state.version}.`);
  // A direct push skips the pull request, so the tag repeats the same rules against the version before it.
  if (!problems.length) {
    const before = before_version(root, state.files[0].name, state.version);
    if (before) problems.push(...check_base(root, before, 'release/' + state.version, tag).problems);
  }
  return { ok: !problems.length, tag, version: state.version, revision: sha, notes: section?.body ?? '', problems };
}

/** Range of the string value at a key path. A nested "version", such as an npm script, is never touched. */
function value_range(text, wanted) {
  const stack = [];
  const token = /"(?:[^"\\]|\\.)*"|[{}[\]:,]/g;
  let expecting_key = false;
  for (let match; (match = token.exec(text));) {
    const [part] = match;
    if (part === '{' || part === '[') { stack.push({ object: part === '{', key: null }); expecting_key = part === '{'; }
    else if (part === '}' || part === ']') { stack.pop(); expecting_key = false; }
    else if (part === ',') expecting_key = Boolean(stack.at(-1)?.object);
    else if (part === ':') expecting_key = false;
    else if (expecting_key) stack.at(-1).key = JSON.parse(part);
    else if (stack.length === wanted.length && stack.every((level, i) => level.object && level.key === wanted[i])) return [match.index, token.lastIndex];
  }
  return null;
}

function with_version({ name, text, data }, to) {
  const expected = structuredClone(data);
  expected.version = to;
  const paths = [['version']];
  if (name === 'package-lock.json' && data.packages?.['']?.version) {
    expected.packages[''].version = to;
    paths.push(['packages', '', 'version']);
  }
  let next = text;
  for (const wanted of paths) {
    const [start, end] = value_range(next, wanted) ?? [0, 0];
    next = `${next.slice(0, start)}"${to}"${next.slice(end)}`;
  }
  let same = false;
  try { same = isDeepStrictEqual(JSON.parse(next), expected); } catch { /* reported below */ }
  if (!same) throw new LosError('unsafe_edit', `Não consegui trocar só a versão em ${name}. Edite esse arquivo à mão.`);
  return next;
}

/** Keep a Changelog ends with comparison links. Updates them only when the unreleased link exists. */
const with_links = (text, from, to) => text.replace(/^(\[(?:Unreleased|Não publicado)\]: )(\S+\/compare\/)\S+$/im,
  (_, label, url) => `${label}${url}v${to}...HEAD\n[${to}]: ${url}v${from}...v${to}`);

function demote(raw) {
  const fenced = fences();
  return raw.split('\n').map(line => fenced(line) ? line : line.replace(/^(#{2,5}) /, '#$1 ')).join('\n');
}

function with_release(log, from, to, approval, restart) {
  const day = new Date().toLocaleDateString('sv-SE');
  const body = [approval, log.pending.body].filter(Boolean).join('\n\n');
  const rest = log.sections.filter(section => section !== log.pending);
  const bracketed = rest.some(section => section.heading.startsWith('## ['));
  const heading = bracketed ? `## [${to}] - ${day}` : `## ${to} (${day})`;
  const opening = `${log.head}${log.pending.heading}\n\n${heading}\n\n${body}\n\n`;
  const finish = text => with_links(text.trimEnd() + '\n', from, to).replaceAll('\n', log.eol);
  if (!restart) return finish(opening + rest.map(section => section.raw).join(''));
  const old = rest.filter(section => section !== log.legacy).map(section => demote(section.raw)).join('');
  const kept = log.legacy ? log.legacy.raw.slice(LEGACY.length).trim() : '';
  return finish(`${opening}${LEGACY}\n\nEstes números vieram antes do recomeço em ${to}. Os que têm tag não voltam a ser usados.\n\n${old.trimEnd()}\n${kept ? `\n${kept}\n` : ''}`);
}

function prepare(root, values) {
  const state = current(root);
  const { version: from, log } = state;
  const restart = values.restart !== undefined;
  const tags = version_tags(root);
  const kind = restart ? 'restart' : values.next;
  if (!restart && !STEPS.includes(kind)) throw invalid('Use --next patch, minor ou major.');
  if (restart) {
    numbers(values.restart);
    if (!lower(values.restart, from) || tags.has('v' + values.restart)) throw invalid(`O recomeço precisa ser menor que ${from} e ainda sem tag.`);
  }
  if (state.mismatched.length) throw new LosError('version_mismatch', mismatch(state)[0].message);
  let approval = '';
  if (kind !== 'patch') {
    if (!values.by || !values.statement) {
      throw new LosError('approval_required', 'Só o patch sobe sem decisão da pessoa. Peça a aprovação e informe --by e --statement com as palavras dela.');
    }
    const statement = field(values.statement, '--statement').replaceAll('"', '');
    approval = `Número aprovado por ${field(values.by, '--by')} em ${new Date().toLocaleDateString('pt-BR')}: "${statement}"`;
    if (!approved.test(approval)) throw invalid('Informe em --statement as palavras da pessoa.');
  }
  if (!restart && tags.size && !tags.has('v' + from)) {
    throw new LosError('previous_untagged', `A ${from} ainda não tem a tag v${from}. Publique essa versão antes de abrir outra.`, 'git fetch --tags');
  }
  if (!has_notes(log.pending)) throw new LosError('nothing_to_release', 'Escreva as mudanças em “## Não publicado” no CHANGELOG.md antes de subir a versão.');
  const to = restart ? values.restart : step(from, kind, tags);
  const branch = 'release/' + to;
  const result = { kind, from, to, branch, files: [...state.files.map(file => file.name), CHANGELOG], notes: log.pending.body, written: false };
  // Computed before the preview returns, so an edit that cannot be made is known early.
  const edits = [...state.files.map(file => [file.name, with_version(file, to)]), [CHANGELOG, with_release(log, from, to, approval, restart)]];
  if (!values.confirm) return { ...result, next: `git switch -c ${branch} e repita com --confirm` };
  if (current_branch(root) !== branch) throw new LosError('wrong_branch', `Uma versão nova nasce em ${branch}.`, `git switch -c ${branch}`);
  for (const [name, text] of edits) writeFileSync(project_path(root, ...name.split('/')), text);
  return { ...result, written: true, next: 'los ship version --check --base <branch principal>' };
}

function report(root) {
  const state = current(root);
  const tags = version_tags(root);
  const [main] = state.files;
  const branches = git(root, ['for-each-ref', '--format=%(refname)%09%(refname:short)%09%(symref)', '--no-merged', 'HEAD', 'refs/heads', 'refs/remotes'])
    .split('\n').filter(Boolean).flatMap(row => {
      const [ref, branch, link] = row.split('\t');
      if (link) return [];
      let version;
      try { version = JSON.parse(git(root, ['show', `${ref}:${main.name}`])).version; } catch { return []; }
      return version && version !== state.version ? [{ branch, version }] : [];
    });
  const today = new Date().toLocaleDateString('sv-SE');
  const warnings = [];
  if (!tags.has('v' + state.version)) warnings.push({ code: 'untagged', message: `A ${state.version} não tem a tag v${state.version} neste clone.` });
  if (branches.length) warnings.push({ code: 'competing_versions', message: 'Outras branches trazem outro número. Ao integrar, vale o da branch principal.' });
  if (state.log.sections.some(section => section.version && section.heading.includes(today))) {
    warnings.push({ code: 'released_today', message: 'Já existe uma versão com a data de hoje. Junte as mudanças, salvo se for uma correção urgente.' });
  }
  return { version: state.version, tag: tags.has('v' + state.version) ? 'v' + state.version : null,
    files: state.files.map(file => file.name), independent: state.independent, unreleased: state.log.pending?.body ?? '',
    branches, problems: mismatch(state), warnings };
}

export function version(root, args, parse) {
  const text = { type: 'string' };
  const flag = { type: 'boolean' };
  const { values, positionals } = parse(args, { next: text, restart: text, by: text, statement: text, confirm: flag, check: flag, base: text, tag: text, branch: text });
  const writing = values.next !== undefined || values.restart !== undefined;
  const usage = 'Use ship version, ship version --next patch|minor|major, --restart X.Y.Z ou --check com --base REF ou --tag TAG.';
  if (positionals.length || (values.next !== undefined && values.restart !== undefined) || (writing && values.check)
    || (!writing && (values.confirm || values.by || values.statement)) || (!values.check && (values.base || values.tag || values.branch))) throw invalid(usage);
  if (writing) return prepare(root, values);
  if (!values.check) return report(root);
  if (Boolean(values.base) === Boolean(values.tag)) throw invalid(usage);
  const result = values.tag ? check_tag(root, field(values.tag, '--tag')) : check_base(root, field(values.base, '--base'), values.branch ?? current_branch(root));
  if (!result.ok) process.exitCode = 1;
  return result;
}
