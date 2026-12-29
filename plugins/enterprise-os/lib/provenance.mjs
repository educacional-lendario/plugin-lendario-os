import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { EosError } from './git.mjs';
import { authorship, safe_id } from './signature.mjs';
export { authorship };
import { project_path, readJson, receipt_path, record_artifact, sha256 } from './store.mjs';

export function identity_of(author) {
  const { model, harness, session, eos_version, commit } = author;
  return { model, harness, session, eos_version, commit };
}

function valid_time(at) {
  return typeof at === 'string' && /^\d{4}-\d{2}-\d{2}T\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(at)
    && Date.parse(at) <= Date.now() && new Date(at.slice(0,10)).toISOString().slice(0,10) === at.slice(0,10);
}

export function external_origin(source) {
  const raw = source?.provenance ?? source?.signature ?? source;
  const model = safe_id(raw?.model);
  const harness = safe_id(raw?.harness);
  const at = raw?.generated_at ?? raw?.created_at;
  const dated = valid_time(at);
  return { model, model_source: model ? 'external_declaration' : 'unknown', harness,
    harness_source: harness ? 'external_declaration' : 'unknown', session: safe_id(raw?.session),
    generated_at: dated ? new Date(at).toISOString() : null, time_source: dated ? 'external_declaration' : 'unknown' };
}

export function evidence_refs(evidence = []) {
  return evidence.map(({ source, source_sha256, episode, decision_excerpt, lines, reason_excerpt, reason_lines }) => ({
    source, sha256:source_sha256 ?? null, episode,
    ...(decision_excerpt ? { excerpt_sha256:sha256(decision_excerpt), lines:lines ?? null } : {}),
    ...(reason_excerpt ? { reason_sha256:sha256(reason_excerpt), reason_lines:reason_lines ?? null } : {}),
  }));
}

export function stamp_markdown(body, author, run_id) {
  const label = value => String(value ?? 'indisponível').replace(/[\x00-\x1f<>\x60]/g, ' ');
  return body.trimEnd() + '\n\n## Registro de origem\n\n' + [
    [author.generated_at, author.model ?? 'CLI', author.harness, 'EOS ' + author.eos_version],
    ['Sessão ' + label(author.session), 'Git ' + label(author.commit), label(author.branch)],
    ['Pesquisa ' + run_id, 'Fontes e versões em pipeline-state.yaml'],
  ].map(group => group.map(label).join(' · ')).join('  \n') + '\n';
}

function from_dossier(file, digest) {
  let folder = path.dirname(file);
  let name = path.basename(file);
  const follow = /^\d{2,}-[a-z0-9-]+\.md$/.test(name)
    && statSync(project_path(folder,name.slice(0,-3)),{throwIfNoEntry:false})?.isDirectory()
    && statSync(project_path(folder,name.slice(0,-3),'pipeline-state.yaml'),{throwIfNoEntry:false})?.isFile();
  if (follow) {
    folder = project_path(folder, name.slice(0,-3));
    name = '02-research-report.md';
  }
  if (!statSync(project_path(folder,'pipeline-state.yaml'),{throwIfNoEntry:false})?.isFile()) return null;
  const log = readJson(project_path(folder,'learning-log.yaml'), null);
  if (!log?.run_id || !log.state_hash) return null;
  const state = readJson(project_path(folder,'pipeline-state.yaml'), null);
  if (!Array.isArray(state?.provenance) || (follow && !state.follow_up_file)) return null;
  const valid = log.run_id === state.pipeline_id && log.state_hash === sha256(JSON.stringify(state));
  const internal = ['pipeline-state.yaml','learning-log.yaml'].includes(name);
  const history = [];
  for (const row of state.provenance) {
    const output = Object.hasOwn(row.outputs,name) ? row.outputs[name] : null;
    const input = row.inputs.find(item => item.source === name);
    if (input && input.sha256 !== history.at(-1)?.content_sha256 && input.sha256 !== output) {
      history.push({ ...external_origin(null), step:'research_input', content_sha256:input.sha256,
        recorded_at:row.author.generated_at, received_by:row.author, inputs:[] });
    }
    if (!output && !internal) continue;
    const inputs = row.inputs.filter(item => item.source !== name || output !== item.sha256);
    history.push({ ...row.author, step:row.step, content_sha256:output, inputs,
      evidence:row.evidence ?? [], ...(row.cumulative_usage ? { cumulative_usage:row.cumulative_usage } : {}) });
  }
  if (!history.length) return null;
  const current = history.pop();
  const changed_sources = changes(folder,current.inputs.filter(item => item.source !== 'query' && item.source !== name && Object.hasOwn(state.files, item.source) && state.files[item.source] === item.sha256));
  return { kind:'research', run_id:state.pipeline_id, current, history, changed_sources,
    matches:valid && (internal || current.content_sha256 === digest) };
}

function input_file(root, name) {
  const relative = path.relative(root, path.resolve(root, name));
  const file = project_path(root, ...relative.split(path.sep));
  if (!statSync(file, {throwIfNoEntry:false})?.isFile()) throw new EosError('missing_source','Informe um arquivo do projeto.');
  return { source:relative, sha256:sha256(readFileSync(file)) };
}

export async function file_provenance(root, file, options = {}) {
  const relative = path.relative(root, path.resolve(file));
  const target = project_path(root,...relative.split(path.sep));
  if (!statSync(target, {throwIfNoEntry:false})?.isFile()) throw new EosError('missing_source','Informe um arquivo do projeto.');
  const content = readFileSync(target);
  const digest = sha256(content);
  const metadata = { file:relative, sha256:digest };
  const register = ['model','harness','source','created-at'].some(key => Object.hasOwn(options,key));
  if (relative.split(path.sep).join('/').startsWith('.eos-data/snapshots/') && target.endsWith('.dump')) {
    const copy = readJson(project_path(root,...(relative+'.json').split(path.sep)),null);
    if (register) throw new EosError('attribution_conflict','A cópia pertence ao gerador de dados.');
    return { ...metadata, kind:'database_snapshot', current:copy?.provenance ?? null, history:[],
      matches:copy?.sha256 === digest && copy?.provenance?.content_sha256 === digest };
  }
  if (/\.html?$/i.test(target)) {
    const { read_snapshot, load_catalog } = await import('./research/views.mjs');
    const html = content.toString('utf8');
    if (html.includes('<!-- enterprise-os:views v1 ')) {
      if (register) throw new EosError('attribution_conflict','O menu pertence ao gerador de documentação.');
      const { provenance } = load_catalog(html);
      return { ...metadata, kind:'menu', current:provenance ?? null, history:[],
        matches:Boolean(provenance), changed_sources:changes(root,provenance?.inputs ?? []) };
    }
    const model = read_snapshot(html);
    if (!model && html.includes('<!-- enterprise-os:architecture ')) {
      throw new EosError('snapshot_conflict','Relatório alterado. Preserve o original e consulte a versão arquivada.');
    }
    if (model) {
      if (register) throw new EosError('attribution_conflict','A edição já contém o registro do gerador.');
      const inputs = Object.entries(model.sources ?? {}).map(([source, info]) => ({ source, sha256:info.sha256 }));
      const { inputs:basis, ...signature } = model.signature ?? external_origin(null);
      return { ...metadata, kind:'architecture', current:{ ...signature, basis, inputs, content_sha256:digest },
        matches:true, changed_sources:changes(root,inputs), history:[] };
    }
  }
  const receipt = from_dossier(target, digest);
  if (receipt) {
    if (register) throw new EosError('attribution_conflict','O dossiê já contém o registro da geração.');
    return { ...metadata, ...receipt };
  }
  if (register) {
    if (!options.source?.length) throw new EosError('missing_source','Declare ao menos uma fonte com --source ARQUIVO.');
    const author = { ...authorship(root, options), generated_at:null, time_source:'unknown', generator:'external' };
    const at = options['created-at'];
    if (at !== undefined) {
      if (!valid_time(at)) {
        throw new EosError('invalid_timestamp','Use o horário real de criação com data, hora e fuso em ISO 8601.');
      }
      author.generated_at = new Date(at).toISOString();
      author.time_source = 'declared';
    }
    const inputs = [...new Set(options.source)].map(source => input_file(root,source)).sort((a,b)=>a.source.localeCompare(b.source));
    if (inputs.some(item=>item.source===relative)) throw new EosError('invalid_source','O arquivo não pode ser sua própria fonte.');
    record_artifact(root,target,content,'declared_artifact',inputs,author);
  }
  const history = readJson(receipt_path(root,target),[]);
  const current = history.pop() ?? null;
  return { ...metadata, kind:current ? 'local' : 'untracked', current, history,
    matches:current?.content_sha256===digest, changed_sources:changes(root,current?.inputs ?? []) };
}

function changes(root, inputs) {
  return inputs.flatMap(({source,sha256:hash}) => {
    if (!source || source.includes('://') || !hash) return [];
    try { return input_file(root,source).sha256 === hash ? [] : [source]; }
    catch { return [source]; }
  });
}
