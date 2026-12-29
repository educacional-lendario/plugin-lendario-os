import { existsSync, lstatSync, mkdirSync, readFileSync } from 'node:fs';
import { EosError, project_files } from '../git.mjs';
import { authorship } from '../signature.mjs';
import { project_path, readJson, receipt_path, record_artifact, sha256, state_path, with_lock, write_atomic } from '../store.mjs';

const numbers = 'zero um dois três quatro cinco seis sete oito nove dez onze doze treze quatorze quinze dezesseis dezessete dezoito dezenove vinte'.split(' ');

function skill_count(claim) {
  const count = claim.match(/(?:^#{1,6} |^|[.?!]\s+)(?:(?:as|the|all|todas as)\s+)?(\d+|\p{L}+)\s+skills?\b/iu)
    ?? claim.match(/\b(?:reúne|oferece|possui|contém|inclui|total de|há|ships with|has|includes)\s+(\d+|\p{L}+)\s+skills?\b/iu);
  if (!count) return -1;
  const word = count[1].toLowerCase();
  if (/^\d+$/.test(word)) return Number(word);
  return word === 'uma' ? 1 : word === 'duas' ? 2 : numbers.indexOf(word);
}

function literal(value) {
  if (value === 'true' || value === 'false') return value === 'true';
  if (/^-?\d+(?:\.\d+)?$/.test(value)) return Number(value);
  return value?.match(/^(['"])([\w.-]{1,40})\1$/)?.[2];
}

function add_facts(facts, file, lines) {
  let block;
  for (const [i, line] of lines.entries()) {
    if (block) {
      if (line.includes(block)) block = null;
      continue;
    }
    if (/^\s*\/\*/.test(line) && !line.includes('*/')) block = '*/';
    if ((line.match(/(?<!\\)\x60/g)?.length ?? 0) % 2) block = '\x60';
    const constant = line.match(/^\s*(?:export\s+)?const\s+(\w+)\s*=\s*(.*?)\s*;?\s*$/);
    const fn = line.match(/^(?:export\s+)?function\s+(\w+\(\))\s*\{/);
    if (!constant && !fn) continue;
    const fallback = constant?.[2].match(/^(?:values|args|options|flags)\.(\w+)\s*\?\?\s*(.+)$/);
    if (!fallback && /^\s/.test(line)) continue;
    const name = fallback ? '--' + fallback[1] : (constant ?? fn)[1];
    if (/password|secret|token|api[_-]?key|credential/i.test(name)) continue;
    const value = fn ? line.match(/\{\s*return\s+(.+?)\s*;?\s*\}\s*$/)?.[1] : (fallback?.[2] ?? constant[2]);
    if (!facts.has(name)) facts.set(name, []);
    facts.get(name).push({ value: literal(value), ref: { file, line: i + 1 } });
  }
}

function value_claim(claim, facts, compare) {
  const toggle = claim.match(/\x60((?:--)?[\w-]+)\x60\s+(?:(?:vem|fica|está|is)\s+)?(ativad[oa]|desativad[oa]|ligad[oa]|desligad[oa]|enabled|disabled|on|off) (?:por padrão|by default)[.!]?\s*$/i);
  if (toggle) {
    const entries = facts.get(toggle[1]) ?? [];
    const expected = /^(?:ativad[oa]|ligad[oa]|enabled|on)$/i.test(toggle[2]);
    const actual = entries.length === 1 && typeof entries[0].value === 'boolean' ? entries[0].value : undefined;
    compare('default', expected, actual, entries.map(s => s.ref));
    return;
  }
  const match = claim.match(/\x60((?:--)?[\w-]+(?:\(\))?)\x60\s+(?:(?:always|sempre)\s+)?(retorna|returns|é|is|usa|uses|defaults to|tem como padrão)\s+(?:\x60([\w.-]+)\x60|(true|false|-?\d+(?:\.\d+)?))[.!]?\s*$/i);
  if (!match) return;
  const [, key, verb, quoted, bare] = match;
  const expected = literal(quoted ?? bare) ?? quoted;
  const entries = facts.get(key) ?? [];
  const simple = !/\b(?:se|caso|quando|exceto|if|unless|when|exemplo|example)\b/i.test(claim.slice(0, match.index));
  const option = key.startsWith('--');
  const is_default = /padrão|default/i.test(claim);
  const kind = is_default ? 'default' : key.endsWith('()') ? 'return' : 'literal';
  const eligible = simple && (!option || is_default) && (!/^usa|^uses/i.test(verb) || is_default);
  compare(kind, expected, eligible && entries.length === 1 ? entries[0].value : undefined, entries.map(s => s.ref));
}

function behavior_index() {
  const functions = new Map(), routes = new Map(), tests = new Map();
  function index(file, lines, test) {
    for (const [i, line] of lines.entries()) {
      const ref = { file, line: i + 1 };
      if (test) {
        const title = line.match(/^\s*(?:test|it)\(['"]([\w-]+)\s/)?.[1];
        if (title && !tests.has(title)) tests.set(title, ref);
        continue;
      }
      const name = line.match(/^(?:export )?(?:async )?function (\w+)\(/)?.[1];
      if (name) functions.set(name, functions.has(name) ? null : ref);
      const command = line.match(/^\s*(?:case |if \(command === )['"]([\w-]+)['"]/)?.[1];
      if (!command) continue;
      const body = lines.slice(i, i + 6).join('\n').split(/\n\s*(?:case |if \(command === )/)[0];
      const calls = [...body.matchAll(/\b(\w+)\(/g)].map(match => match[1]);
      routes.set(file + '#' + command, { ref, calls });
    }
  }
  function review(claim, bin, compare) {
    for (const match of claim.matchAll(/\x60([\w-]+) ([\w-]+)[^\x60]*\x60\s+(.+?)(?=[.!?](?:\s|$)|$)/g)) {
      const [, cli, command, phrase] = match;
      if (!Object.hasOwn(bin, cli) || typeof bin[cli] !== 'string' || !/^(?:(?:não|nunca|sempre|always|never|does not)\s+)?(?:executa|revalida|repete|aceita|exige|bloqueia|permite|salva|rejeita|recusa|apaga|grava|cria|envia|publica|encerra|usa|uses|runs?|checks?|requires?|allows?|deletes?|writes?|sends?|accepts?|rejects?)\b/i.test(phrase)) continue;
      const entry = bin[cli].replace(/^\.\//, '');
      const route = routes.get(entry + '#' + command);
      const refs = route ? [route.ref, ...route.calls.map(name => functions.get(name)).filter(Boolean).slice(0, 3)] : [];
      if (tests.has(command)) refs.push(tests.get(command));
      compare('behavior', match[0].trim(), undefined, refs);
    }
  }
  return { index, review };
}

function sources(root, documents) {
  const behavior = behavior_index();
  const facts = new Map(), skills = new Map(), scripts = new Map();
  let manifest, json;
  for (const file of project_files(root)) {
    const catalog = file.match(/^((?:plugins\/[^/]+\/)?skills)\/[^/]+\/SKILL\.md$/)?.[1];
    const guide = /^(?:plugins\/[^/]+\/)?(?:README\.md|skills\/[^/]+\/(?:SKILL|references\/[^/]+)\.md)$/.test(file);
    if (file !== 'package.json' && !guide && (!/\.[cm]?[jt]sx?$/.test(file)
      || /(^|\/)(?:fixtures?|dist|build|vendor|node_modules|docs?)\//.test(file))) continue;
    const source = project_path(root, ...file.split('/'));
    const stat = lstatSync(source, { throwIfNoEntry: false });
    if (!stat?.isFile()) continue;
    if (guide) {
      if (stat.size <= 1024 * 1024 && !documents.has(file)) documents.set(file, readFileSync(source, 'utf8'));
      if (!catalog) continue;
      if (!skills.has(catalog)) skills.set(catalog, []);
      skills.get(catalog).push({ file, line: 1 });
      continue;
    }
    if (stat.size > 1024 * 1024) continue;
    const body = readFileSync(source, 'utf8');
    const lines = body.split('\n');
    if (file === 'package.json') {
      manifest = JSON.parse(body);
      json = key => ({ file, line: Math.max(1, lines.findIndex(line => line.includes(JSON.stringify(key))) + 1) });
      continue;
    }
    const test = /(^|\/)(?:tests?|__tests__)\/|\.(?:test|spec)\./.test(file);
    behavior.index(file, lines, test);
    if (test) continue;
    add_facts(facts, file, lines);
    // Only count literal tuples when the runner actually consumes that list.
    const start = lines.findIndex(line => /^const cases = \[$/.test(line));
    const end = lines.findIndex((line, i) => i > start && /^\];?$/.test(line));
    const use = lines.findIndex((line, i) => i > end && /\bcases\.(entries|map|forEach)\(/.test(line));
    if (start < 0 || end < 0 || use < 0 || /\bcases\.(push|unshift|pop|shift|splice)\(/.test(body)) continue;
    const rows = lines.slice(start + 1, end).filter(line => line.trim());
    if (rows.every(row => /^\s*\['(?:[^'\\]|\\.)*',\s*(?:'(?:[^'\\]|\\.)*'|[\w.]+)\],?\s*$/.test(row))) {
      scripts.set(file, { value: rows.length, refs: [{ file, line: start + 1 }, { file, line: use + 1 }] });
    }
  }
  return { behavior, facts, catalog: skills.size === 1 ? [...skills.values()][0] : [], scripts, manifest, json };
}

const npm = /\bnpm run(?:-script)?\s+(?:--silent\s+)?([a-z0-9][\w:.-]*[\w-]|[a-z0-9])\b/g;
const commands = line => [...line.matchAll(npm)].map(match => match[1]);

function reviewed_claims(root, documents, options) {
  const file = state_path(root, 'audit', 'doc-rot.json');
  if (!options.record && !existsSync(file)) return [];
  const files = new Set(project_files(root));
  function evidence_source(name) {
    if (!files.has(name) || !/\.(?:[cm]?[jt]sx?|py|go|rb|rs|java|kt|cs|php|swift|sql|sh|c|cpp|h|ya?ml|toml|json)$/.test(name)
      || /(^|\/)(?:docs?|node_modules|fixtures?|vendor|\.env)(\/|$)/.test(name)) return;
    const source = project_path(root, ...name.split('/'));
    const stat = lstatSync(source, { throwIfNoEntry: false });
    if (stat?.isFile() && stat.size <= 1024 * 1024) return readFileSync(source, 'utf8');
  }
  function load() {
    if (!existsSync(file)) return [];
    const body = readFileSync(file, 'utf8');
    const last = readJson(receipt_path(root, file), []).at(-1);
    if (last?.step !== 'doc_rot_review' || last.content_sha256 !== sha256(body)) {
      throw new EosError('unverified_doc_review', 'O parecer de documentação não corresponde ao registro local de autoria.');
    }
    return JSON.parse(body);
  }
  function invalid() {
    throw new EosError('invalid_doc_review', 'Confira a afirmação, o veredito, a observação e as linhas literais de evidência no checkout atual.');
  }
  function record() {
    let data;
    try { data = JSON.parse(readFileSync(0, 'utf8')); } catch { invalid(); }
    if (!Array.isArray(data) || !data.length) invalid();
    const author = authorship(root, options);
    const rows = load();
    for (const entry of data) {
      const { file: name, line, claim, observed, verdict, evidence } = entry ?? {};
      const body = documents.get(name);
      if (!body || /^docs?\/(?:plans|research|reports)\//.test(name) || !Number.isInteger(line) || typeof claim !== 'string' || !claim.trim() ||
          !body.split('\n')[line - 1]?.includes(claim) || !['confirmed', 'contradicted'].includes(verdict) ||
          typeof observed !== 'string' || !observed.trim() || !Array.isArray(evidence) || !evidence.length) invalid();
      const refs = evidence.map(ref => {
        const code = evidence_source(ref?.file);
        if (!code || !Number.isInteger(ref.line) || typeof ref.quote !== 'string' || !ref.quote.trim()
          || code.split('\n')[ref.line - 1]?.trim() !== ref.quote.trim()) invalid();
        return { file: ref.file, line: ref.line, sha256: sha256(code) };
      });
      const row = { file: name, line, claim, observed, verdict, evidence: refs, author, sha256: sha256(body) };
      const index = rows.findIndex(old => old.file === name && (
        (old.line === line && old.claim === claim) ||
        (old.sha256 !== row.sha256 && (old.claim === claim || (old.line === line && !body.includes(old.claim))))));
      if (index < 0) rows.push(row);
      else rows[index] = row;
    }
    const inputs = new Map(rows.flatMap(row => [row, ...row.evidence]).map(ref => [ref.file, ref.sha256]));
    const content = JSON.stringify(rows, null, 2) + '\n';
    write_atomic(file, content, 0o600);
    record_artifact(root, file, content, 'doc_rot_review', [...inputs].map(([source, sha256]) => ({ source, sha256 })), author);
    return rows;
  }
  if (options.record) mkdirSync(state_path(root, 'audit'), { recursive: true });
  const rows = options.record ? with_lock(file + '.lock', record) : load();
  return rows.filter(row => documents.has(row.file)).map(row => {
    const stale = row.sha256 !== sha256(documents.get(row.file))
      || row.evidence.some(ref => ref.sha256 !== sha256(evidence_source(ref.file) ?? ''));
    return { ...row, stale };
  });
}

export function semantic_audit(root, documents, findings, options) {
  const { behavior, facts, catalog, scripts, manifest, json } = sources(root, documents);
  const bin = typeof manifest?.bin === 'string' ? { [manifest.name]: manifest.bin } : manifest?.bin ?? {};
  const summary = { checked: 0, confirmed: 0, review: [], reviewed: [] };
  for (const [file, body] of documents) {
    if (/^docs?\/(?:plans|research|reports)\//.test(file)) continue;
    const lines = body.split('\n');
    let fence, shell, comment;
    for (const [i, claim] of lines.entries()) {
      if (!fence && (comment || claim.includes('<!--'))) {
        comment = !claim.includes('-->');
        continue;
      }
      const start = claim.match(/^ {0,3}(\x60{3,}|~{3,})(\S*)/);
      if (start) {
        if (!fence) { fence = start[1]; shell = /^(?:sh|bash|zsh|shell|console)$/.test(start[2]); }
        else if (start[1].startsWith(fence)) fence = null;
        continue;
      }
      if ((fence && !shell) || /^(?: {4}|\t|>|<!--)/.test(claim)) continue;
      function compare(kind, documented, actual, evidence, equal = documented === actual) {
        const item = { kind, file, line: i + 1, claim: claim.trim(), documented, evidence };
        if (actual === undefined) { summary.review.push(item); return; }
        summary.checked++;
        if (equal) summary.confirmed++;
        else findings.push({ code: 'semantic_mismatch', ...item, actual, action: 'review_claim' });
      }
      const names = fence && !/^\s*(?:\$ )?npm run/.test(claim) ? [] : commands(claim);
      for (const name of names) {
        if (!manifest) continue;
        const defined = Object.hasOwn(manifest.scripts ?? {}, name);
        compare('npm_script', name, defined ? name : null, [json(defined ? name : 'scripts')]);
      }
      if (fence) continue;
      const target = claim.match(/\x60npm run ([\w:.-]+)\x60 (?:executa|chama|runs|invokes) \x60(node [\w./-]+)\x60/i);
      if (target && Object.hasOwn(manifest?.scripts ?? {}, target[1])) {
        const command = manifest.scripts[target[1]];
        compare('script_target', target[2], /^node [\w./-]+$/.test(command) ? command : undefined, [json(target[1])]);
      }
      value_claim(claim, facts, compare);
      behavior.review(claim, bin, compare);
      const total = skill_count(claim);
      if (total >= 0 && catalog.length) compare('skill_count', total, catalog.length, catalog);
      const node = claim.match(/\bNode(?:\.js)?\s+v?(\d+(?:\.\d+){0,2})(?:\+| ou superior| or (?:higher|later))/i)?.[1];
      if (node && manifest) {
        const minimum = String(manifest.engines?.node ?? '').match(/^>=\s*(\d+(?:\.\d+){0,2})$/)?.[1];
        const version = n => n?.replace(/(?:\.0)+$/, '');
        compare('node_minimum', node, minimum, [json('node')], version(node) === version(minimum));
      }
      const size = claim.match(/\b(\d+) (?:pedidos fictícios|casos de teste|test cases|prompts)\b/i);
      if (size && manifest) {
        const nearby = names.length ? names : commands(lines.slice(i + 1, i + 6).join('\n'));
        const [name] = new Set(nearby).size === 1 ? nearby : [];
        const runner = typeof manifest.scripts?.[name] === 'string' && manifest.scripts[name].match(/^node\s+(?:\.\/)?([\w./-]+)\s*$/)?.[1];
        const cases = scripts.get(runner);
        compare('case_count', Number(size[1]), cases?.value, [json(name ?? 'scripts'), ...cases?.refs ?? []]);
      }
    }
  }
  for (const row of reviewed_claims(root, documents, options)) {
    const same = item => row.file === item.file && row.line === item.line && (row.claim === item.documented || row.claim === item.claim);
    if (row.stale) {
      if (!summary.review.some(same)) summary.review.push({ kind: 'stale_review', file: row.file, line: row.line, claim: row.claim });
      continue;
    }
    summary.review = summary.review.filter(item => !same(item));
    summary.reviewed.push(row);
    if (row.verdict === 'contradicted') findings.push({ code: 'semantic_contradiction', file: row.file, line: row.line,
      claim: row.claim, actual: row.observed, evidence: row.evidence, action: 'review_claim' });
  }
  const contradicted = summary.checked - summary.confirmed;
  const mismatch = contradicted || summary.reviewed.some(row => row.verdict === 'contradicted');
  const status = mismatch ? 'mismatch' : summary.review.length ? 'needs_review' : summary.checked || summary.reviewed.length ? 'matched' : 'no_evidence';
  return { status, ...summary, contradicted };
}
