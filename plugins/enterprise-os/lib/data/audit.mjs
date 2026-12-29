// One read-only query per rule, all from the Postgres catalogs. Each returns object and detail.
export const PLATFORM = ['auth', 'storage', 'extensions', 'graphql', 'graphql_public', 'realtime', '_realtime', 'vault', 'pgsodium', 'pgsodium_masks', 'net', 'cron', 'pgbouncer', 'pgmq', 'supabase_functions', 'supabase_migrations', '_analytics', '_supavisor', 'eos_data', 'db_sage', 'information_schema'];
export const user_schema = column => `(${column} !~ '^pg_' and ${column} <> all (array[${PLATFORM.map(name => `'${name}'`).join(',')}]))`;
const extension_free = (catalog, oid) => `not exists (select 1 from pg_depend x where x.classid = '${catalog}'::regclass and x.objid = ${oid} and x.deptype = 'e')`;
const tables = `pg_class c join pg_namespace n on n.oid = c.relnamespace where ${user_schema('n.nspname')} and ${extension_free('pg_class', 'c.oid')}`;
const name = `format('%I.%I', n.nspname, c.relname)`;
// Roles a browser can use. Without them (plain Postgres) the API rules find nothing.
const api_roles = `(select oid, rolname from pg_roles where rolname in ('anon', 'authenticated'))`;
const reachable = (oid, rights = 'select,insert,update,delete') => `exists (select 1 from ${api_roles} r where has_table_privilege(r.oid, ${oid}, '${rights}') and has_schema_privilege(r.oid, n.oid, 'usage'))`;
const policy_text = `coalesce(pg_get_expr(p.polqual, p.polrelid), '') || ' ' || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '')`;
const policies = `pg_policy p join pg_class c on c.oid = p.polrelid join pg_namespace n on n.oid = c.relnamespace where ${user_schema('n.nspname')}`;
const policy_name = `format('%I.%I / %s', n.nspname, c.relname, p.polname)`;
const for_visitors = `(p.polroles = '{0}' or exists (select 1 from ${api_roles} r where r.oid = any (p.polroles)))`;

export const RULES = [
  ['error', 'security', 'rls_disabled', 'A API alcança a tabela e não há proteção por linha.', 'Ative ROW LEVEL SECURITY e crie as políticas na mesma migração.',
    `select ${name} as object, null as detail, c.oid from ${tables} and c.relkind in ('r','p') and not c.relrowsecurity and ${reachable('c.oid')}`],
  ['info', 'security', 'rls_without_policy', 'A proteção está ligada e nenhuma política libera acesso. Só o servidor lê.', 'Se for intencional, registre em COMMENT ON TABLE. Senão, crie a política.',
    `select ${name}, null from ${tables} and c.relkind in ('r','p') and c.relrowsecurity and not exists (select 1 from pg_policy p where p.polrelid = c.oid)`],
  ['error', 'security', 'policy_without_rls', 'Há políticas criadas, mas a proteção está desligada, então elas não valem.', 'Rode ALTER TABLE ... ENABLE ROW LEVEL SECURITY.',
    `select ${name}, null, c.oid from ${tables} and not c.relrowsecurity and exists (select 1 from pg_policy p where p.polrelid = c.oid)`],
  ['error', 'security', 'policy_open_write', 'A política deixa qualquer pessoa escrever.', 'Escreva a condição de quem pode alterar.',
    `select ${policy_name}, null, p.oid from ${policies} and p.polpermissive and p.polcmd <> 'r' and ${for_visitors} and (pg_get_expr(p.polqual, p.polrelid) = 'true' or pg_get_expr(p.polwithcheck, p.polrelid) = 'true')`],
  ['error', 'security', 'policy_user_metadata', 'A política confia em dados que o próprio usuário edita.', 'Use app_metadata ou uma tabela de permissões.',
    `select ${policy_name}, null, p.oid from ${policies} and (${policy_text}) ~ 'user_meta_?data'`],
  ['error', 'security', 'view_bypasses_rls', 'A API alcança a view, que ignora a proteção por linha das tabelas.', 'Rode ALTER VIEW ... SET (security_invoker = true).',
    `select ${name}, null, c.oid from ${tables} and c.relkind = 'v' and ${reachable('c.oid', 'select')} and not coalesce((select bool_or(o ~* '^security_invoker=(true|on|1|yes)$') from unnest(c.reloptions) o), false)`],
  ['warn', 'security', 'matview_exposed', 'A API alcança a view materializada, que não aceita proteção por linha.', 'Revogue o acesso ou mova para um esquema privado.',
    `select ${name}, null from ${tables} and c.relkind = 'm' and ${reachable('c.oid', 'select')}`],
  ['warn', 'security', 'definer_search_path', 'Função com privilégio do dono e busca de esquemas aberta.', "Defina SET search_path = '' e escreva os nomes completos.",
    `select p.oid::regprocedure::text, null from pg_proc p join pg_namespace n on n.oid = p.pronamespace where ${user_schema('n.nspname')} and ${extension_free('pg_proc', 'p.oid')} and p.prosecdef and not coalesce((select bool_or(o like 'search_path=%') from unnest(p.proconfig) o), false)`],
  ['warn', 'security', 'definer_public_execute', 'Visitantes sem login podem executar uma função que ignora a proteção por linha.', 'Revogue EXECUTE de PUBLIC e anon e conceda só a quem precisa.',
    `select p.oid::regprocedure::text, null from pg_proc p join pg_namespace n on n.oid = p.pronamespace where ${user_schema('n.nspname')} and ${extension_free('pg_proc', 'p.oid')} and p.prosecdef and p.prorettype <> 'trigger'::regtype and exists (select 1 from pg_roles r where r.rolname = 'anon' and has_function_privilege(r.oid, p.oid, 'execute') and has_schema_privilege(r.oid, n.oid, 'usage'))`],
  ['info', 'security', 'policy_without_grant', 'A política existe, mas o papel não tem GRANT na tabela, então a API recusa o acesso.', 'No Supabase, tabelas novas exigem GRANT explícito. Conceda só as operações necessárias.',
    `select distinct ${policy_name}, r.rolname::text from ${api_roles} r, ${policies} and r.oid = any (p.polroles) and not has_table_privilege(r.oid, c.oid, case p.polcmd when 'r' then 'select' when 'a' then 'insert' when 'w' then 'update' when 'd' then 'delete' else 'select,insert,update,delete' end)`],
  ['warn', 'performance', 'policy_per_row_call', 'A função de autenticação roda de novo a cada linha.', 'Escreva (select auth.uid()) na política.',
    `select ${policy_name}, null from ${policies} and regexp_replace(${policy_text}, 'select\\s+(auth\\.\\w+|current_setting)\\(', '', 'gi') ~* '(auth\\.(uid|jwt|role|email)|current_setting)\\('`],
  ['warn', 'performance', 'multiple_policies', 'Mais de uma política permissiva para o mesmo papel e operação. Todas rodam a cada consulta.', 'Una as condições em uma política com OR.',
    `select ${name}, format('%s políticas de %s', count(*), k.cmd) from pg_policy p join pg_class c on c.oid = p.polrelid join pg_namespace n on n.oid = c.relnamespace cross join unnest(p.polroles) role cross join (values ('r','select'),('a','insert'),('w','update'),('d','delete')) k(code, cmd) where ${user_schema('n.nspname')} and p.polpermissive and p.polcmd in (k.code::"char", '*') group by n.nspname, c.relname, role, k.cmd having count(*) > 1`],
  ['warn', 'performance', 'foreign_key_without_index', 'Chave estrangeira sem índice. Junções e exclusões no pai leem a tabela inteira.', 'Crie um índice que comece por essas colunas.',
    `select ${name}, format('%s (%s)', k.conname, (select string_agg(a.attname, ', ' order by u.ord) from unnest(k.conkey) with ordinality u(num, ord) join pg_attribute a on a.attrelid = k.conrelid and a.attnum = u.num)) from pg_constraint k join (select c.*, n.nspname from ${tables}) c on c.oid = k.conrelid join pg_namespace n on n.oid = c.relnamespace where k.contype = 'f' and k.conparentid = 0 and not exists (select 1 from pg_index i where i.indrelid = k.conrelid and i.indisvalid and i.indpred is null and (select array_agg(v order by v) from unnest((i.indkey::int2[])[0:cardinality(k.conkey) - 1]) v) = (select array_agg(v order by v) from unnest(k.conkey) v))`],
  ['error', 'performance', 'invalid_index', 'Índice que falhou ao ser criado. Atrasa a escrita e não ajuda a leitura.', 'Remova com DROP INDEX CONCURRENTLY e crie de novo.',
    `select ${name}, null, c.oid from pg_index i join pg_class c on c.oid = i.indexrelid join pg_namespace n on n.oid = c.relnamespace where ${user_schema('n.nspname')} and not i.indisvalid and c.relkind = 'i'`],
  ['warn', 'performance', 'duplicate_index', 'Índices iguais na mesma tabela.', 'Mantenha um. Preserve o que sustenta uma restrição.',
    `select format('%I.%I', n.nspname, c.relname), string_agg(i.indexrelid::regclass::text, ', ' order by i.indexrelid::regclass::text) from pg_index i join pg_class c on c.oid = i.indrelid join pg_namespace n on n.oid = c.relnamespace join pg_class x on x.oid = i.indexrelid where ${user_schema('n.nspname')} group by n.nspname, c.relname, i.indrelid, x.relam, i.indkey::text, i.indclass::text, i.indoption::text, i.indcollation::text, i.indnkeyatts, to_jsonb(i) ->> 'indnullsnotdistinct', coalesce(pg_get_expr(i.indpred, i.indrelid), ''), coalesce(pg_get_expr(i.indexprs, i.indrelid), '') having count(*) > 1`],
  ['info', 'performance', 'unused_index', 'Nenhuma leitura registrada desde o último zeramento das estatísticas.', 'Confira também as réplicas e um ciclo completo do negócio antes de remover.',
    `select format('%I.%I', s.schemaname, s.indexrelname), pg_size_pretty(pg_relation_size(s.indexrelid)) from pg_stat_user_indexes s join pg_index i on i.indexrelid = s.indexrelid where ${user_schema('s.schemaname')} and s.idx_scan = 0 and not i.indisunique and pg_relation_size(s.indexrelid) > 1048576`],
  ['warn', 'performance', 'dead_rows', 'Muitas linhas mortas. O autovacuum não está acompanhando.', 'Procure transações longas em health e ajuste o autovacuum desta tabela.',
    `select format('%I.%I', schemaname, relname), format('%s mortas de %s', n_dead_tup, n_live_tup + n_dead_tup) from pg_stat_user_tables where ${user_schema('schemaname')} and n_dead_tup > 10000 and n_dead_tup > 0.2 * (n_live_tup + n_dead_tup)`],
  ['warn', 'schema', 'no_primary_key', 'Tabela sem chave primária.', 'Defina uma chave. Replicação e correções pontuais dependem dela.',
    `select ${name}, null from ${tables} and c.relkind in ('r','p') and not c.relispartition and not exists (select 1 from pg_index i where i.indrelid = c.oid and i.indisprimary)`],
  ['warn', 'schema', 'timestamp_without_zone', 'Data e hora sem fuso.', 'Use timestamptz.',
    `select ${name}, string_agg(a.attname, ', ' order by a.attnum) from pg_attribute a, ${tables} and a.attrelid = c.oid and c.relkind in ('r','p') and not c.relispartition and a.attnum > 0 and not a.attisdropped and a.atttypid = 'timestamp'::regtype group by n.nspname, c.relname`],
  ['error', 'schema', 'imprecise_money', 'Dinheiro em tipo aproximado perde centavos.', 'Use numeric ou centavos em bigint.',
    `select ${name}, a.attname::text, c.oid from pg_attribute a, ${tables} and a.attrelid = c.oid and c.relkind in ('r','p') and not c.relispartition and a.attnum > 0 and not a.attisdropped and a.atttypid in ('float4'::regtype, 'float8'::regtype, 'money'::regtype) and a.attname ~* '(price|amount|total|valor|preco|cost|balance|saldo)'`],
  ['warn', 'schema', 'constraint_not_validated', 'Restrição criada e nunca conferida nos dados antigos.', 'Rode ALTER TABLE ... VALIDATE CONSTRAINT.',
    `select ${name}, k.conname::text from pg_constraint k, ${tables} and c.oid = k.conrelid and not k.convalidated and k.contype in ('f','c')`],
  ['error', 'schema', 'sequence_near_limit', 'A sequência passou de 70% do limite. Quando acabar, os cadastros falham.', 'Planeje a mudança da coluna para bigint.',
    `select format('%I.%I', schemaname, sequencename), format('%s%%', round(100.0 * last_value / max_value)) from pg_sequences where ${user_schema('schemaname')} and not cycle and increment_by > 0 and last_value > 0.7 * max_value`],
  ['error', 'schema', 'transaction_id_age', 'O banco se aproxima do limite de transações sem limpeza.', 'Encerre transações antigas e rode VACUUM nas tabelas mais velhas.',
    `select datname::text, format('%s milhões', age(datfrozenxid) / 1000000) from pg_database where datname = current_database() and age(datfrozenxid) > 1000000000`],
];

function catalog_rows(rules) {
  return rules.map(([, , code, , , sql]) => `select '${code}' as code, q.object, q.detail, to_jsonb(q)->>'oid' as subject from (${sql}) q(object, detail)`).join('\nunion all\n');
}

export const audit_sql = area => `select coalesce(json_agg(json_build_object('code', code, 'object', object, 'subject', subject, 'detail', detail) order by code, object, detail), '[]') from (${catalog_rows(RULES.filter(rule => !area || rule[1] === area))}) findings`;

export function catalog_guard(blocks) {
  const rows = catalog_rows(RULES.filter(([level, , code]) => blocks({ level, code })));
  if (!rows) return { before: '', check: '' };
  const errors = `select code, coalesce(subject, object), detail from (${rows}) findings`;
  return {
    before: `create temporary table eos_catalog_before on commit drop as ${errors};\n`,
    check: `do $eos$ declare pending text; begin
      select string_agg(distinct code, ', ' order by code) into pending from (
        (${errors}) except select * from pg_temp.eos_catalog_before
      ) new_problems;
      if pending is not null then raise exception 'eos_catalog_blocked: %', pending; end if;
    end $eos$;\n`,
  };
}

export function explain_findings(rows) {
  const rank = { error: 0, warn: 1, info: 2 };
  return rows.map(row => {
    const [level, area, , message, fix] = RULES.find(rule => rule[2] === row.code);
    return { level, area, code: row.code, object: row.object, ...(row.detail ? { detail: row.detail } : {}), message, fix };
  }).sort((a, b) => rank[a.level] - rank[b.level]);
}
