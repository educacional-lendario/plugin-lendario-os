import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { EosError } from '../git.mjs';
import { project_path, record_artifact, sha256, write_atomic } from '../store.mjs';
import { semantic_audit } from './semantic.mjs';
import { architecture } from './architecture.mjs';
import { architecture_folder, load_catalog, refresh_views } from './views.mjs';

export function audit(root, args, parse) {
  const flag = { type:'boolean' };
  const text = { type:'string' };
  const { values, positionals } = parse(args, { 'doc-rot':flag, semantic:flag, fix:flag, archive:{ ...text, multiple:true },
    record:text, model:text, harness:text });
  const { fix, archive = [] } = values;
  if (!values['doc-rot'] || positionals.length || (archive.length && !fix) ||
      (values.record !== undefined ? values.record !== '-' || !values.semantic || fix : values.model !== undefined || values.harness !== undefined)) {
    throw new EosError('invalid_arguments','Use eos audit --doc-rot [--semantic] [--fix [--archive TEMA]] ou --semantic --record - --model MODELO --harness AMBIENTE.');
  }
  const findings = [], fixed = [], seen = new Map();
  const documents = new Map(), registered = new Set();
  const index = 'doc/index.html';
  const resolve = name => project_path(root,...name.split('/'));
  const file = name => lstatSync(resolve(name),{throwIfNoEntry:false})?.isFile();
  if (archive.length && !file(index)) throw new EosError('missing_views','Não há menu para arquivar assuntos.');
  if (file(index)) {
    try {
      if (fix) {
        const previous = readFileSync(resolve(index),'utf8');
        refresh_views(root,{ archive });
        if (readFileSync(resolve(index),'utf8') !== previous) fixed.push(index);
      } else refresh_views(root,{ check:true });
    } catch (error) {
      if (error.code !== 'stale_views') throw error;
      findings.push({code:error.code,file:index,fix:'refresh_menu'});
    }
    const menu = load_catalog(readFileSync(resolve(index), 'utf8'));
    for (const topic of menu.topics) for (const page of topic.pages) registered.add(sha256(page.html));
  }
  const folder = architecture_folder(root);
  if (file(folder+'/architecture.json')) {
    try { architecture(['--check']); }
    catch (error) {
      if (!(error instanceof EosError)) throw error;
      findings.push({code:error.code,file:folder+'/architecture.json',action:'review_sources',detail:error.message});
    }
  }
  function inspect(name) {
    const source = resolve(name);
    const body = readFileSync(source,'utf8');
    const hash = sha256(body);
    if (body.trim() && seen.has(hash)) findings.push({code:'duplicate_document',file:name,other:seen.get(hash),action:'choose_canonical'});
    else seen.set(hash,name);
    if (/\.html?$/i.test(name)) {
      if (name !== index && name !== folder+'/architecture.html' && !registered.has(hash)) findings.push({code:'standalone_html',file:name,action:'check_menu'});
      return;
    }
    const inputs = [{source:'previous://'+name,sha256:hash}];
    let fence;
    const next = body.split('\n').map((line,i)=>{
      const start = line.match(/^ {0,3}(`{3,}|~{3,})/);
      if (start) {
        if (!fence) fence=start[1];
        else if (start[1].startsWith(fence)) fence=null;
        return line;
      }
      if (fence || /^(?: {4}|\t)/.test(line)) return line;
      return line.replace(/`+[^`]*`+|\[([^\]\n]+)\]\(([^\s()?#]+)([?#][^\s()]*)?\)/g,(whole,label,link,suffix)=>{
        if (!link || /^(?:[a-z]+:|\/)/i.test(link) || link.includes('\\')) return whole;
        const target = path.posix.join(path.posix.dirname(name),link).replace(/\/$/,'');
        if (!target || target==='.' || target==='..' || target.startsWith('../')) return whole;
        let original;
        try { original=resolve(target); }
        catch { return whole; }
        if (existsSync(original)) return whole;
        const other = target.replace(/^docs?\//,target.startsWith('docs/')?'doc/':'docs/');
        const item = {code:'broken_link',file:name,line:i+1,target};
        if (other===target || !file(other)) { findings.push({...item,action:'review_link'});return whole; }
        if (!fix) { findings.push({...item,fix:'relink',to:other});return whole; }
        inputs.push({source:other,sha256:sha256(readFileSync(resolve(other)))});
        return '['+label+']('+path.posix.relative(path.posix.dirname(name),other)+(suffix ?? '')+')';
      });
    }).join('\n');
    if (values.semantic) documents.set(name,next);
    if (body!==next) {
      if (readFileSync(source,'utf8')!==body) throw new EosError('changed_document','Documento alterado durante a revisão.',name);
      write_atomic(source,next);
      record_artifact(root,source,next,'doc_rot',inputs);
      fixed.push(name);
    }
  }
  function walk(dir) {
    for (const entry of readdirSync(resolve(dir),{withFileTypes:true})) {
      const name = dir+'/'+entry.name;
      if (entry.isDirectory() && !/^(?:\.|archive$|history$|snapshots$|node_modules$)/i.test(entry.name)) {
        if (!file(name+'/pipeline-state.yaml')) walk(name);
      } else if (entry.isFile() && /\.(?:md|mdx|html?)$/i.test(name)) inspect(name);
    }
  }
  for (const name of ['README.md','AGENTS.md','CONTRIBUTING.md']) if (file(name)) inspect(name);
  for (const dir of ['doc','docs']) if (lstatSync(resolve(dir),{throwIfNoEntry:false})?.isDirectory()) walk(dir);
  const semantic = values.semantic ? semantic_audit(root,documents,findings,values) : undefined;
  const ok = !findings.length && (!semantic || semantic.status === 'matched');
  return { audit:'doc_rot', ok, fixed, findings, fixable:findings.filter(row=>row.fix).length, semantic };
}
