import { existsSync, lstatSync, readdirSync, readFileSync, readlinkSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { LosError } from '../git.mjs';
import { projectConfigFile, project_path, record_artifact, sha256, write_atomic } from '../store.mjs';
import { semantic_audit } from './semantic.mjs';
import { architecture } from './architecture.mjs';
import { architecture_folder, load_catalog, refresh_views } from './views.mjs';

export const PROJECT_DOCS = ['product.md','architecture.md','design.md'];

/** Reads lines in order and tells which ones belong to a fenced block, its borders included. */
function fence_reader() {
  let fence;
  return line => {
    const [, mark, rest] = line.match(/^ {0,3}(`{3,}|~{3,})([^]*)$/) ?? [];
    const inside = Boolean(fence);
    // ```x``` opened and closed on one line is inline code.
    if (!fence && mark && !(mark[0] === '`' && rest.includes('`'))) fence = mark;
    else if (fence && mark?.startsWith(fence) && !rest.trim()) fence = null;
    return inside || Boolean(fence);
  };
}

/** The template marker counts only in prose: fenced blocks and inline code may quote it. */
function has_marker(body) {
  const fenced = fence_reader();
  return body.split('\n').some(line => !fenced(line) && line.replace(/`+[^`]*`+/g,'').includes('[[fill:'));
}

/** Follows links to where a file is or would be: a shortcut may exist before its target. */
function real_place(file, depth = 0) {
  try { return realpathSync.native(file); }
  catch {
    const link = depth < 20 && lstatSync(file,{throwIfNoEntry:false})?.isSymbolicLink() && readlinkSync(file);
    return link ? real_place(path.resolve(path.dirname(file),link),depth+1)
      : path.join(real_place(path.dirname(file),depth),path.basename(file));
  }
}

/** Lists what is wrong with the three documents of a prepared project. Reads only. */
export function project_docs(root) {
  if (!existsSync(projectConfigFile(root))) return [];
  const list = dir => readdirSync(path.join(root,dir),{withFileTypes:true});
  const top = list('.');
  // The listing gives the real spelling, even where the file system ignores case.
  const folders = top.filter(entry => /^docs?$/i.test(entry.name) &&
    statSync(path.join(root,entry.name),{throwIfNoEntry:false})?.isDirectory()).map(entry => entry.name);
  const files = [...top.map(entry => ({name:entry.name,entry})),
    ...folders.flatMap(dir => list(dir).map(entry => ({name:dir+'/'+entry.name,entry})))];
  // A link or a plain file named docs would hide the documents behind it.
  const not_folder = top.find(entry => !entry.isDirectory() && entry.name.toLowerCase() === 'docs')?.name;
  if (not_folder) return PROJECT_DOCS.map(name => ({code:'project_doc_misplaced',file:'docs/'+name,found:not_folder,
    next:`Troque ${not_folder} por uma pasta comum docs, com o aceite da pessoa responsável, e deixe nela docs/${name}.`}));
  // A linked document exists too, unless it is only a shortcut to the right file.
  const is_document = ({name,entry},file) => (entry.isFile() || entry.isSymbolicLink()) &&
    real_place(path.join(root,name)) !== path.join(real_place(root),file);
  const wrong_folder = !folders.includes('docs') && folders.find(name => name.toLowerCase() === 'docs');
  return PROJECT_DOCS.flatMap(name => {
    const file = 'docs/'+name;
    const same = files.filter(item => path.posix.basename(item.name).toLowerCase() === name);
    const right = same.find(item => item.name === file);
    const placed = right?.entry.isFile();
    const others = same.filter(item => item !== right && is_document(item,file)).map(item => item.name);
    const problems = others.map(found => ({code:'project_doc_misplaced',file,found,
      next:placed ? `Una o conteúdo de ${found} a ${file} e retire a cópia, com o aceite da pessoa responsável.`
        : `Mova ${found} para ${file}, com o aceite da pessoa responsável.`}));
    if (!placed) {
      if (problems.length) return problems;
      if (right) return [{code:'project_doc_misplaced',file,found:file,next:`Troque ${file} por um arquivo comum com o conteúdo do documento.`}];
      return [{code:'project_doc_missing',file,next:wrong_folder
        ? `Renomeie a pasta ${wrong_folder} para docs, com o aceite da pessoa responsável. Depois execute los init e preencha ${file}.`
        : `Execute los init e preencha ${file} com os fatos do projeto.`}];
    }
    const body = readFileSync(path.join(root,file),'utf8');
    if (!body.trim()) problems.unshift({code:'project_doc_empty',file,next:`Preencha ${file} com os fatos do projeto.`});
    else if (has_marker(body)) problems.unshift({code:'project_doc_unfilled',file,next:`Troque cada marcador de preenchimento em ${file} por um fato do projeto ou por uma dúvida em aberto.`});
    return problems;
  });
}

export function audit(root, args, parse) {
  const flag = { type:'boolean' };
  const text = { type:'string' };
  const { values, positionals } = parse(args, { 'doc-rot':flag, semantic:flag, fix:flag, archive:{ ...text, multiple:true },
    record:text, model:text, harness:text });
  const { fix, archive = [] } = values;
  if (!values['doc-rot'] || positionals.length || (archive.length && !fix) ||
      (values.record !== undefined ? values.record !== '-' || !values.semantic || fix : values.model !== undefined || values.harness !== undefined)) {
    throw new LosError('invalid_arguments','Use los audit --doc-rot [--semantic] [--fix [--archive TEMA]] ou --semantic --record - --model MODELO --harness AMBIENTE.');
  }
  const findings = [], fixed = [], seen = new Map();
  const documents = new Map(), registered = new Set();
  const index = 'doc/index.html';
  const resolve = name => project_path(root,...name.split('/'));
  const file = name => lstatSync(resolve(name),{throwIfNoEntry:false})?.isFile();
  if (archive.length && !file(index)) throw new LosError('missing_views','Não há menu para arquivar assuntos.');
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
      if (!(error instanceof LosError)) throw error;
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
    const fenced = fence_reader();
    const next = body.split('\n').map((line,i)=>{
      if (fenced(line) || /^(?: {4}|\t)/.test(line)) return line;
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
      if (readFileSync(source,'utf8')!==body) throw new LosError('changed_document','Documento alterado durante a revisão.',name);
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
  findings.push(...project_docs(root));
  const semantic = values.semantic ? semantic_audit(root,documents,findings,values) : undefined;
  const ok = !findings.length && (!semantic || semantic.status === 'matched');
  return { audit:'doc_rot', ok, fixed, findings, fixable:findings.filter(row=>row.fix).length, semantic };
}
