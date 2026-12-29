import { spawnSync } from 'node:child_process';
import { closeSync, openSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { EosError } from '../git.mjs';

export { EosError };
export const sha256 = value => createHash('sha256').update(value).digest('hex');
export const literal = value => (value.includes('\\') ? ' E' : '') + `'${value.replaceAll('\\', '\\\\').replaceAll("'", "''")}'`;
export const identifier = name => name.split('.').map(part => {
  if (!/^[\w$\u0080-\uffff-]+$/.test(part)) throw new EosError('invalid_name', `Nome inválido: ${name}. Use tabela ou esquema.tabela.`);
  return `"${part}"`;
}).join('.');

const PARAMS = { sslmode: 'PGSSLMODE', sslrootcert: 'PGSSLROOTCERT', sslcert: 'PGSSLCERT', sslkey: 'PGSSLKEY', options: 'PGOPTIONS', connect_timeout: 'PGCONNECT_TIMEOUT', application_name: 'PGAPPNAME', channel_binding: 'PGCHANNELBINDING', host: 'PGHOST', port: 'PGPORT' };
const ORM_PARAMS = new Set(['pgbouncer', 'schema', 'connection_limit', 'pool_timeout', 'socket_timeout', 'statement_cache_size', 'prepared_statements', 'uselibpqcompat', 'supa']);
const LOCAL = /^(localhost|127\.\d+\.\d+\.\d+|\[?::1\]?|\/.*|host\.docker\.internal)$/;

/** The address never reaches the process arguments, where other users of the computer could read it. */
export function target(name, env = process.env) {
  const names = name ? [name] : ['SUPABASE_DB_URL', 'DATABASE_URL'];
  const found = names.filter(key => env[key]);
  if (!found.length) throw new EosError('no_connection', `Defina ${names.join(' ou ')} no ambiente.`, 'node --env-file=.env <eos.mjs> data check');
  if (found.length > 1 && env[found[0]] !== env[found[1]]) throw new EosError('ambiguous_target', 'SUPABASE_DB_URL e DATABASE_URL apontam para bancos diferentes.', 'Escolha com --env NOME.');
  let url;
  try { url = new URL(env[found[0]]); } catch { throw new EosError('invalid_url', `${found[0]} não é um endereço postgres:// válido. Caracteres especiais na senha precisam de codificação.`); }
  if (!/^postgres(ql)?:$/.test(url.protocol)) throw new EosError('invalid_url', `${found[0]} não é um endereço postgres://.`);
  const clean = Object.fromEntries(Object.entries(env).filter(([key]) => !key.startsWith('PG') && !names.includes(key) && key !== 'COMPANY_BRAIN_TOKEN'));
  const decode = value => { try { return decodeURIComponent(value); } catch { throw new EosError('invalid_url', `Há um % sem codificação em ${found[0]}.`); } };
  const pg = { PGHOST: url.hostname.replace(/^\[|\]$/g, ''), PGPORT: url.port || '5432', PGUSER: decode(url.username), PGPASSWORD: decode(url.password), PGDATABASE: decode(url.pathname.slice(1)) || 'postgres', PGCONNECT_TIMEOUT: '10', PGAPPNAME: 'enterprise-os' };
  for (const [key, value] of url.searchParams) {
    if (PARAMS[key]) pg[PARAMS[key]] = value;
    else if (!ORM_PARAMS.has(key)) throw new EosError('unknown_parameter', `Parâmetro ${key} desconhecido em ${found[0]}.`);
  }
  pg.PGHOST ||= 'localhost';
  const local = LOCAL.test(pg.PGHOST);
  if (!local) pg.PGSSLMODE ??= 'require';
  const label = `${pg.PGUSER}@${pg.PGHOST}:${pg.PGPORT}/${pg.PGDATABASE}`;
  return { env: { ...clean, ...pg, PGCLIENTENCODING: 'UTF8', LC_ALL: 'C' }, variable: found[0], label, local, pooled: pg.PGPORT === '6543', id: sha256(label) };
}

export function run_tool(command, args, to, options = {}) {
  const result = spawnSync(command, args, { env: to.env, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, ...options });
  if (result.error?.code === 'ENOENT') throw new EosError('missing_tool', `${command} não está instalado.`, 'Instale o cliente do PostgreSQL (no macOS, brew install libpq).');
  if (result.error) throw new EosError('tool_failed', `${command}: ${result.error.message}`);
  return result;
}

// JavaScript rounds long numbers, so they travel as text.
const exact_numbers = json => json.replace(/"(?:[^"\\]|\\.)*"|-?\d[\d.]*(?:[eE][+-]?\d+)?/g, token => token[0] !== '"' && Math.abs(Number(token)) > Number.MAX_SAFE_INTEGER ? `"${token}"` : token);

/** Runs a script and returns the rows written with emit(). */
export function run(to, build) {
  const mark = `eos_${randomBytes(9).toString('hex')}`;
  const emit = (key, expression) => `select ${literal(`${mark}:${key}:`)} || replace(coalesce((${expression})::text, 'null'), E'\\n', ' ');\n`;
  const script = build(emit);
  const args = ['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-f', '-'];
  let result;
  if (process.platform === 'darwin') {
    // macOS can leave a synchronous child's pipe waiting for EOF. Unlink before writing any SQL.
    const name = path.join(tmpdir(), 'eos-stdin-' + randomBytes(16).toString('hex'));
    const writer = openSync(name, 'wx', 0o600);
    let reader;
    try {
      try { reader = openSync(name, 'r'); } finally { unlinkSync(name); }
      writeFileSync(writer, script);
      result = run_tool('psql', args, to, { stdio:[reader, 'pipe', 'pipe'] });
    } finally {
      closeSync(writer);
      if (reader !== undefined) closeSync(reader);
    }
  } else {
    result = run_tool('psql', args, to, { input:script });
  }
  if (result.status !== 0) {
    const message = (result.stderr || '').trim().split('\n').filter(line => /(ERROR|FATAL|ERRO|DETAIL|HINT|could not|failed)/i.test(line)).map(line => line.replace(/^psql:[^:]*:(\d+: )?/, '')).join('\n') || (result.stderr || '').trim();
    const blocked = message.match(/eos_catalog_blocked: ([a-z0-9_, ]+)/);
    if (blocked) throw new EosError('blocked', `O catálogo revelou novos riscos sem aceite. A transação foi desfeita. Códigos encontrados ${blocked[1]}.`, 'eos data dry-run');
    const known = message.match(/eos_locked/) ? ['locked', 'Outra execução do eos data está em andamento neste banco.'] : [/connection|could not translate|timeout expired|password/i.test(message) && result.status === 2 ? 'connection_failed' : 'sql_failed', message.slice(0, 2000)];
    throw new EosError(...known);
  }
  const rows = {};
  for (const line of result.stdout.split('\n')) {
    if (!line.startsWith(`${mark}:`)) continue;
    const rest = line.slice(mark.length + 1); const cut = rest.indexOf(':');
    rows[rest.slice(0, cut)] = JSON.parse(exact_numbers(rest.slice(cut + 1)));
  }
  return rows;
}
export const read_only = (timeout, body) => `begin read only;\nset local statement_timeout = ${literal(timeout)};\nset local lock_timeout = '3s';\n${body}rollback;\n`;
