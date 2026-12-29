import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { PLATFORM, audit_sql, catalog_guard, explain_findings, user_schema } from './audit.mjs';
import { EosError, identifier, literal, read_only, run, run_tool, sha256, target } from './psql.mjs';
import { authorship } from '../signature.mjs';
import { project_path } from '../store.mjs';
import { NEVER, lint, split, unwrap } from './sql.mjs';

const HELP = `eos data: PostgreSQL e Supabase com ensaio antes de gravar. A saída é JSON.

Uso  eos data <comando> [opções]

Só leitura
  check                         testar conexão, versões e tipo de banco
  inspect [--table T]           listar tabelas ou detalhar uma
  audit [--only security|performance|schema]
  health                        conexões, travas, consultas caras e tamanho
  query "SELECT ..."            consultar em transação só de leitura [--limit N]
  explain "SQL" [--analyze]     ler o plano e apontar o gargalo
                                query e explain aceitam --as USUÁRIO para usar as políticas dele
  lint ARQUIVO                  analisar uma migração sem conectar

Ensaio (executa e desfaz)
  dry-run ARQUIVO               mostrar travas, linhas alteradas e problemas novos
  rls TABELA --owner COLUNA --users A,B [--writes] [--public-read]
  load TABELA ARQUIVO.csv [--key COLUNAS] [--on-conflict update|nothing]

Grava
  apply ARQUIVO --confirm CÓDIGO
  load TABELA ARQUIVO.csv ... --confirm CÓDIGO
  snapshot [--schema-only] [--table T]
  restore ARQUIVO --to VARIÁVEL        só em banco vazio

Opções
  --env NOME          variável com o endereço (padrão: SUPABASE_DB_URL ou DATABASE_URL)
  --role PAPEL        papel usado por --as e rls (padrão: authenticated)
  --setting NOME      sem Supabase, a configuração lida pelas políticas, como app.user_id
  --remote            permitir ensaio ou gravação fora desta máquina
  --accept A,B        aceitar riscos apontados pelo lint
  --backup ARQUIVO    cópia feita por snapshot, exigida ao apagar dados
  --backup-note TEXTO cópia externa já conferida, como PITR
  --outside-tool      aplicar mesmo com histórico de outra ferramenta
  --timeout TEMPO     limite por comando (padrão: 60s)`;
const LOCK = 7236001;
const text = { type: 'string' }; const flag = { type: 'boolean' };
const OPTIONS = { env: text, table: text, only: text, limit: text, analyze: flag, owner: text, users: text, as: text, role: text, setting: text, writes: flag, 'public-read': flag, key: text, 'on-conflict': text, confirm: text, 'schema-only': flag, to: text, remote: flag, accept: text, backup: text, 'backup-note': text, timeout: text, 'outside-tool': flag };

const read_file = file => {
  if (!file || !existsSync(file)) throw new EosError('file_not_found', `Arquivo não encontrado: ${file ?? 'nenhum informado'}.`);
  return readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
};
const timeout_of = values => {
  const value = values.timeout ?? '60s';
  if (!/^\d+(ms|s|min)$/.test(value)) throw new EosError('invalid_arguments', 'Use --timeout como 500ms, 60s ou 10min.');
  return value;
};
const summary = to => ({ database: to.label, variable: to.variable, location: to.local ? 'local' : 'remote' });
function allow_write(to, values) {
  if (!to.local && !values.remote) throw new EosError('remote_target', `${to.label} não está nesta máquina. O ensaio também cria travas no banco.`, 'Ensaie primeiro em um banco local. Com autorização para este banco, repita com --remote.');
}
const single_query = (sql, pattern, message) => {
  const { statements, notes } = split(sql ?? '');
  if (statements.length !== 1 || notes.length || !pattern.test(statements[0].code)) throw new EosError('invalid_query', message);
  return statements[0].text;
};
// Read-only transactions still run functions. This list stops the known ones; a role without rights is the real barrier.
const SIDE_EFFECTS = /\b(pg_(terminate|cancel)_backend|pg_stat_reset\w*|pg_stat_statements_reset|pg_reload_conf|pg_rotate_logfile|pg_switch_wal|pg_promote|pg_(try_)?advisory_\w+|pg_notify|pg_logical_\w+|pg_(create|drop)_\w+|pg_replication_\w+|pg_wal_replay_\w+|pg_read_(binary_)?file|pg_ls_\w+|pg_file_\w+|pg_(start_|stop_)?backup\w*|pg_log_\w+|pg_import_\w+|lo_\w+|dblink\w*|set_config|setval|nextval|http_\w+|net\s*\.\s*\w+|cron\s*\.\s*(un)?schedule)\s*\(/i;
function no_side_effects(sql) {
  const found = split(sql).statements[0].code.replaceAll('"', '').match(SIDE_EFFECTS);
  if (found) throw new EosError('side_effect', `A função ${found[1]} age fora da transação de leitura.`, 'Peça à pessoa responsável para executar.');
}
const identity = (user, role, setting) => `${setting ? `select set_config(${literal(setting)}, ${literal(user ?? '')}, true)` : `select set_config('request.jwt.claims', ${literal(JSON.stringify(user ? { sub: user, role } : { role }))}, true), set_config('request.jwt.claim.sub', ${literal(user ?? '')}, true), set_config('request.jwt.claim.role', ${literal(role)}, true)`};\nset local role ${identifier(role)};\n`;
const as_user = values => (values.as ? identity(values.as, values.role ?? 'authenticated', values.setting) : '');
const mask = value => (typeof value === 'string' ? value.replace(/(password\s*(?:=|to)?\s*)'(?:[^']|'')*'?/gi, "$1'***'") : Array.isArray(value) ? value.map(mask) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, mask(item)])) : value);
const in_transaction = (values, body, finish) => `begin;\nset local lock_timeout = '3s';\nset local statement_timeout = ${literal(timeout_of(values))};\ndo $eos$ begin if not pg_try_advisory_xact_lock(${LOCK}) then raise exception 'eos_locked'; end if; end $eos$;\n${body}${finish};\n`;

function snapshot_destination() {
  const cwd = realpathSync(process.cwd());
  let root;
  for (let at = cwd; ; at = path.dirname(at)) {
    if (existsSync(path.join(at, '.git'))) { root = at; break; }
    if (at === path.dirname(at)) break;
  }
  const base = root ?? cwd;
  const dir = project_path(base, '.eos-data', 'snapshots');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, new Date().toISOString().replace(/[:.]/g, '-') + '-' + randomUUID() + '.dump');
  const blocked = new EosError('snapshot_not_private',
    'O Git não confirmou a exclusão da cópia e do recibo. Operação interrompida.',
    'Confira o índice e as regras em .eos-data/snapshots/.gitignore.');

  function ignored() {
    // A successful multi-path check only proves that at least one path is ignored.
    const statuses = [file, file + '.json'].map(target => spawnSync('git', ['check-ignore', '-q', '--', target], {
      cwd: root, stdio: 'ignore', env: { PATH: process.env.PATH, HOME: process.env.HOME, SystemRoot: process.env.SystemRoot },
    }).status);
    if (statuses.some(status => status !== 0 && status !== 1)) throw blocked;
    return statuses.every(status => status === 0);
  }

  function protect() {
    const ignore = project_path(base, '.eos-data', '.gitignore');
    const local = project_path(base, '.eos-data', 'snapshots', '.gitignore');
    if (!existsSync(ignore)) writeFileSync(ignore, '*\n', { flag: 'wx' });
    const covered = root ? ignored() : readFileSync(ignore, 'utf8').trim() === '*';
    if (!covered) {
      const rules = '/*.dump\n/*.dump.json\n';
      if (!existsSync(local)) writeFileSync(local, '/.gitignore\n' + rules, { flag: 'wx' });
      else if (!readFileSync(local, 'utf8').endsWith(rules)) appendFileSync(local, '\n' + rules);
      if (root && !ignored()) throw blocked;
    }
    return root ? true : null;
  }
  protect();
  return { dir, file, protect };
}

function check(to) {
  const { info } = run(to, emit => read_only('10s', emit('info', `select json_build_object('server', current_setting('server_version'), 'user', current_user, 'superuser', (select rolsuper from pg_roles where rolname = current_user), 'bypasses_rls', (select rolbypassrls from pg_roles where rolname = current_user), 'supabase', to_regnamespace('auth') is not null and exists (select 1 from pg_roles where rolname = 'authenticated'), 'extensions', (select json_agg(extname order by extname) from pg_extension), 'encrypted', coalesce((select ssl from pg_stat_ssl where pid = pg_backend_pid()), false), 'tables', (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.relkind in ('r','p') and ${user_schema('n.nspname')}))`)));
  let dump = null;
  try { dump = run_tool('pg_dump', ['--version'], to).stdout.match(/\d+(\.\d+)?/)?.[0] ?? null; } catch { /* reported below */ }
  const warnings = [];
  if (!dump) warnings.push('pg_dump não está instalado, então snapshot não funciona.');
  else if (parseInt(dump) < parseInt(info.server)) warnings.push(`pg_dump ${dump} é mais antigo que o servidor ${info.server}. Atualize o cliente para fazer cópias.`);
  if (to.pooled) warnings.push('A porta 6543 é do pooler por transação. Para migrações e cópias, use a conexão direta ou o pooler por sessão, na porta 5432.');
  if (info.bypasses_rls || info.superuser) warnings.push('Este usuário ignora a proteção por linha. Uma consulta que funciona aqui não prova que o usuário final tem acesso.');
  return { ...summary(to), ...info, pg_dump: dump, warnings };
}

const TABLE_LIST = `select coalesce(json_agg(t order by t."table"), '[]') from (select format('%s.%s', n.nspname, c.relname) as "table", c.relkind::text as kind, greatest(c.reltuples, 0)::bigint as estimated_rows, pg_size_pretty(pg_total_relation_size(c.oid)) as size, c.relrowsecurity as rls, (select count(*) from pg_policy p where p.polrelid = c.oid) as policies, obj_description(c.oid, 'pg_class') as comment from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.relkind in ('r','p','v','m') and not c.relispartition and ${user_schema('n.nspname')}) t`;
const table_detail = oid => `select json_build_object(
  'columns', (select json_agg(json_build_object('name', a.attname, 'type', format_type(a.atttypid, a.atttypmod), 'not_null', a.attnotnull, 'default', pg_get_expr(d.adbin, d.adrelid), 'identity', nullif(a.attidentity::text, ''), 'comment', col_description(a.attrelid, a.attnum)) order by a.attnum) from pg_attribute a left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum where a.attrelid = ${oid} and a.attnum > 0 and not a.attisdropped),
  'constraints', (select json_agg(json_build_object('name', conname, 'definition', pg_get_constraintdef(oid), 'validated', convalidated) order by contype, conname) from pg_constraint where conrelid = ${oid} and contype <> 'n'),
  'referenced_by', (select json_agg(distinct conrelid::regclass::text) from pg_constraint where confrelid = ${oid} and contype = 'f'),
  'indexes', (select json_agg(json_build_object('definition', pg_get_indexdef(i.indexrelid), 'valid', i.indisvalid, 'scans', s.idx_scan)) from pg_index i left join pg_stat_user_indexes s on s.indexrelid = i.indexrelid where i.indrelid = ${oid}),
  'rls', (select relrowsecurity from pg_class where oid = ${oid}),
  'policies', (select json_agg(json_build_object('name', policyname, 'command', cmd, 'roles', roles, 'permissive', permissive, 'using', qual, 'check', with_check)) from pg_policies p where format('%I.%I', p.schemaname, p.tablename)::regclass::oid = ${oid}),
  'triggers', (select json_agg(pg_get_triggerdef(oid)) from pg_trigger where tgrelid = ${oid} and not tgisinternal),
  'grants', (select json_agg(json_build_object('role', grantee, 'privilege', privilege_type)) from (select case x.grantee when 0 then 'PUBLIC' else pg_get_userbyid(x.grantee) end as grantee, x.privilege_type from pg_class c, aclexplode(coalesce(c.relacl, acldefault('r', c.relowner))) x where c.oid = ${oid}) g where grantee in ('anon','authenticated','PUBLIC')))`;

function health(to) {
  const { basic } = run(to, emit => read_only('15s', emit('basic', `select json_build_object(
    'database_size', pg_size_pretty(pg_database_size(current_database())),
    'connections', (select json_build_object('used', count(*), 'max', current_setting('max_connections')::int, 'idle_in_transaction', count(*) filter (where state like 'idle in transaction%')) from pg_stat_activity),
    'cache_hit_percent', (select round(100.0 * sum(blks_hit) / nullif(sum(blks_hit + blks_read), 0), 1) from pg_stat_database where datname = current_database()),
    'long_transactions', (select json_agg(json_build_object('pid', pid, 'user', usename, 'state', state, 'seconds', round(extract(epoch from now() - xact_start)), 'query', left(query, 200)) order by xact_start) from pg_stat_activity where xact_start < now() - interval '1 minute' and pid <> pg_backend_pid() and backend_type = 'client backend'),
    'blocked', (select json_agg(json_build_object('pid', pid, 'blocked_by', pg_blocking_pids(pid), 'seconds', round(extract(epoch from now() - query_start)), 'query', left(query, 200))) from pg_stat_activity where cardinality(pg_blocking_pids(pid)) > 0),
    'largest_tables', (select json_agg(t) from (select format('%s.%s', schemaname, relname) as "table", pg_size_pretty(pg_total_relation_size(relid)) as size, n_live_tup as rows, seq_scan, idx_scan, last_autovacuum, last_autoanalyze from pg_stat_user_tables where ${user_schema('schemaname')} order by pg_total_relation_size(relid) desc limit 10) t),
    'full_scans', (select json_agg(t) from (select format('%s.%s', schemaname, relname) as "table", seq_scan, seq_tup_read, idx_scan, n_live_tup as rows from pg_stat_user_tables where ${user_schema('schemaname')} and n_live_tup > 10000 and seq_scan > coalesce(idx_scan, 0) order by seq_tup_read desc limit 10) t),
    'statements_schema', (select n.nspname from pg_extension e join pg_namespace n on n.oid = e.extnamespace where e.extname = 'pg_stat_statements'))`)));
  const { statements_schema, ...rest } = basic;
  let expensive_queries = 'Ative a extensão pg_stat_statements para ver as consultas mais caras.';
  if (statements_schema) {
    try {
      expensive_queries = run(to, emit => read_only('15s', emit('top', `select coalesce(json_agg(t), '[]') from (select queryid::text, calls, round(total_exec_time::numeric) as total_ms, round(mean_exec_time::numeric, 1) as mean_ms, rows, left(query, 400) as query from ${identifier(statements_schema)}.pg_stat_statements s join pg_database d on d.oid = s.dbid where d.datname = current_database() order by total_exec_time desc limit 15) t`))).top;
    } catch (error) { expensive_queries = `Não foi possível ler pg_stat_statements: ${error.message}`; }
  }
  return mask({ ...summary(to), ...rest, expensive_queries });
}

function explain(to, sql, values) {
  const shape = values.analyze ? /^(select|with|values|table)\b/i : /^(select|with|values|table|insert|update|delete|merge)\b/i;
  const statement = single_query(sql, shape, values.analyze ? '--analyze executa a consulta, então aceita uma única leitura.' : 'Informe uma única instrução SQL.');
  no_side_effects(statement);
  const generic = /\$\d/.test(split(statement).statements[0].code);
  if (generic && values.analyze) throw new EosError('invalid_query', 'Troque $1, $2... por valores reais para usar --analyze.');
  const options = `format json, verbose false${values.analyze ? ', analyze, buffers' : ''}${generic ? ', generic_plan' : ''}`;
  const { plan } = run(to, emit => read_only(timeout_of(values), `${as_user(values)}do $eos$ declare p json; begin ${generic ? "if current_setting('server_version_num')::int < 160000 then raise exception 'Consultas com $1 exigem PostgreSQL 16. Use valores reais.'; end if; " : ''}execute ${literal(`explain (${options}) ${statement}`)} into p; perform set_config('eos.plan', p::text, true); end $eos$;\n${emit('plan', "current_setting('eos.plan')")}`));
  const [root] = plan; const notes = [];
  const walk = node => {
    const where = node['Relation Name'] ? ` em ${node['Relation Name']}` : ''; const loops = node['Actual Loops'] ?? 1;
    const actual = node['Actual Rows']; const dropped = (node['Rows Removed by Filter'] ?? 0) * loops;
    if (node['Node Type'] === 'Seq Scan' && (dropped > 10000 || (actual === undefined && node['Plan Rows'] > 0 && node['Total Cost'] > 10000))) notes.push({ code: 'full_scan', message: `Lê a tabela inteira${where}${dropped ? ` e descarta ${dropped} linhas` : ''}.`, fix: `Avalie um índice para o filtro ${node.Filter ?? 'usado'}.` });
    else if (dropped > 10000) notes.push({ code: 'late_filter', message: `Descarta ${dropped} linhas depois de ler${where}.`, fix: 'Inclua a coluna do filtro no índice.' });
    if (actual !== undefined && loops && Math.max(actual, 1) / Math.max(node['Plan Rows'], 1) > 10 || (actual !== undefined && loops && Math.max(node['Plan Rows'], 1) / Math.max(actual, 1) > 10 && node['Plan Rows'] > 1000)) notes.push({ code: 'wrong_estimate', message: `Previa ${node['Plan Rows']} linhas e encontrou ${actual} em ${node['Node Type']}${where}.`, fix: 'Rode ANALYZE. Se continuar, crie estatísticas estendidas para colunas relacionadas.' });
    if (node['Sort Space Type'] === 'Disk') notes.push({ code: 'sort_on_disk', message: `Ordenação usou ${node['Sort Space Used']} kB de disco.`, fix: 'Um índice na ordem pedida evita a ordenação. Aumentar work_mem é a segunda opção.' });
    if (loops > 1000 && node['Relation Name'] && (node['Actual Total Time'] ?? 0) * loops > 100) notes.push({ code: 'repeated_lookup', message: `Repetiu a leitura ${loops} vezes${where}.`, fix: 'Confira o índice da junção e se a consulta traz linhas demais.' });
    for (const child of node.Plans ?? []) walk(child);
  };
  walk(root.Plan);
  return { ...summary(to), executed: Boolean(values.analyze), planning_ms: root['Planning Time'], execution_ms: root['Execution Time'], estimated_cost: root.Plan['Total Cost'], findings: notes, plan: root.Plan };
}

const TOOLS = { 'public._prisma_migrations': 'Prisma', 'drizzle.__drizzle_migrations': 'Drizzle', 'public.knex_migrations': 'Knex', 'public.flyway_schema_history': 'Flyway', 'public.alembic_version': 'Alembic', 'public.django_migrations': 'Django', 'public.schema_migrations': 'Rails ou similar' };
function history(to, file, content) {
  const name = path.basename(file); const version = name.match(/^(\d{14})_(.+)\.sql$/);
  const { found } = run(to, emit => read_only('10s', emit('found', `select json_build_object('supabase', to_regclass('supabase_migrations.schema_migrations') is not null, 'own', case when to_regclass('eos_data.migrations') is not null then 'eos_data' when to_regclass('db_sage.migrations') is not null then 'db_sage' end, 'tools', (select json_agg(t) from unnest(array[${Object.keys(TOOLS).map(literal).join(',')}]) t where to_regclass(t) is not null))`)));
  if (found.supabase) {
    if (!version) throw new EosError('invalid_name', 'Este banco usa o histórico do Supabase. O arquivo precisa se chamar AAAAMMDDHHMMSS_nome.sql.', 'supabase migration new nome');
    const { row } = run(to, emit => read_only('10s', emit('row', `select json_build_object('known', exists (select 1 from supabase_migrations.schema_migrations where version = ${literal(version[1])}))`)));
    return { kind: 'supabase', applied: row.known, record: `insert into supabase_migrations.schema_migrations (version, name) values (${literal(version[1])}, ${literal(version[2])});\n` };
  }
  const digest = sha256(content);
  const ledger = found.own ?? 'eos_data'; // db_sage is the name used up to 0.1.3. Its history stays where it is.
  let known = null;
  if (found.own) known = run(to, emit => read_only('10s', emit('row', `select to_json(sha256) from ${ledger}.migrations where name = ${literal(name)}`))).row;
  if (known && known !== digest) throw new EosError('history_mismatch', `${name} já foi aplicado com outro conteúdo.`, 'Crie um arquivo novo com a correção. Não edite uma migração aplicada.');
  return { kind: ledger, tool: found.tools?.map(key => TOOLS[key]).join(', '), applied: Boolean(known), record: `create schema if not exists ${ledger};\ncreate table if not exists ${ledger}.migrations (name text primary key, sha256 text not null, applied_at timestamptz not null default now());\ninsert into ${ledger}.migrations (name, sha256) values (${literal(name)}, ${literal(digest)});\n` };
}

function review(file, values) {
  const content = read_file(file); const report = lint(content);
  if (!report.statements) throw new EosError('empty_file', 'O arquivo não tem nenhum comando SQL.');
  const accepted = [...new Set((values.accept ?? '').split(',').map(item => item.trim()).filter(Boolean))].sort();
  const blocks = item => item.level === 'error' && (NEVER.has(item.code) || !accepted.includes(item.code));
  return { content, report, accepted, blocks, blocking: report.findings.filter(blocks) };
}
function backup_of(to, values, tables) {
  if (values['backup-note']?.trim()) return { note: values['backup-note'].trim() };
  if (!values.backup) return null;
  const meta_file = `${values.backup}.json`;
  if (!existsSync(values.backup) || !existsSync(meta_file)) throw new EosError('invalid_backup', 'A cópia ou o registro dela não existe.', 'eos data snapshot');
  const meta = JSON.parse(readFileSync(meta_file, 'utf8'));
  if (meta.target_id !== to.id) throw new EosError('invalid_backup', 'A cópia é de outro banco.');
  if (meta.schema_only) throw new EosError('invalid_backup', 'A cópia tem só a estrutura, sem os dados.');
  if (sha256(readFileSync(values.backup)) !== meta.sha256) throw new EosError('invalid_backup', 'A cópia mudou depois de criada.');
  if (Date.now() - Date.parse(meta.created_at) > 86400000) throw new EosError('invalid_backup', 'A cópia tem mais de 24 horas.', 'eos data snapshot');
  const covered = meta.table?.replace(/^public\./, '');
  if (covered && tables.some(table => table !== covered)) throw new EosError('invalid_backup', `A cópia tem só a tabela ${meta.table}, e a mudança atinge outros dados.`, 'eos data snapshot');
  return { file: values.backup, sha256: meta.sha256, table: meta.table };
}
const approval = (to, kind, parts) => sha256(JSON.stringify([kind, to.id, ...parts])).slice(0, 20);
const migration_code = (to, plan, backup) => approval(to, 'apply', [sha256(plan.content), plan.accepted, backup]);
const LOCKS = `select coalesce(json_agg(t), '[]') from (select format('%s.%s', n.nspname, c.relname) as "table", string_agg(distinct l.mode, ', ') as modes, pg_size_pretty(pg_total_relation_size(c.oid)) as size, greatest(c.reltuples, 0)::bigint as estimated_rows from pg_locks l join pg_class c on c.oid = l.relation join pg_namespace n on n.oid = c.relnamespace where l.pid = pg_backend_pid() and c.relkind in ('r','p','m') and ${user_schema('n.nspname')} and l.mode in ('ShareLock','ShareRowExclusiveLock','ExclusiveLock','AccessExclusiveLock') group by n.nspname, c.relname, c.oid, c.reltuples) t`;
const COLUMNS = `select coalesce(json_agg(json_build_object('id', format('%s.%s', c.oid, a.attnum), 'name', format('%s.%s.%s', n.nspname, c.relname, a.attname))), '[]') from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace where c.relkind in ('r','p','m') and a.attnum > 0 and not a.attisdropped and ${user_schema('n.nspname')}`;
const EFFECTS = { AccessExclusiveLock: 'bloqueia leituras e escritas', ExclusiveLock: 'bloqueia escritas', ShareRowExclusiveLock: 'bloqueia escritas', ShareLock: 'bloqueia escritas' };

function dry_run(to, file, values) {
  allow_write(to, values);
  const plan = review(file, values); const { report, blocking } = plan;
  const backup = backup_of(to, values, report.data_loss_in); const past = history(to, file, plan.content);
  const base = { ...summary(to), file, findings: report.findings };
  if (past.applied) return { ...base, already_applied: true };
  const pending = [...new Set(blocking.map(item => item.code))]; let loss = [];
  if (pending.some(code => NEVER.has(code) || code === 'sequence_set')) return { ...base, executed: false, ready: false, blocking: pending };
  let result = { executed: false, note: 'Este comando não roda em transação, então não há ensaio. Teste em um banco local ou de homologação.' };
  if (report.transactional) {
    const started = Date.now();
    const rows = run(to, emit => in_transaction(values, `${emit('before', audit_sql())}${emit('tables', TABLE_LIST)}${emit('columns', COLUMNS)}${unwrap(plan.content)}\n;\nset constraints all immediate;\nreset role;\n${emit('locks', LOCKS)}${emit('changes', `select coalesce(json_agg(t), '[]') from (select format('%s.%s', schemaname, relname) as "table", n_tup_ins as inserted, n_tup_upd as updated, n_tup_del as deleted from pg_stat_xact_user_tables where ${user_schema('schemaname')} and n_tup_ins + n_tup_upd + n_tup_del > 0) t`)}${emit('columns_after', COLUMNS)}${emit('after', audit_sql())}`, 'rollback'));
    const key = item => JSON.stringify([item.code, item.subject ?? item.object, item.detail]); const seen = new Set(rows.before.map(key)); const existed = new Set(rows.tables.map(item => item.table));
    const kept = new Set(rows.columns_after.map(item => item.id)); // by id, so a rename is not a loss
    // What the database shows wins over what the text suggests: functions and triggers also delete.
    loss = [...rows.columns.filter(item => !kept.has(item.id)).map(item => `coluna ${item.name}`), ...rows.changes.filter(item => item.deleted && existed.has(item.table)).map(item => `${item.deleted} linhas de ${item.table}`)];
    result = {
      executed: true, rolled_back: true, elapsed_ms: Date.now() - started,
      locks: rows.locks.filter(item => existed.has(item.table)).map(item => ({ ...item, effect: EFFECTS[Object.keys(EFFECTS).find(mode => item.modes.split(', ').includes(mode))] })),
      row_changes: rows.changes, data_lost: loss, new_problems: explain_findings(rows.after.filter(item => !seen.has(key(item)))), solved_problems: explain_findings(rows.before.filter(item => !new Set(rows.after.map(key)).has(key(item)))).map(item => `${item.code} ${item.object}`),
    };
  }
  const needs_backup = (report.destructive || loss.length > 0) && !backup;
  for (const item of result.new_problems ?? []) {
    if (plan.blocks(item) && !pending.includes(item.code)) pending.push(item.code);
  }
  const ready = !pending.length && !needs_backup;
  return { ...base, ...result, ready, ...(pending.length ? { blocking: pending } : {}), ...(needs_backup ? { backup_required: true } : {}), ...(past.tool ? { managed_by: past.tool } : {}), ...(ready ? { confirmation: migration_code(to, plan, backup) } : {}) };
}

function apply(to, file, values) {
  allow_write(to, values);
  const plan = review(file, values); const backup = backup_of(to, values, plan.report.data_loss_in); const past = history(to, file, plan.content);
  if (past.applied) return { ...summary(to), file, applied: false, already_applied: true };
  if (plan.blocking.length) throw new EosError('blocked', `Riscos sem solução ou aceite: ${[...new Set(plan.blocking.map(item => item.code))].join(', ')}.`, 'eos data dry-run');
  if (plan.report.destructive && !backup) throw new EosError('backup_required', 'Esta migração apaga ou sobrescreve dados. É preciso ter uma cópia.', 'eos data snapshot, depois --backup ARQUIVO');
  if (past.tool && !values['outside-tool']) throw new EosError('managed_elsewhere', `Este banco registra migrações com ${past.tool}. Aplicar por fora quebraria esse histórico.`, 'Use o comando da própria ferramenta depois do ensaio.');
  if (values.confirm !== migration_code(to, plan, backup)) throw new EosError('confirmation_required', 'O código não corresponde a este arquivo, banco, aceite e cópia.', 'eos data dry-run');
  if (plan.report.transactional) {
    const guard = catalog_guard(plan.blocks);
    run(to, () => in_transaction(values, `${guard.before}${unwrap(plan.content)}\n;\nset constraints all immediate;\nreset role;\n${guard.check}${past.record}`, 'commit'));
  }
  else {
    if (to.pooled) throw new EosError('pooled_connection', 'Este comando exige conexão direta ou por sessão, na porta 5432.');
    run(to, () => `set lock_timeout = '3s';\nset statement_timeout = ${literal(values.timeout ? timeout_of(values) : '0')};\ndo $eos$ begin if not pg_try_advisory_lock(${LOCK}) then raise exception 'eos_locked'; end if; end $eos$;\n${unwrap(plan.content)}\n;\n${past.record}`);
  }
  let problems;
  try { problems = explain_findings(run(to, emit => read_only('30s', emit('after', audit_sql()))).after); } catch (error) { return { ...summary(to), file, applied: true, recorded_in: past.kind, audit_failed: error.message }; }
  return { ...summary(to), file, applied: true, recorded_in: past.kind, sha256: sha256(plan.content), remaining: { error: problems.filter(item => item.level === 'error').length, warn: problems.filter(item => item.level === 'warn').length }, invalid_indexes: problems.filter(item => item.code === 'invalid_index').map(item => item.object) };
}

function rls(to, table, values) {
  allow_write(to, values);
  const users = (values.users ?? '').split(',').map(item => item.trim()).filter(Boolean);
  if (!table || !values.owner || !users.length) throw new EosError('invalid_arguments', 'Informe a tabela, --owner COLUNA e --users A,B com pessoas que tenham linhas.');
  const name = identifier(table); const owner = identifier(values.owner); const role = values.role ?? 'authenticated';
  const probe = (who, user) => {
    const me = literal(user ?? ''); const mine = `${owner}::text = ${me}`;
    // Each write runs as the user. Then the administrator counts what really changed, and everything is undone.
    const trial = (variable, before, sql, count, handlers) => `begin ${before}${sql}; perform set_config('role', 'none', true); select ${count} into ${variable} from ${name}; raise exception using errcode = 'SG001'; exception when sqlstate 'SG001' then null; ${handlers} when others then ${variable} := null; problem := concat_ws(' | ', problem, sqlerrm); end;`;
    // Rows with children stop at the foreign key, after access was already allowed. The second try turns that check off to see whose rows they are.
    const without_keys = `perform set_config('role', 'none', true), set_config('session_replication_role', 'replica', true); perform set_config('role', ${literal(who)}, true); `;
    const attempt = (variable, sql, count) => trial(variable, '', sql, count, `when insufficient_privilege then ${variable} := 0; when foreign_key_violation then ${trial(variable, without_keys, sql, count, '')}`);
    // Without rights on the owner column, the write goes through another column and xmin tells which rows changed.
    const editable = values.writes ? run(to, emit => read_only('30s', emit('columns', `select coalesce(json_agg(attname order by attname <> ${literal(values.owner)}, attnotnull, attnum), '[]') from pg_attribute where attrelid = ${literal(name)}::regclass and attnum > 0 and not attisdropped and attgenerated = '' and has_column_privilege(${literal(who)}, attrelid, attnum, 'UPDATE')`))).columns : [];
    const other_column = editable.length && editable[0] !== values.owner ? identifier(editable[0]) : null;
    const write = other_column ? [`update ${name} set ${other_column} = default`, `count(*) filter (where ${owner}::text is distinct from ${me} and xmin::text::bigint > current_setting('eos.xid')::bigint)`]
      : user ? [`update ${name} set ${owner} = ${me}`, `count(*) filter (where ${mine}) - current_setting('eos.own')::bigint`] : [`update ${name} set ${owner} = ${literal(users[0])}; get diagnostics touched = row_count`, 'max(touched)'];
    return run(to, emit => in_transaction(values, `${emit('truth', `select json_build_object('own', count(*) filter (where ${mine}), 'all', count(*)) from ${name}`)}do $eos$ begin perform set_config('eos.own', (select count(*) from ${name} where ${mine})::text, true), set_config('eos.all', (select count(*) from ${name})::text, true), set_config('eos.xid', (pg_current_xact_id()::text::numeric % 4294967296)::text, true); end $eos$;\n${identity(user, who, values.setting)}do $eos$ declare own bigint := 0; foreign_rows bigint := 0; updated bigint; deleted bigint; touched bigint; problem text; begin
      begin select count(*) filter (where ${mine}), count(*) filter (where ${owner}::text is distinct from ${me}) into own, foreign_rows from ${name}; exception when insufficient_privilege then null; when others then own := null; problem := sqlerrm; end;
      ${values.writes ? attempt('updated', ...write) : ''}
      ${values.writes ? attempt('deleted', `delete from ${name}`, `(current_setting('eos.all')::bigint - current_setting('eos.own')::bigint) - count(*) filter (where ${owner}::text is distinct from ${me})`) : ''}
      perform set_config('eos.probe', json_build_object('own', own, 'foreign', foreign_rows, 'updated', updated, 'deleted', deleted, 'problem', problem)::text, true); end $eos$;\n${emit('seen', "current_setting('eos.probe')")}`, 'rollback'));
  };
  const results = [];
  for (const [who, user] of [...users.map(user => [role, user]), ...(values.setting ? [] : [['anon', null]])]) {
    const { truth, seen } = probe(who, user); const failures = [];
    if (user && !truth.own) failures.push('sem_linhas_proprias: escolha uma pessoa que tenha linhas');
    if (user && truth.own === truth.all) failures.push('sem_linhas_de_outros: o teste precisa de linhas de outra pessoa');
    if (user && seen.own < truth.own) failures.push('nao_ve_as_proprias_linhas');
    if (seen.foreign > 0 && !values['public-read']) failures.push('ve_linhas_de_outros');
    if (seen.updated > 0) failures.push('altera_linhas_de_outros');
    if (seen.deleted > 0) failures.push('apaga_linhas_de_outros');
    if (seen.problem) failures.push(`inconclusivo: ${seen.problem}`);
    results.push({ role: who, user, own_rows: truth.own, other_rows: truth.all - truth.own, sees_own: seen.own, sees_others: seen.foreign, ...(values.writes ? { others_updated: seen.updated, others_deleted: seen.deleted } : {}), pass: !failures.length, failures });
  }
  return { ...summary(to), table, pass: results.every(item => item.pass), results, not_covered: ['INSERT em nome de outra pessoa', ...(values.writes ? [] : ['UPDATE e DELETE (use --writes)'])] };
}

function load(to, table, file, values) {
  allow_write(to, values);
  const content = read_file(file); if (!table) throw new EosError('invalid_arguments', 'Informe a tabela.');
  if (/^\\\.\s*$/m.test(content)) throw new EosError('invalid_csv', 'O arquivo tem uma linha com \\. que encerra a leitura do Postgres.');
  const header = content.slice(0, content.search(/\r?\n|$/)).match(/("([^"]|"")*"|[^,]*)(,|$)/g).slice(0, -1).map(item => item.replace(/,$/, '').replace(/^"|"$/g, '').trim());
  const columns = header.map(identifier).join(', ');
  if (new Set(header).size !== header.length) throw new EosError('invalid_csv', 'O cabeçalho repete colunas.');
  const keys = values.key?.split(',').map(item => item.trim()); const mode = values['on-conflict'];
  if (mode && (!['update', 'nothing'].includes(mode) || !keys)) throw new EosError('invalid_arguments', 'Use --on-conflict update ou nothing junto com --key.');
  const changed = keys ? header.filter(item => !keys.includes(item)) : [];
  if (mode === 'update' && !changed.length) throw new EosError('invalid_arguments', 'Não há coluna para atualizar além da chave.');
  const backup = mode === 'update' ? backup_of(to, values, [table.replace(/^public\./, '')]) : null;
  const conflict = mode ? ` on conflict (${keys.map(identifier).join(', ')}) do ${mode === 'nothing' ? 'nothing' : `update set ${changed.map(item => `${identifier(item)} = excluded.${identifier(item)}`).join(', ')}`}` : '';
  const code = approval(to, 'load', [table, sha256(content), keys ?? null, mode ?? null, backup]);
  if (values.confirm && values.confirm !== code) throw new EosError('confirmation_required', 'O código não corresponde a este arquivo, tabela, banco e cópia.', 'eos data load sem --confirm');
  // The rehearsal may have found no row to replace, so the write checks again with other writers held.
  const matches = keys ? `(select count(*) from ${identifier(table)} t where exists (select 1 from eos_load s where ${keys.map(key => `s.${identifier(key)} = t.${identifier(key)}`).join(' and ')}))` : 'null';
  const guard = values.confirm && mode === 'update' && !backup ? `lock table ${identifier(table)} in share row exclusive mode;\ndo $eos$ begin if ${matches} > 0 then raise exception 'backup_required: a carga substituiria linhas que não existiam no ensaio. Ensaie de novo e guarde uma cópia.'; end if; end $eos$;\n` : '';
  const { counts, after } = run(to, emit => in_transaction(values, `create temp table eos_load on commit drop as select ${columns} from ${identifier(table)} with no data;\ncopy eos_load (${columns}) from stdin with (format csv, header true);\n${content.endsWith('\n') ? content : content + (/\r\n/.test(content) ? '\r\n' : '\n')}\\.\n${emit('counts', `select json_build_object('file_rows', (select count(*) from eos_load), 'before', (select count(*) from ${identifier(table)}), 'existing', ${matches})`)}${guard}insert into ${identifier(table)} (${columns}) select ${columns} from eos_load${conflict};\nset constraints all immediate;\n${emit('after', `select count(*) from ${identifier(table)}`)}`, values.confirm ? 'commit' : 'rollback'));
  const needs_backup = mode === 'update' && counts.existing > 0 && !backup;
  return { ...summary(to), table, columns: header, file_rows: counts.file_rows, rows_before: counts.before, inserted: after - counts.before, ...(mode === 'update' ? { overwritten: counts.existing } : {}), applied: Boolean(values.confirm), ...(values.confirm ? {} : needs_backup ? { ready: false, backup_required: true } : { confirmation: code }) };
}

// The full output repeats table rows, so only the error lines leave this process.
const brief_error = stderr => stderr.split('\n').filter(line => /error|fatal/i.test(line) && !/^\s*(CONTEXT|COPY|DETAIL)/.test(line)).join('\n').slice(0, 1000) || 'O comando falhou sem explicar o motivo.';
function export_snapshot(to, values, file) {
  const result = run_tool('pg_dump', ['-Fc', '-f', file, ...(values['schema-only'] ? ['--schema-only'] : []), ...(values.table ? [] : PLATFORM.filter(name => name !== 'information_schema').map(name => `--exclude-schema=${name}`)), ...(values.table ? ['-t', identifier(values.table)] : [])], to);
  if (result.status !== 0) throw new EosError('snapshot_failed', brief_error(result.stderr));
  chmodSync(file, 0o600);
  const listing = run_tool('pg_restore', ['--list', file], to);
  if (listing.status !== 0) throw new EosError('snapshot_failed', `A cópia temporária não pôde ser lida: ${listing.stderr.trim()}`);
  const author = authorship(process.cwd(), {}, process.env, true);
  const digest = sha256(readFileSync(file));
  const meta = { target_id: to.id, database: to.label, created_at: author.generated_at, schema_only: Boolean(values['schema-only']), table: values.table ?? null,
    sha256:digest, provenance:{ ...author, step:'database_snapshot', content_sha256:digest,
      inputs:[{ source:'eos://data/target', sha256:sha256(to.id) }] } };
  writeFileSync(`${file}.json`, `${JSON.stringify(meta, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
  const { target_id, ...shown } = meta;
  return { ...shown, objects: listing.stdout.split('\n').filter(line => /^\d+;/.test(line)).length };
}

function snapshot(to, values) {
  if (to.pooled) throw new EosError('pooled_connection', 'pg_dump exige conexão direta ou por sessão, na porta 5432.');
  const { dir, file, protect } = snapshot_destination();
  // A long export can outlive the ignore rules checked at entry. Isolate it until both final paths are safe.
  const stage = mkdtempSync(path.join(dir, '.export-'));
  const staged = path.join(stage, path.basename(file));
  const guard = path.join(stage, '.gitignore');
  try {
    writeFileSync(guard, '*\n', { flag: 'wx' });
    const info = export_snapshot(to, values, staged);
    const git_ignored = protect();
    renameSync(staged, file);
    renameSync(staged + '.json', file + '.json');
    const note = git_ignored
      ? 'git check-ignore confirmou a exclusão da cópia e do recibo. Teste a restauração.'
      : 'Cópia criada fora de um repositório Git. Confira as exclusões se iniciar um repositório. Teste a restauração.';
    return { file, ...info, git_ignored, note };
  } finally {
    for (const target of [staged, staged + '.json', guard]) rmSync(target, { force: true });
    rmdirSync(stage);
  }
}
function restore(file, values) {
  if (!file || !existsSync(file) || !values.to) throw new EosError('invalid_arguments', 'Informe o arquivo e --to com a variável do banco vazio de destino.');
  const to = target(values.to); allow_write(to, values);
  const count = () => run(to, emit => read_only('10s', emit('n', `select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace where c.relkind in ('r','p') and ${user_schema('n.nspname')}`))).n;
  if (count()) throw new EosError('target_not_empty', `${to.label} já tem tabelas. A restauração só acontece em banco vazio.`, 'Crie um banco novo, restaure nele e copie de volta só o que precisa.');
  const result = run_tool('pg_restore', ['--exit-on-error', '--single-transaction', '--no-owner', '-d', to.env.PGDATABASE, file], to);
  if (result.status !== 0) throw new EosError('restore_failed', brief_error(result.stderr), 'Um banco Supabase só se restaura em outro Supabase, porque as políticas dependem dos papéis e do esquema auth.');
  return { ...summary(to), restored: true, tables: count() };
}

/** Entry point of `eos data`. Loaded only when called, so other commands stay fast. */
export function data(argv) {
  const [command, ...rest] = argv;
  if (!command || ['help', '--help', '-h'].includes(command)) return HELP;
  let parsed;
  try { parsed = parseArgs({ args: rest, options: OPTIONS, allowPositionals: true }); } catch (error) { throw new EosError('invalid_arguments', error.message, 'eos data help'); }
  const { values, positionals: [first, second] } = parsed;
  if (command === 'lint') { const { report, blocking } = review(first, values); return { file: first, ...report, blocking: blocking.map(item => item.code) }; }
  if (command === 'restore') return restore(first, values);
  const commands = {
    check, health,
    inspect: to => values.table ? { ...summary(to), table: values.table, ...run(to, emit => read_only('15s', emit('t', table_detail(`${literal(identifier(values.table))}::regclass::oid`)))).t } : { ...summary(to), tables: run(to, emit => read_only('15s', emit('t', TABLE_LIST))).t },
    audit: to => {
      if (values.only && !['security', 'performance', 'schema'].includes(values.only)) throw new EosError('invalid_arguments', 'Use --only security, performance ou schema.');
      const findings = explain_findings(run(to, emit => read_only('60s', emit('f', audit_sql(values.only)))).f);
      const count = level => findings.filter(item => item.level === level).length;
      return { ...summary(to), ok: !count('error'), error: count('error'), warn: count('warn'), info: count('info'), findings };
    },
    query: to => {
      const limit = Number(values.limit ?? 50); if (!Number.isInteger(limit) || limit < 1 || limit > 1000) throw new EosError('invalid_arguments', 'Use --limit de 1 a 1000.');
      const sql = single_query(first, /^(select|with|values|table)\b/i, 'O comando query aceita uma única leitura (SELECT, WITH, VALUES ou TABLE). Para gravar, use dry-run e apply.');
      no_side_effects(sql);
      const { rows, repeated } = run(to, emit => read_only(timeout_of(values), `${as_user(values)}${emit('repeated', `select json_agg(k) from (select k from (select row_to_json(s) as j from (${sql}\n) s limit 1) r, json_object_keys(r.j) k group by k having count(*) > 1) d`)}${emit('rows', `select coalesce(json_agg(q), '[]') from (select * from (${sql}\n) s limit ${limit + 1}) q`)}`));
      if (repeated) throw new EosError('repeated_columns', `Colunas com o mesmo nome: ${repeated.join(', ')}. Uma esconderia a outra.`, 'Dê um nome a cada uma com AS.');
      return { ...summary(to), rows: rows.slice(0, limit), truncated: rows.length > limit };
    },
    explain: to => explain(to, first, values), 'dry-run': to => dry_run(to, first, values), apply: to => apply(to, first, values),
    rls: to => rls(to, first, values), load: to => load(to, first, second, values), snapshot: to => snapshot(to, values),
  };
  if (!commands[command]) throw new EosError('unknown_command', `Comando desconhecido: ${command}.`, 'eos data help');
  const result = commands[command](target(values.env));
  if (result.ok === false || result.pass === false || result.ready === false) process.exitCode = 1;
  return result;
}
