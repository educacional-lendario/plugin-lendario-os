import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { authorship } from '../signature.mjs';
import { active_request, present } from './architecture-session.mjs';
import { architecture_folder, clear_name, documentation_root, refresh_views, archive_report, read_snapshot } from './views.mjs';
import { parseArgs, isDeepStrictEqual as same_snapshot } from 'node:util';
import path from 'node:path';
import { EosError } from '../git.mjs';
import { project_path, sha256, SLUG, write_atomic } from '../store.mjs';

const filled = value => typeof value === 'string' && value.trim().length > 0;
const list = value => Array.isArray(value) && value.length > 0;

function require_value(condition, field) {
  if (!condition) throw new EosError('invalid_architecture', 'Confira o mapa de arquitetura. Campo inválido ou ausente em ' + field + '.');
}

function index(items, field, keys) {
  require_value(list(items), field);
  const ids = new Map();
  for (const item of items) {
    require_value(filled(item?.id) && /^[a-z0-9][a-z0-9_-]*$/.test(item.id) && !ids.has(item.id), field + '.id');
    for (const key of keys) require_value(filled(item[key]), `${field}.${item.id}.${key}`);
    ids.set(item.id, item);
  }
  return ids;
}

function validate_graph(map) {
  if (map.story !== undefined) {
    const story = map.story;
    for (const field of ['title', 'before', 'after', 'outcome']) require_value(filled(story?.[field]), map.id + '.story.' + field);
    for (const field of ['before_label', 'after_label', 'verdict', 'action_label', 'case_title']) {
      if (story[field] !== undefined) require_value(filled(story[field]), map.id + '.story.' + field);
    }
    if (story.parallel !== undefined) require_value(typeof story.parallel === 'boolean', map.id + '.story.parallel');
    if (story.highlight !== undefined) require_value(filled(story.highlight) && map.title.includes(story.highlight), map.id + '.story.highlight');
    const rows = (items, count) => list(items) && items.every(row => Array.isArray(row) && row.length === count && row.every(filled));
    for (const [field, width] of [['rows', 2], ['metrics', 2], ['scenarios', 3]]) {
      if (story[field] !== undefined) require_value(rows(story[field], width), map.id + '.story.' + field);
    }
    if (story.table !== undefined) {
      const table = story.table;
      require_value(filled(table?.title) && list(table.columns) && table.columns.every(filled) &&
        rows(table.rows, table.columns.length) && (table.note === undefined || filled(table.note)), map.id + '.story.table');
    }
  }
  if (map.default_view !== undefined) require_value(['all', 'near', 'before', 'after'].includes(map.default_view), map.id + '.default_view');
  const groups = index(map.groups, map.id + '.groups', ['label', 'summary']);
  const nodes = index(map.nodes, map.id + '.nodes', ['label', 'group', 'role', 'input', 'action', 'output', 'limit']);
  const children = new Map();
  const degree = new Map();
  for (const node of nodes.values()) {
    require_value(groups.has(node.group), node.id + '.group');
    require_value(['implemented', 'observed', 'guidance', 'proposed', 'gap'].includes(node.status), node.id + '.status');
    children.set(node.id, new Set());
    degree.set(node.id, 0);
  }
  for (const group of groups.values()) {
    require_value(map.nodes.some(node => node.group === group.id), group.id + '.nodes');
    if (group.highlights) require_value(list(group.highlights) && group.highlights.every(id => nodes.get(id)?.group === group.id), group.id + '.highlights');
  }
  require_value(Array.isArray(map.edges), map.id + '.edges');
  for (const edge of map.edges) {
    require_value(Array.isArray(edge) && edge.length >= 2 && edge.length <= 4 && edge.every(filled), map.id + '.edge');
    const [from, to] = edge;
    require_value(nodes.has(from) && nodes.has(to) && !children.get(from).has(to), `${map.id} · ${from} → ${to}`);
    children.get(from).add(to);
    degree.set(to, degree.get(to) + 1);
  }
  const ready = [...nodes.keys()].filter(id => !degree.get(id));
  for (const current of ready) {
    for (const next of children.get(current)) {
      degree.set(next, degree.get(next) - 1);
      if (!degree.get(next)) ready.push(next);
    }
  }
  require_value(ready.length === nodes.size, map.id + ' (ciclo de dependências)');
  for (const route of index(map.routes, map.id + '.routes', ['label']).values()) {
    require_value(list(route.steps) && route.steps.every((id, i) => nodes.has(id) &&
      (!i || children.get(route.steps[i - 1]).has(id))), route.id + '.steps');
  }
}

// A report that names a problem must also say how it ends: who acts, in which order, and what proves each step.
function validate_resolution(model, comparisons) {
  const earlier = new Set();
  for (const item of comparisons.values()) {
    const field = item.id + '.resolution';
    const plan = item.resolution;
    if (item.status === 'proposed' || plan !== undefined) {
      require_value(filled(plan?.owner), field + '.owner');
      require_value(list(plan.steps), field + '.steps');
      plan.steps.forEach((step, i) => {
        for (const key of ['action', 'where', 'done_when']) require_value(filled(step?.[key]), `${field}.steps[${i}].${key}`);
      });
      require_value(plan.decision === null || (filled(plan.decision?.question) && filled(plan.decision.recommendation)),
        field + '.decision (null ou question e recommendation)');
      if (plan.depends_on !== undefined) require_value(list(plan.depends_on) && plan.depends_on.every(id => earlier.has(id)),
        field + '.depends_on (cite itens anteriores, na ordem de execução)');
    }
    earlier.add(item.id);
  }
  for (const map of model.maps) for (const node of map.nodes) {
    if (node.status === 'gap' || node.resolved_by !== undefined) {
      require_value(comparisons.get(node.resolved_by)?.resolution, `${map.id}/${node.id}.resolved_by (comparação com resolution)`);
    }
  }
}

function validate(model) {
  require_value(filled(model.project) && filled(model.revision), 'project / revision');
  const maps = index(model.maps, 'maps', ['title', 'summary']);
  for (const map of maps.values()) validate_graph(map);
  const targets = new Set(model.maps.flatMap(map => map.nodes.map(node => map.id + '/' + node.id)));
  for (const entry of model.maps.flatMap(map => map.nodes)) {
    if (entry.related) require_value(list(entry.related) && entry.related.every(id => targets.has(id)), entry.id + '.related');
  }
  const history = model.workflows === undefined ? new Map() :
    index(model.workflows, 'workflows', ['title', 'category', 'revision', 'summary', 'source']);
  for (const chart of history.values()) {
    require_value(chart.id !== 'group', chart.id + '.id');
    if (chart.focus !== undefined) require_value(targets.has(chart.focus), chart.id + '.focus');
    if (chart.snapshot !== undefined) require_value(filled(chart.snapshot?.id), chart.id + '.snapshot');
    if (chart.svg !== undefined) {
      const svg = chart.svg;
      const graphic = /^<svg\s[\s\S]*<\/svg>\s*$/;
      const active = /<(?!\/?(?:svg|g|defs|style|title|desc|text|tspan|rect|path|circle|ellipse|line|polyline|polygon|marker|symbol|filter|feDropShadow|stop|linearGradient|radialGradient|clipPath|mask)\b)|[\s/:]on[\w.-]+\s*=|\bhref\s*=|@import|url\(\s*(?!#[\w.-]+\s*\))/i;
      require_value(filled(svg) && graphic.test(svg) && !active.test(svg), chart.id + '.svg');
    }
  }
  const comparisons = index(model.comparisons, 'comparisons', ['title', 'problem', 'solution', 'locality', 'leverage', 'test']);
  for (const item of comparisons.values()) {
    require_value(['verified', 'proposed', 'unchanged'].includes(item.status), item.id + '.status');
    if (item.workflows !== undefined) require_value(list(item.workflows) && item.workflows.every(id => history.has(id)), item.id + '.workflows');
    if (item.focus !== undefined) require_value(targets.has(item.focus), item.id + '.focus');
    for (const side of ['before', 'after']) {
      const panel = item[side];
      require_value(filled(panel?.label) && list(panel.steps) &&
        panel.steps.every(step => filled(step) || (list(step) && step.every(filled))), item.id + '.' + side);
    }
  }
  validate_resolution(model, comparisons);
}

function source_index(root, model) {
  const sources = Object.create(null);
  for (const item of [...model.maps.flatMap(map => map.nodes), ...model.comparisons]) {
    require_value(list(item.refs) && item.refs.every(filled), item.id + '.refs');
    for (const ref of item.refs) {
      const match = ref.match(/^([^:\\\x00-\x1f]+):([1-9]\d*)(?:-([1-9]\d*))?$/);
      require_value(match, ref);
      const [, file, first, last = first] = match;
      require_value(!/(?:^|\/)\.enterprise-os(?:\/|$)/i.test(file) && !/^docs?\/(?:architecture\.html|index\.html|views\/index\.html|snapshots\/)/i.test(file), ref);
      if (!sources[file]) {
        const path = project_path(root, ...file.split('/'));
        require_value(statSync(path, { throwIfNoEntry: false })?.isFile(), ref);
        const text = readFileSync(path, 'utf8');
        sources[file] = { sha256: sha256(text), lines: text ? text.replace(/\n$/, '').split('\n').length : 0 };
      }
      require_value(+first <= +last && +last <= sources[file].lines, ref);
    }
  }
  return sources;
}

function items(model) {
  return [
    ...model.maps.flatMap(map => map.nodes.map(node => [map.id + '/' + node.id, node])),
    ...model.comparisons.map(item => ['comparison/' + item.id, item]),
    ...(model.workflows ?? []).map(item => ['workflow/' + item.id, item]),
  ];
}

function identify_items(model, previous, signature, sources) {
  const origins = Object.create(null);
  const old = new Map(previous ? items(previous) : []);
  for (const [id, item] of items(model)) {
    require_value(!origins[id], 'duplicate identity ' + id);
    const hash = sha256(JSON.stringify(item));
    const observed = previous?.signature?.origins?.[id];
    const refs = item.refs ?? [];
    const inputs = refs.map(ref => ({ ref, sha256:sources[ref.split(':')[0]]?.sha256 ?? null }));
    const basis = sha256(JSON.stringify(inputs));
    if (old.has(id) && same_snapshot(old.get(id), item)) {
      origins[id] = observed ?? { content_sha256:hash, model:null, harness:null, generated_at:null, model_source:'unknown' };
    } else {
      const { generated_at, model:author, harness, session, commit } = signature;
      origins[id] = { content_sha256:hash, basis_sha256:basis, inputs, generated_at, model:author, model_source:'declared', harness, session, commit };
    }
  }
  return origins;
}

function render(root, input, signature, previous, review, subject) {
  if (!existsSync(input)) throw new EosError('missing_architecture', 'Preencha o mapa conforme o guia de arquitetura de eos-research.', input);
  const body_source = readFileSync(input);
  let model;
  try { model = JSON.parse(body_source.toString('utf8')); }
  catch { throw new EosError('invalid_json','JSON inválido em ' + input); }
  require_value(model && model.review === undefined && model.subject === undefined && model.signature === undefined && model.sources === undefined, 'reserved metadata');
  validate(model);
  const sources = source_index(root, model);
  const template = readFileSync(new URL('../../templates/architecture.html', import.meta.url), 'utf8');
  const inputs = { model_sha256:sha256(body_source), template_sha256:sha256(template) };
  if (review) {
    const content = readFileSync(review === '-' ? 0 : path.resolve(review), 'utf8');
    require_value(/<(?:!doctype\s+html|html)\b/i.test(content) && !/<!-- enterprise-os:(?:architecture|views) /.test(content), 'review');
    inputs.review_sha256 = sha256(content);
    model.review = content;
  }
  if (subject) model.subject = subject(model);
  if (typeof previous === 'function') previous = previous(model);
  const signed = signature && { ...signature, model_source:'declared', inputs, origins:identify_items(model, previous, signature, sources) };
  const data = JSON.stringify({ ...model, sources, signature:signed }).replaceAll('<', '\\u003c');
  const body = template.replace('<!--architecture-data-->', () => data);
  const html = body + `<!-- enterprise-os:architecture v2 ${sha256(body)} -->\n`;
  const stats = {
    maps: model.maps.length, workflows: model.workflows?.length ?? 0, nodes: model.maps.flatMap(map => map.nodes).length,
    edges: model.maps.flatMap(map => map.edges).length, comparisons: model.comparisons.length,
  };
  return { html, stats, model };
}

function preserve_history(previous, model) {
  const old = read_snapshot(previous);
  if (!old) {
    throw new EosError('architecture_conflict', 'O HTML foi editado ou pertence a outra documentação.', 'Preserve o original e use --snapshot ARQUIVO para comparar.');
  }
  const archive = new Map(model.workflows?.map(chart => [chart.id, chart]));
  const missing = [];
  for (const chart of old.workflows ?? []) {
    const current = archive.get(chart.id);
    if (current?.source !== chart.source || (chart.svg && current.svg !== chart.svg) ||
        (chart.snapshot && !same_snapshot(current.snapshot, chart.snapshot))) missing.push(chart.id);
  }
  for (const comparison of old.comparisons) {
    if (!model.comparisons.some(item => item.id === comparison.id)) missing.push('compare/' + comparison.id);
  }
  for (const map of old.maps) {
    const current = model.maps.find(item => item.id === map.id);
    if (!current) {
      if (!same_snapshot(archive.get(map.id)?.snapshot, map)) missing.push(map.id);
      continue;
    }
    for (const route of map.routes) {
      const key = map.id + '_' + route.id;
      if (!current.routes.some(item => item.id === route.id) && !same_snapshot(archive.get(key)?.snapshot, route)) missing.push(key);
    }
  }
  if (missing.length) {
    throw new EosError('architecture_history_missing', 'A atualização perderia diagramas, percursos ou comparações. Preserve as comparações e os originais do acervo.', missing.join(', '));
  }
}

function options(args) {
  const text = { type: 'string' };
  try {
    const { values } = parseArgs({ args, options: {
      check: { type: 'boolean' }, snapshot: text, temporary: text, topic: text, title: text, model: text, harness: text,
      review: text, comparison: text, request: text, open: { type: 'boolean' }, 'no-open': { type: 'boolean' },
    } });
    if (values.check ? args.length === 1 : !(values.temporary && values.snapshot)
      && (values.review === undefined || (values.temporary || values.snapshot) && filled(values.review))
      && (values.title === undefined || values.temporary || values.snapshot)
      && (values.topic === undefined || (values.temporary || values.snapshot) && SLUG.test(values.topic))
      && [values.temporary, values.snapshot].every(v => v === undefined || filled(v))) return values;
  } catch {}
  throw new EosError('invalid_arguments', 'Use eos research architecture --model MODELO [--harness NOME] [--snapshot ARQUIVO --topic TEMA --title NOME] [--open] ou --check.');
}

export function architecture(args) {
  const settings = options(args);
  const { check, temporary, snapshot, topic, model: model_id, harness } = settings;
  const author = { model: model_id, harness };
  const root = documentation_root();
  const request = active_request(root, settings);
  const check_comparison = model => {
    if (settings.comparison !== undefined) require_value(model.comparisons.some(item => item.id === settings.comparison), 'comparison');
  };
  if (temporary || snapshot) {
    const signature = authorship(root, author);
    const folder = path.basename(root).replace(/[^a-z0-9_-]/gi, '-') + '-' + sha256(root).slice(0, 10);
    const destination = temporary ? project_path(process.env.EOS_HOME || homedir(), 'Documents', 'EnterpriseOS', folder) : root;
    const subject = model => topic || model.maps[0].id.replaceAll('_','-').replace(/-+/g, '-').slice(0,64).replace(/-$/, '');
    const result = refresh_views(destination, { prepare: records => {
      const preceding = current => {
        const last = records.find(item => item.topic === subject(current));
        if (!last) return null;
        const file = project_path(destination,'doc',...last.file.split('/'));
        const saved = read_snapshot(readFileSync(file,'utf8'));
        return saved?.project === current.project ? saved : null;
      };
      // An update keeps the name already in the menu. A new subject needs a clear one.
      const name = current => {
        const last = records.find(item => item.topic === subject(current));
        if (settings.title !== undefined) return clear_name(settings.title);
        return last?.named ? last.title : clear_name(current.maps[0].title);
      };
      const { html, stats, model } = render(root, snapshot || temporary, signature, preceding, settings.review, name);
      check_comparison(model);
      const output = archive_report(destination, subject(model), html, new Date(signature.generated_at));
      return { output, subject: subject(model), ...stats };
    } });
    if (temporary) Object.assign(result, { output: path.join(destination, result.output), index: path.join(destination, result.index), read_only: true });
    return present(destination, result, settings, request);
  }
  const folder = architecture_folder(root);
  const input = project_path(root, folder, 'architecture.json');
  const output = folder + '/architecture.html';
  const file = project_path(root, folder, 'architecture.html');
  function prepare(records = []) {
    const previous = existsSync(file) ? readFileSync(file,'utf8') : null;
    const saved = previous && read_snapshot(previous);
    const { html, stats, model } = render(root, input, saved?.signature, saved);
    check_comparison(model);
    // A deleted page must not let a focused study take the place of the project map.
    const last = previous === null && records.find(item => item.topic === 'architecture');
    const preceding = last ? readFileSync(project_path(root,'doc',...last.file.split('/')),'utf8') : previous;
    if (preceding !== null) preserve_history(preceding, model);
    const fresh = previous === html && saved?.signature;
    if (check) {
      if (!fresh) throw new EosError('stale_architecture', 'O relatório de arquitetura está ausente ou desatualizado.', 'Confira o modelo e execute eos research architecture --model MODELO.');
      return { output, ...stats };
    }
    const signature = fresh || authorship(root,author);
    const current = fresh ? html : render(root, input, signature, saved).html;
    if (saved && !fresh) archive_report(root, 'architecture', previous,
      saved.signature?.generated_at ? new Date(saved.signature.generated_at) : statSync(file).mtime);
    const snapshot = archive_report(root, 'architecture', current, new Date(signature.generated_at));
    if (!fresh) write_atomic(file,current);
    return { output, snapshot, ...stats };
  }
  if (check) return prepare();
  return present(root, refresh_views(root, { prepare }), settings, request);
}
