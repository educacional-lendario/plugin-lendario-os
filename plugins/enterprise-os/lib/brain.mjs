import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { EosError, project_environment, repoKey } from './git.mjs';
import { readJson, readMachineConfig, readProjectConfig, readWork, sha256, update_connections, updateWork, workDir } from './store.mjs';

// The address format published in the Company Brain cloud contract. A token never goes anywhere else.
const CLOUD_URL = /^https:\/\/[a-z0-9]{20}\.supabase\.co\/functions\/v1\/brain$/;
const expand = value => path.resolve(value.replace(/^~(?=$|\/)/, homedir()));

export function connection(root, env = process.env) {
  const config = readMachineConfig(env);
  return config.repositories[repoKey(root)] ?? null;
}

export function connectBrain(root, { name = 'company', url, core, folder, db, replace = false }, env = process.env) {
  let brain;
  if (url) {
    if (!CLOUD_URL.test(url)) throw new EosError('invalid_url', 'Use o endereço do Company Brain exibido no aplicativo, com final /functions/v1/brain.');
    if (core || folder || db) throw new EosError('conflicting_arguments', 'Use --url sozinho ou --core com --folder ou --db.');
    brain = { url };
  } else {
    if (!core || Boolean(folder) === Boolean(db)) throw new EosError('missing_argument', 'Informe --url ou combine --core com uma das opções --folder ou --db.');
    const program = path.join(expand(core), 'core', 'brain.py');
    if (!existsSync(program)) throw new EosError('brain_not_found', `Programa ausente em ${program}.`);
    const data = expand(folder || db);
    if (!existsSync(data)) throw new EosError('brain_not_found', `Caminho inexistente em ${data}.`);
    const inside = path.relative(realpathSync(root), realpathSync(program));
    if (!inside.startsWith('..') && !path.isAbsolute(inside)) {
      throw new EosError('untrusted_core', 'O Company Brain precisa estar fora do repositório em que você trabalha.');
    }
    brain = { core: expand(core), [folder ? 'folder' : 'db']: data };
  }
  const key = repoKey(root);
  update_connections(env, repositories => {
    const { name: _, ...saved } = repositories[key] ?? brain;
    if (!replace && JSON.stringify(saved) !== JSON.stringify(brain)) {
      throw new EosError('already_connected', 'Este repositório já usa outro Company Brain.', 'Confirme com a pessoa e repita com --replace.');
    }
    repositories[key] = { name, ...brain };
  });
  return { name, ...brain };
}

export function disconnectBrain(root, env = process.env) {
  const key = repoKey(root);
  update_connections(env, repositories => { delete repositories[key]; });
  return { mode: 'standalone' };
}

export async function callBrain(brain, operation, args, { env = process.env, fetchImpl = fetch } = {}) {
  const body = JSON.stringify({ version: 1, operation, arguments: args });
  let reply;
  if (brain.url) {
    if (!CLOUD_URL.test(brain.url)) throw new EosError('invalid_url', 'O endereço salvo do Company Brain é inválido.');
    if (!env.COMPANY_BRAIN_TOKEN) throw new EosError('missing_token', 'Falta definir COMPANY_BRAIN_TOKEN no ambiente.', 'Use apenas um token de agente.');
    if (env.COMPANY_BRAIN_URL !== brain.url) {
      throw new EosError('unconfirmed_destination', 'COMPANY_BRAIN_URL não corresponde ao endereço conectado, então o token não foi enviado.', 'A pessoa define COMPANY_BRAIN_URL junto com o token, com o endereço mostrado no aplicativo.');
    }
    let response;
    try {
      response = await fetchImpl(brain.url, {
        method: 'POST', body, redirect: 'error', signal: AbortSignal.timeout(20000),
        headers: { 'content-type': 'application/json', authorization: `Bearer ${env.COMPANY_BRAIN_TOKEN}` },
      });
      reply = await response.json();
    } catch (error) {
      throw new EosError('brain_unavailable', `O Company Brain não respondeu (${error.name}).`);
    }
  } else {
    const database = brain.folder ? path.join(brain.folder, '.company-brain', 'company.sqlite3') : brain.db;
    if (!existsSync(database)) throw new EosError('brain_not_found', 'Base do Company Brain indisponível. Confira a conexão.');
    const access = ['remember', 'propose_items'].includes(operation) ? [] : ['--read-only'];
    const run = spawnSync(env.COMPANY_BRAIN_PYTHON || 'python3',
      [path.join(brain.core, 'core', 'brain.py'), '--agent', '--permit', operation, ...access,
        ...(brain.folder ? ['--folder', brain.folder] : ['--db', brain.db])],
      { input: body, encoding: 'utf8', env, maxBuffer: 32 * 1024 * 1024, timeout: 60000 });
    try {
      reply = JSON.parse(run.stdout);
    } catch {
      throw new EosError('brain_unavailable', `Falha na execução do Company Brain (${run.error?.code || run.status}). Confira o Python e o diretório do núcleo.`);
    }
  }
  if (!reply?.ok) throw new EosError(`brain_${reply?.error?.code || 'error'}`, reply?.error?.message || 'O Company Brain recusou o pedido.', reply?.error?.hint);
  return reply.result;
}

function standalone(root) {
  const project_id = readProjectConfig(root).brain_project_id;
  return project_id
    ? { mode: 'standalone', expected_project_id: project_id, note: 'Este projeto usa o Company Brain, mas este computador não está conectado. Pode haver decisões da empresa. Avise e ofereça a conexão.' }
    : { mode: 'standalone', note: 'Modo local sem Company Brain. Use o repositório e as informações da pessoa responsável.' };
}

export async function brainStatus(root, options = {}) {
  const brain = connection(root, options.env);
  if (!brain) return standalone(root);
  const project = readProjectConfig(root).brain_project_id;
  if (project) await callBrain(brain, 'business_context', { project_id: project, budget_bytes: '16000' }, options);
  else await callBrain(brain, 'overview', {}, options);
  return { mode: 'connected', name: brain.name, transport: brain.url ? 'cloud' : 'local', project_id: project };
}

export async function brainContext(root, task, options = {}) {
  if (!task) throw new EosError('missing_argument', 'Descreva a situação em palavras simples.');
  const brain = connection(root, options.env);
  if (!brain) return standalone(root);
  const project = readProjectConfig(root).brain_project_id;
  const result = await callBrain(brain, 'task_context', { task, ...(project ? { project_id: project } : {}), budget_bytes: '16000' }, options);
  return { mode: 'connected', name: brain.name, project_id: project, readiness: result.readiness ?? { status: 'unknown' }, context: result };
}

export async function project_brief(root, options = {}) {
  const brain = connection(root, options.env);
  if (!brain) return standalone(root);
  const project_id = readProjectConfig(root).brain_project_id;
  if (!project_id) throw new EosError('no_brain_project', 'Vincule um projeto antes de consultar a empresa.', 'eos init --brain-project <id>');
  const context = await callBrain(brain, 'business_context', { project_id, budget_bytes: '16000' }, options);
  return { mode: 'connected', name: brain.name, project_id, context };
}

/** Sends what the work taught as proposals. The brain keeps them pending until a person approves there. */
export async function proposeMemory(root, slug, { dryRun = false, confirm, ...options } = {}) {
  if (dryRun && confirm !== undefined) throw new EosError('conflicting_arguments', 'Use --dry-run ou --confirm, um de cada vez.');
  const dir = workDir(root, slug);
  const state = readWork(root, slug);
  const brain = connection(root, options.env);
  const entries = readJson(workDir(root, slug, 'memory.json'), null);
  if (!Array.isArray(entries) || !entries.length) {
    throw new EosError('no_memory', 'Nenhuma proposta em memory.json.', `Preencha ${path.join(dir, 'memory.json')}.`);
  }
  const project = readProjectConfig(root).brain_project_id;
  if (entries.length > 200) throw new EosError('invalid_memory', 'Envie até 200 propostas por lote.');
  const scope = 'eos-' + sha256(JSON.stringify([project, slug, state.created_at])).slice(0, 24);
  const date = (state.memory_date || new Date().toISOString()).slice(0, 10);
  const records = new Map();
  const keys = new Set();
  const items = entries.map((entry, position) => {
    for (const field of ['key', 'kind', 'title', 'text', 'excerpt']) {
      if (typeof entry?.[field] !== 'string' || !entry[field].trim()) throw new EosError('invalid_memory', `Preencha ${field} na proposta ${position + 1}.`);
    }
    if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(entry.key) || keys.has(entry.key) || !/^[a-z][a-z0-9_-]{0,63}$/.test(entry.kind)) {
      throw new EosError('invalid_memory', 'Use chaves únicas e tipos em inglês, com letras minúsculas, números, hífen ou sublinhado.');
    }
    keys.add(entry.key);
    const { key, source, record_id, ...fields } = entry;
    const id = `${scope}-${key}`;
    if (['id', 'project_id', 'preview', 'status'].some(field => field in fields)) {
      throw new EosError('invalid_memory', 'Identificador, projeto, prévia e estado são definidos pelo sistema.');
    }
    if (record_id !== undefined) {
      if (source !== undefined || typeof record_id !== 'string' || !record_id.trim()) {
        throw new EosError('invalid_memory', 'Use record_id para citar uma fonte existente ou source para enviar um arquivo local.');
      }
      return { ...fields, id, record_id };
    }
    if (!['spec.md', 'outcome.md'].includes(source)) throw new EosError('invalid_memory', 'Indique spec.md ou outcome.md em source, ou informe record_id.');
    const file = workDir(root, slug, source);
    const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
    if (!text.includes(entry.excerpt)) throw new EosError('invalid_memory', `O trecho de ${entry.key} não consta em ${entry.source}.`, 'Copie o trecho literalmente.');
    const recordId = `${scope}-${entry.source.replace('.md', '')}-${sha256(text).slice(0, 12)}`;
    records.set(recordId, { id: recordId, title: `${state.title} (${entry.source})`, text,
      source: `enterprise-os://${scope}/${slug}/${entry.source}`, source_date: date,
      ...(brain?.url && project ? { project_id: project } : {}) });
    return { ...fields, id, record_id: recordId };
  });
  const payload = { project_id: project, records: [...records.values()], items };
  const confirmation = brain && project ? sha256(JSON.stringify([brain, payload])) : null;
  if (confirm === undefined) {
    return { sent: false, mode: brain ? 'connected' : 'standalone', destination: brain?.name ?? null,
      ...(brain?.url ? { destination_url: brain.url } : brain ? { destination_path: brain.folder ?? brain.db } : {}),
      confirmation, ...payload };
  }
  if (!brain) throw new EosError('not_connected', 'Nenhum Company Brain conectado. A proposta continua local.');
  if (!project) throw new EosError('no_brain_project', 'Vincule o repositório a um projeto do Company Brain.', 'eos init --brain-project <id>');
  if (confirm !== confirmation) throw new EosError('stale_preview', 'O conteúdo ou o destino diverge da prévia.', `eos brain propose ${slug} --dry-run`);
  // SQLite saves the source outside the project. Verify the target exists before this first write.
  if (!brain.url && records.size) await callBrain(brain, 'business_context', { project_id: project, budget_bytes: '16000' }, options);
  updateWork(root, slug, current => { current.memory_date = date; });
  for (const record of payload.records) {
    const receipt = await callBrain(brain, 'remember', record, options);
    if (receipt?.id !== record.id) throw new EosError('brain_incomplete_receipt', 'O Company Brain não confirmou a fonte. Confira os registros antes de repetir.');
  }
  const result = await callBrain(brain, 'propose_items', { project_id: project, items }, options);
  const rows = result?.results;
  if (!Array.isArray(rows) || rows.length !== items.length || rows.some((row, i) =>
    row?.id !== items[i].id || !['created', 'cited', 'unchanged', 'superseded', 'error'].includes(row.status))) {
    throw new EosError('brain_incomplete_receipt', 'Faltou confirmar cada proposta. Consulte o Company Brain antes de repetir.');
  }
  const failed = rows.filter(item => item.status === 'error');
  updateWork(root, slug, current => { current.memory = { at: new Date().toISOString(), proposed: items.length - failed.length, failed: failed.length }; });
  return { sent: true, mode: 'connected', pending_human_approval: rows.some(item => ['created', 'cited'].includes(item.status)), failed: failed.length, result };
}

// Inspect names before opening a file. Recursive directory reads can follow symlinks back into a parent.
function inventory(base, layer) {
  const result = { layer, readable: 0, skipped: 0, unfilled: [], needs_ingest: [] };
  const pending = [path.join(base, layer)];
  const sensitive = /(?:^|[_.-])(?:credentials?|client_secret|secrets?|tokens?|auth|service[_-]account|senhas?|credencia(?:l|is)|segredos?)(?:[_.-]|$)/i;
  while (pending.length) {
    const dir = pending.pop();
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || entry.isSymbolicLink() || sensitive.test(entry.name)) {
        result.skipped++;
        continue;
      }
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        pending.push(file);
        continue;
      }
      const relative = path.relative(base, file);
      if (!entry.isFile() || /(?:^id_(rsa|dsa|ecdsa|ed25519)|\.(pem|key|p12|pfx|keystore)$)/i.test(entry.name) ||
          /\/eu\/camada profunda\.md$/i.test(relative.split(path.sep).join('/')) ||
          /conflicted copy|c[oó]pia em conflito|sync[_ -]?conflict/i.test(entry.name)) {
        result.skipped++;
        continue;
      }
      if (!/\.(md|txt|ya?ml|csv|json)$/i.test(entry.name) || lstatSync(file).size > 12 * 1024 * 1024) {
        result.needs_ingest.push(relative);
        continue;
      }
      const body = readFileSync(file, 'utf8');
      if (/^\s*["']?(?:(?:private|privad[oa]|sens[ií]vel|secret|secreto)["']?\s*:\s*["']?(?:true|yes|sim|1)|access["']?\s*:\s*["']?agent_denied)\b/im.test(body)) {
        result.skipped++;
        continue;
      }
      result.readable++;
      if (/\bPLACEHOLDER\b/.test(body)) result.unfilled.push(relative);
    }
  }
  result.unfilled.sort();
  result.needs_ingest.sort();
  return result;
}

export function importPlan(source, { core, folder, area = 'company' }) {
  if (!source || !core || !folder) throw new EosError('missing_argument', 'Informe a pasta de origem, --core e --folder.');
  const base = expand(source);
  const layers = lstatSync(base, { throwIfNoEntry: false })?.isDirectory()
    ? readdirSync(base, { withFileTypes: true }).filter(entry => entry.isDirectory() && /^L[0-4]-/.test(entry.name))
      .map(entry => entry.name).sort() : [];
  if (!layers.length) throw new EosError('not_a_business_folder', `Nenhuma pasta de L0 a L4 em ${base}.`);
  const tool = path.join(expand(core), 'tools', 'folder.py');
  const report = layers.map(layer => inventory(base, layer));
  const usable = report.filter(item => item.readable);
  if (!usable.length) return { layers: report, commands: [], note: 'Nenhuma fonte de texto elegível. Nenhum comando a executar.' };
  const target = expand(folder);
  return {
    layers: report,
    commands: [
      ...(existsSync(path.join(target, '.company-brain')) ? [] : [['python3', tool, 'init', target]]),
      ...usable.map(item => ['python3', tool, 'link', target, path.join(base, item.layer), '--label', item.layer.toLowerCase(), '--area', area]),
      ['python3', tool, 'sync', target],
    ],
    note: 'Esta estimativa não filtra a sincronização. Os comandos vinculam pastas inteiras. Confira os arquivos e as permissões antes de executá-los. Uma pessoa aprova as regras e decisões no Company Brain.',
  };
}
