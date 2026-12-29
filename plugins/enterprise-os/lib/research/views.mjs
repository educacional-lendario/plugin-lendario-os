import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { authorship } from '../signature.mjs';
import { EosError, project_environment, repoRoot } from '../git.mjs';
import { machineConfigFile, project_path, readJson, receipt_path, sha256, SLUG, with_lock, write_atomic } from '../store.mjs';

const output = 'doc/index.html';
const text = { type: 'string' };

function invalid() {
  throw new EosError('invalid_arguments', 'Use eos research views TEMA --input HTML --title NOME [--part ID --label NOME] [--model MODELO --source ARQUIVO [--request ID] [--open|--no-open]] ou views --check.');
}

export function load_catalog(html) {
  if (html === null) return { topics: [] };
  const stamp = html.match(/<!-- enterprise-os:views v1 ([a-f0-9]{64}) -->\n$/);
  const saved = html.match(/<script type="application\/json" id="views-data">(.+?)<\/script>/s);
  if (!stamp || !saved || sha256(html.slice(0, stamp.index)) !== stamp[1]) {
    throw new EosError('views_conflict', 'O menu foi editado à mão ou pertence a outro documento. Preserve o original.', output);
  }
  return JSON.parse(saved[1]);
}

// The menu name says what the analysis is about. A question or a teaser belongs inside the page, if anywhere.
export function clear_name(value) {
  const name = value?.trim();
  if (!name || name.length > 60 || /[?？\n]/.test(name)) {
    throw new EosError('unclear_title', 'O nome no menu precisa dizer do que a análise trata, em até 60 caracteres e sem pergunta. Exemplo: "Passagem de trabalho entre agentes", não "Quem pode escrever após 121 segundos?". Use --title.');
  }
  return name;
}

function rename_topic(catalog, id, title) {
  const name = clear_name(title);
  const topic = catalog.topics.find(item => item.id === id);
  if (!topic && !catalog.snapshots?.some(item => item.topic === id) || id === 'architecture') throw new EosError('unknown_view', 'Assunto ausente no menu.', id);
  const twin = [...catalog.topics, ...(catalog.snapshots ?? []).map(item => ({ id: item.topic, title: catalog.names?.[item.topic] ?? item.title }))]
    .find(item => item.id !== id && item.id !== 'architecture' && same_name(item.title, name));
  if (twin) throw new EosError('duplicate_view', 'Outra análise já usa este nome.', twin.id);
  if (topic) topic.title = name;
  (catalog.names ??= {})[id] = name;
  return '#' + id + '/' + (topic?.pages[0].id ?? '@map');
}

const same_name = (a, b) => a.trim().toLocaleLowerCase('pt-BR') === b.trim().toLocaleLowerCase('pt-BR');

function update_topic(catalog, id, { input, title, part = 'main', label }, root) {
  if (SLUG.test(id) && !input && title !== undefined && part === 'main' && label === undefined) return rename_topic(catalog, id, title);
  if (!SLUG.test(id) || id === 'architecture' || !SLUG.test(part) || !input || title?.trim() === '' || label?.trim() === '') invalid();
  const source = path.resolve(input);
  if (source === path.join(root,output) || !statSync(source, { throwIfNoEntry: false })?.isFile() || !/\.html?$/i.test(source)) invalid();
  const resolved = realpathSync(source);
  if (['doc','docs'].some(folder => resolved === path.join(root,folder,'architecture.html'))) invalid();
  const html = readFileSync(source, 'utf8');
  const active = project_path(root,architecture_folder(root),'architecture.html');
  if (existsSync(active) && readFileSync(active,'utf8') === html) invalid();
  if (!/<(?:!doctype\s+html|html)\b/i.test(html) || /<!-- enterprise-os:views v1 /.test(html)) invalid();
  let topic = catalog.topics.find(item => item.id === id);
  const name = title === undefined ? topic?.title : topic?.title === title.trim() ? topic.title : clear_name(title);
  if (!name) invalid();
  const known = topic || catalog.snapshots?.some(item => item.topic === id);
  const same_title = catalog.topics.find(item => item.id !== id && same_name(item.title, name)) ??
    (!known && catalog.snapshots?.find(item => item.topic !== 'architecture' && same_name(item.title, name)));
  if (same_title) throw new EosError('duplicate_view', 'Este assunto já existe. Atualize a visão pelo mesmo identificador.', same_title.topic ?? same_title.id);
  if (!topic) {
    topic = { id, title: name, pages: [] };
    catalog.topics.push(topic);
  }
  topic.title = name;
  if (catalog.names?.[id]) catalog.names[id] = name;
  delete topic.archived;
  const page = topic.pages.find(item => item.id === part);
  const caption = label?.trim() ?? page?.label ?? (part === 'main' ? 'Estudo' : null);
  if (!caption) invalid();
  for (const item of catalog.topics) {
    for (const other of item.pages) {
      if (other !== page && (other.html === html || (item === topic && other.label === caption))) {
        throw new EosError('duplicate_view', 'A visão já existe. Atualize o endereço original.', item.id + '/' + other.id);
      }
    }
  }
  let origin;
  if (resolved.startsWith(root + path.sep)) {
    const receipt = readJson(receipt_path(root,resolved),[])?.at(-1);
    if (receipt && receipt.content_sha256 === sha256(html)) {
      const { model, model_source, harness, harness_source, session, generated_at, recorded_at, time_source,
        eos_version, commit, branch, uncommitted_changes, inputs } = receipt;
      origin = { model, model_source, harness, harness_source, session, generated_at, recorded_at, time_source,
        eos_version, commit, branch, uncommitted_changes, inputs };
    }
  }
  if (!page) topic.pages.push({ id: part, label: caption, html, origin });
  else {
    page.label = caption;
    if (page.html !== html) {
      page.before = page.html;
      page.before_origin = page.origin;
      page.html = html;
      page.origin = origin;
    } else if (!page.origin && origin) page.origin = origin;
  }
  return '#' + id + '/' + part;
}

export function read_snapshot(html) {
  const stamp = html.match(/<!-- enterprise-os:architecture (?:v2 )?([a-f0-9]{64}) -->\n$/);
  const data = html.match(/<script type="application\/json" id="architecture-data">(.+?)<\/script>/s);
  if (!stamp || !data || sha256(html.slice(0, stamp.index)) !== stamp[1]) return null;
  try { return JSON.parse(data[1]); } catch { return null; }
}

function snapshot_info(topic, name, html) {
  const model = read_snapshot(html);
  const hash = sha256(html);
  if (!model?.maps?.[0]?.title || !name.endsWith('-' + hash.slice(0, 12) + '.html')) {
    throw new EosError('snapshot_conflict', 'O retrato está incompleto ou foi editado. Preserve o arquivo e confira a origem.', topic+'/'+name);
  }
  const { signature, ...content } = model;
  const edition = sha256(JSON.stringify(content) + html.slice(html.indexOf('</script>', html.indexOf('id="architecture-data"')), html.lastIndexOf('<!-- enterprise-os:architecture')));
  return { topic, title: model.subject ?? model.maps[0].title, named: Boolean(model.subject), revision: model.revision, timestamp: name.slice(0, 18),
    file: 'snapshots/' + topic + '/' + name, hash, edition, harness: signature?.harness || null,
    generated_at:typeof signature?.generated_at === 'string' ? signature.generated_at : null };
}

function scan(dir, names = {}) {
  const base = project_path(dir, 'snapshots');
  const records = [];
  if (!existsSync(base)) return records;
  for (const entry of readdirSync(base, { withFileTypes: true })) {
    if (!SLUG.test(entry.name)) continue;
    const folder = project_path(base, entry.name);
    if (!entry.isDirectory()) continue;
    for (const name of readdirSync(folder)) {
      if (!/^\d{4}-\d{2}-\d{2}T\d{6}Z-[a-f0-9]{12}\.html$/.test(name)) continue;
      const file = project_path(folder, name);
      if (!statSync(file).isFile()) throw new EosError('snapshot_conflict', 'O retrato não é um arquivo regular.');
      const info = snapshot_info(entry.name, name, readFileSync(file, 'utf8'));
      records.push(names[entry.name] ? { ...info, title: names[entry.name], named: true } : info);
    }
  }
  return records.sort((a,b) => b.timestamp.localeCompare(a.timestamp) || (b.generated_at ?? '').localeCompare(a.generated_at ?? '') || b.file.localeCompare(a.file));
}

// Superseded editions leave the project, where they would read as current documentation, but are never deleted.
const store = (root, file) => project_path(path.dirname(machineConfigFile()), 'editions', sha256(path.resolve(root)), ...file.split('/').slice(1));

function retire_editions(root, records) {
  const kept = new Map();
  const retired = [];
  for (const item of records) {
    if (!kept.has(item.topic)) { kept.set(item.topic, item); continue; }
    const file = project_path(root, 'doc', ...item.file.split('/'));
    const html = readFileSync(file, 'utf8');
    if (sha256(html) !== item.hash) throw new EosError('snapshot_conflict', 'A edição mudou durante a atualização. Preserve o arquivo e tente novamente.', item.file);
    const target = store(root, item.file);
    if (!existsSync(target)) write_atomic(target, html, 0o600);
    if (readFileSync(target, 'utf8') !== html) throw new EosError('snapshot_conflict', 'O acervo já tem outro conteúdo com este nome.', target);
    unlinkSync(file);
    retired.push(item);
  }
  return { current: [...kept.values()], retired };
}

export function archive_report(root, topic, html, at) {
  if (!SLUG.test(topic)) invalid();
  const dir = project_path(root, 'doc');
  const stamp = at.toISOString().slice(0,19).replaceAll(':','') + 'Z';
  const name = stamp + '-' + sha256(html).slice(0,12) + '.html';
  const relative = 'doc/snapshots/' + topic + '/' + name;
  const info = snapshot_info(topic, name, html);
  const folder = project_path(dir, 'snapshots', topic);
  const match = scan(dir).find(item => item.topic === topic);
  if (match?.edition === info.edition) return 'doc/' + match.file;
  if (!match && topic !== 'architecture') {
    const twin = scan(dir).find(item => item.topic !== 'architecture' && same_name(item.title, info.title));
    if (twin) throw new EosError('duplicate_view', 'Esta análise já existe. Atualize a original com --topic ' + twin.topic + '.', twin.topic);
  }
  const file = project_path(folder, name);
  if (!existsSync(file)) write_atomic(file, html, 0o600);
  else if (readFileSync(file, 'utf8') !== html) throw new EosError('snapshot_conflict', 'Já existe um retrato com outro conteúdo.');
  return relative;
}

export function architecture_folder(root) {
  for (const name of ['architecture.json', 'architecture.html']) {
    for (const folder of ['doc', 'docs']) {
      if (existsSync(project_path(root, folder, name))) return folder;
    }
  }
  return 'doc';
}

function menu_origin(root, catalog, template) {
  const { provenance, ...payload } = catalog;
  const map = catalog.architecture && architecture_folder(root) + '/architecture.html';
  const active_html = map && readFileSync(project_path(root,...map.split('/')),'utf8');
  const edition = sha256(sha256(template) + JSON.stringify(payload) + (map ? sha256(active_html) : ''));
  if (edition === provenance?.edition) return provenance;
  const inputs = [];
  function include(source, html, hash = sha256(html), origin) {
    const snapshot = read_snapshot(html);
    const author = snapshot?.signature ?? origin;
    const { model, harness, generated_at } = author ?? {};
    const source_count = snapshot ? Object.keys(snapshot.sources ?? {}).length : origin?.inputs?.length ?? 0;
    inputs.push({ ...(snapshot ? {} : origin), source, sha256:hash, model:model ?? null,
      model_source:author?.model_source ?? (model ? 'declared' : 'unknown'), harness:harness ?? null,
      generated_at:generated_at ?? null, has_signature:Boolean(snapshot?.signature), source_count });
  }
  for (const topic of catalog.topics) {
    for (const page of topic.pages) {
      const id = 'view://' + topic.id + '/' + page.id;
      include(id, page.html, undefined, page.origin);
      if (page.before) include(id + '/before',page.before, undefined, page.before_origin);
    }
  }
  for (const item of catalog.snapshots) {
    const file = project_path(root, 'doc', ...item.file.split('/'));
    include('doc/' + item.file, readFileSync(file,'utf8'),item.hash);
  }
  if (map) include(map,active_html);
  return { ...authorship(root,{},process.env,true), step:'views', edition, inputs, template_sha256:sha256(template) };
}

// The address names the subject, so a link keeps working when the analysis is updated.
export const report_view = result => result.snapshot ? 'architecture/main' : result.output.split(/[\\/]/).at(-2) + '/@map';

// Every analysis of a project, one per subject, for agents choosing what to update.
export function known_subjects(root) {
  try {
    const file = project_path(root, 'doc', 'index.html');
    if (!existsSync(file)) return [];
    const { topics, snapshots = [] } = load_catalog(readFileSync(file, 'utf8'));
    const all = new Map(snapshots.filter(item => item.topic !== 'architecture').map(item => [item.topic, item.title]).reverse());
    for (const item of topics) all.set(item.id, item.title);
    return [...all].map(([id, title]) => ({ id, title }));
  } catch { return []; }
}

export function refresh_views(root, { check = false, id, values = {}, prepare, archive = [] } = {}) {
  const dir = project_path(root, 'doc');
  const file = project_path(dir, 'index.html');
  const guard = project_path(dir, '.gitignore');
  function render() {
    const previous = existsSync(file) ? readFileSync(file, 'utf8') : null;
    const catalog = load_catalog(previous);
    for (const key of archive) {
      const topic = catalog.topics.find(item=>item.id===key);
      if (!topic) throw new EosError('unknown_view','Assunto ausente no menu.',key);
      topic.archived=true;
    }
    const anchor = id ? update_topic(catalog, id, values, root) : undefined;
    if (catalog.topics.length) {
      if (!check && !existsSync(guard)) write_atomic(guard, '/index.html\n');
      if (spawnSync('git', ['check-ignore', '-q', '--', output], { cwd: root, env: project_environment() }).status !== 0) {
        throw new EosError('views_not_private', 'O menu inclui estudos privados. Confira se o Git ignora apenas ' + output + '.');
      }
    }
    const original = scan(dir, catalog.names);
    for (const item of catalog.snapshots || []) {
      if (!original.some(entry => entry.file === item.file && entry.hash === item.hash) && !existsSync(store(root, item.file))) {
        throw new EosError('snapshot_missing', 'Um retrato registrado desapareceu. Recupere o original antes de reindexar.', item.file);
      }
    }
    const result = prepare?.(original);
    if (result?.subject && catalog.names) delete catalog.names[result.subject];
    const records = prepare ? scan(dir, catalog.names) : original;
    const { current, retired } = check ? { current: records, retired: [] } : retire_editions(root, records);
    catalog.snapshots = current;
    // Links to a replaced edition lead to the current analysis of the same subject.
    for (const item of retired) (catalog.replaced ??= {})[item.hash.slice(0, 12)] = item.topic;
    const moved = retired.length ? { replaced_editions: retired.length, editions_folder: path.dirname(path.dirname(store(root, retired[0].file))) } : {};
    // Desktop launchers can drop the URL fragment, so the menu itself remembers the last delivery.
    if (anchor) catalog.latest = anchor.slice(1);
    else if (result) catalog.latest = report_view(result);
    const folder = architecture_folder(root);
    catalog.architecture = existsSync(project_path(root, folder, 'architecture.html')) &&
      (folder === 'doc' ? 'architecture.html' : '../docs/architecture.html');
    if (!catalog.topics.length && !catalog.architecture && !catalog.snapshots.length) {
      throw new EosError('missing_views', 'Registre uma visão ou gere primeiro um relatório de arquitetura.');
    }
    const template = readFileSync(new URL('../../templates/views.html', import.meta.url), 'utf8');
    catalog.provenance = menu_origin(root, catalog, template);
    const body = template.replace('<!--views-data-->', () => JSON.stringify(catalog).replaceAll('<', '\\u003c'));
    const html = body + '<!-- enterprise-os:views v1 ' + sha256(body) + ' -->\n';
    if (check && html !== previous) throw new EosError('stale_views', 'Execute eos research views para atualizar o menu.');
    if (html !== previous) write_atomic(file, html, 0o600);
    if (result) { delete result.subject; return { ...result, index: output, ...moved }; }
    return { output, anchor, ...moved, topics: catalog.topics.map(topic => ({ id: topic.id, title: topic.title, pages: topic.pages.map(page => page.id) })),
      architecture: Boolean(catalog.architecture), snapshots: catalog.snapshots.length };
  }
  if (check) return render();
  mkdirSync(dir, { recursive: true });
  return with_lock(project_path(dir, '.views.lock'), render);
}

export function documentation_root(cwd = process.cwd()) {
  try { return repoRoot(cwd); }
  catch (error) {
    if (error.code !== 'not_a_repository') throw error;
    return realpathSync(cwd);
  }
}

// A signed page is a complete delivery: register its origin, place it in the menu and open it.
async function deliver_page(root, id, values) {
  const { input, model, harness, source, 'created-at': created_at } = values;
  if (!id || !input || !model || !source) invalid();
  const { active_request, present } = await import('./architecture-session.mjs');
  const { file_provenance } = await import('../provenance.mjs');
  const request = active_request(root, values);
  const record = await file_provenance(root, input, { model, source, ...(harness && { harness }), ...(created_at && { 'created-at': created_at }) });
  const result = refresh_views(root, { id, values });
  return present(root, { ...result, index: output, page: record.file, sources: record.current.inputs }, values, request);
}

export function views(args) {
  let options;
  try {
    options = parseArgs({ args, allowPositionals: true, options: { input: text, title: text, part: text, label: text, check: { type: 'boolean' },
      model: text, harness: text, source: { type: 'string', multiple: true }, 'created-at': text, request: text, open: { type: 'boolean' }, 'no-open': { type: 'boolean' } } });
  } catch { invalid(); }
  const { values, positionals } = options;
  if (values.check ? args.length !== 1 : args.length && positionals.length !== 1) invalid();
  if (['model', 'harness', 'source', 'created-at', 'request', 'open', 'no-open'].some(key => values[key] !== undefined)) {
    return deliver_page(documentation_root(), positionals[0], values);
  }
  return refresh_views(documentation_root(), { check: values.check, id: positionals[0], values });
}
