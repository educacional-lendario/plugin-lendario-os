// Reads SQL files without running them: splits statements and points out risky changes.

/** Splits SQL into statements. `code` has comments, string and function bodies blanked out. */
export function split(sql) {
  const out = []; const notes = [];
  let code = ''; let start = 0; let i = 0; let atomic = false; let depth = 0; let counted = 0; let lines = 1;
  const blank = text => text.replace(/[^\n]/g, ' ');
  const push = end => {
    if (code.trim()) {
      const first = start + code.length - code.trimStart().length;
      for (; counted < first; counted++) if (sql[counted] === '\n') lines++;
      out.push({ text: sql.slice(start, end).trim(), code: code.trim(), line: lines, start, end });
    }
    code = ''; start = end + 1; depth = 0;
  };
  while (i < sql.length) {
    const rest = sql.slice(i, i + 80); const char = sql[i];
    if (rest.startsWith('--')) {
      const end = sql.indexOf('\n', i); const stop = end < 0 ? sql.length : end;
      code += blank(sql.slice(i, stop)); i = stop; continue;
    }
    if (rest.startsWith('/*')) {
      let open = 1; let j = i + 2;
      while (j < sql.length && open) {
        if (sql.startsWith('/*', j)) { open++; j += 2; } else if (sql.startsWith('*/', j)) { open--; j += 2; } else j++;
      }
      if (open) notes.push({ code: 'unterminated', line: line_at(sql, i) });
      code += blank(sql.slice(i, j)); i = j; continue;
    }
    if (char === "'") {
      const escaped = /(^|[^\w$])e$/i.test(code.slice(-2)); let j = i + 1; let closed = false;
      while (j < sql.length) {
        if (escaped && sql[j] === '\\') { j += 2; continue; }
        if (sql[j] === "'") { if (sql[j + 1] === "'") { j += 2; continue; } closed = true; break; }
        j++;
      }
      if (!closed) notes.push({ code: 'unterminated', line: line_at(sql, i) });
      code += `'${blank(sql.slice(i + 1, j))}'`; i = j + 1; continue;
    }
    if (char === '"') {
      let j = i + 1;
      while (j < sql.length && (sql[j] !== '"' || sql[j + 1] === '"')) j += sql[j] === '"' ? 2 : 1;
      if (j >= sql.length) notes.push({ code: 'unterminated', line: line_at(sql, i) });
      code += sql.slice(i, j + 1); i = j + 1; continue;
    }
    const tag = char === '$' && !/[\w$]/.test(code.at(-1) ?? '') ? rest.match(/^\$(?:[A-Za-z_\u0080-\uffff][\w\u0080-\uffff]*)?\$/)?.[0] : null;
    if (tag) {
      const close = sql.indexOf(tag, i + tag.length); const stop = close < 0 ? sql.length : close + tag.length;
      if (close < 0) notes.push({ code: 'unterminated', line: line_at(sql, i) });
      code += `'${blank(sql.slice(i + 1, stop - 1))}'`; i = stop; continue;
    }
    if (char === '\\') notes.push({ code: 'psql_command', line: line_at(sql, i) });
    if (char === '(') depth++; else if (char === ')') depth--;
    if (char === ';' && depth > 0) { code += char; i++; continue; } // psql does the same
    if (char === ';') {
      if (!atomic && /^\s*create\b[^;]*\b(function|procedure)\b[\s\S]*\bbegin\s+atomic\b/i.test(code)) atomic = true;
      if (atomic && (code.match(/\b(case|atomic)\b/gi)?.length ?? 0) > (code.match(/\bend\b/gi)?.length ?? 0)) { code += ';'; i++; continue; }
      atomic = false; push(i); i++; continue;
    }
    code += char; i++;
  }
  if (depth > 0 && code.trim()) notes.push({ code: 'unterminated', line: line_at(sql, start) });
  push(sql.length);
  return { statements: out, notes };
}
const line_at = (sql, index) => sql.slice(0, index).split('\n').length;

const TX_CONTROL = /^(begin|start\s+transaction|commit|end|rollback(?!\s+to)|abort|prepare\s+transaction)\b/i;
const NO_TRANSACTION = /^(create\s+(unique\s+)?index\s+concurrently|drop\s+index\s+concurrently|reindex\b.*\bconcurrently|vacuum|create\s+database|drop\s+database|alter\s+system|create\s+tablespace|drop\s+tablespace|create\s+subscription|alter\s+table\b.*\bdetach\s+partition\b.*\bconcurrently)\b/is;

/** Removes one BEGIN/COMMIT pair around the whole file, because the tool opens its own transaction. */
export function unwrap(sql) {
  const { statements } = split(sql);
  if (statements.length > 2 && /^(begin|start\s+transaction)(\s+(transaction|work|isolation\s+level\s+[a-z ]+|read\s+write|,))*$/i.test(statements[0].code) && /^(commit|end)(\s+(transaction|work))?$/i.test(statements.at(-1).code)) {
    return `${sql.slice(0, statements[0].start)}${sql.slice(statements[0].end + 1, statements.at(-1).start)}`;
  }
  return sql;
}

const NAME = String.raw`((?:"[^"]+"|[\w$]+)(?:\s*\.\s*(?:"[^"]+"|[\w$]+))?)`;
const plain = name => name.replace(/\s/g, '').split('.').map(part => part.startsWith('"') ? part.slice(1, -1) : part.toLowerCase()).join('.');
const short = name => plain(name).replace(/^public\./, '');
const VOLATILE = /\b(gen_random_uuid|uuid_generate_v\w+|random|clock_timestamp|timeofday|nextval)\s*\(/i;
// The part of a write that belongs to it: nested parentheses go away, so a WHERE in a subquery does not count.
function own_text(code, from) {
  let depth = 0; let out = '';
  for (let i = from; i < code.length; i++) {
    if (code[i] === '(') depth++;
    else if (code[i] === ')') { if (!depth) break; depth--; } else if (!depth) out += code[i];
  }
  return out;
}
const WRITE = new RegExp(`\\b(?:(delete)\\s+from\\s+(?:only\\s+)?${NAME}|(update)\\s+(?:only\\s+)?${NAME}\\s*(?:\\*\\s*)?(?:(?:as\\s+)?(?!set\\b)\\w+\\s+)?set\\b|(merge)\\s+into\\s+(?:only\\s+)?${NAME})`, 'gi');
const HIDDEN_LOSS = /\b(drop\s+(table|schema|column|owned)|truncate|delete\s+from|merge\s+into|update\s+[\w."%]+\s+(\w+\s+)?set|execute)\b/i;
/** Risks that no one can accept: they break the rehearsal itself. */
export const NEVER = new Set(['psql_command', 'unterminated', 'transaction_control', 'needs_own_file', 'copy_command', 'server_command', 'session_override', 'timeout_override']);
const AUTH_CALL = /(?<!select\s{1,4})\b(auth\s*\.\s*(uid|jwt|role|email)|current_setting)\s*\(/i;

/** Static findings. `error` blocks applying until it is fixed or accepted by code. */
export function lint(sql) {
  const { statements, notes } = split(unwrap(sql));
  const findings = [];
  const add = (level, code, line, message, fix) => findings.push({ level, code, line, message, fix });
  for (const note of notes) {
    if (note.code === 'psql_command') add('error', 'psql_command', note.line, 'O arquivo contém comando do psql ou uma barra invertida fora de texto.', 'Deixe só SQL no arquivo.');
    else add('error', 'unterminated', note.line, 'Texto, comentário ou bloco sem fechamento.', 'Feche o trecho antes de continuar.');
  }
  const targets = new Set(); // tables that lose data; null when the text does not tell
  const created = new Set(); const secured = new Set(); const enums = new Set();
  const isolated = statements.filter(item => NO_TRANSACTION.test(item.code));
  if (isolated.length && statements.length > 1) add('error', 'needs_own_file', isolated[0].line, 'Este comando não roda dentro de transação e está junto de outros.', 'Coloque cada comando desse tipo em um arquivo só dele.');

  for (const { code, text, line } of statements) {
    const is = pattern => pattern.test(code);
    let match;
    if (is(TX_CONTROL)) add('error', 'transaction_control', line, 'O arquivo abre ou fecha a própria transação no meio do caminho.', 'Retire o comando. A ferramenta controla a transação.');
    if (is(/^copy\b/i)) add('error', 'copy_command', line, 'COPY lê ou grava arquivos e programas no servidor, e o ensaio não desfaz isso.', 'Use o comando load para arquivos CSV.');
    if (is(/^((create|drop|alter)\s+(database|tablespace)|alter\s+system|drop\s+subscription)\b/i)) add('error', 'server_command', line, 'Este comando atinge o servidor inteiro e não tem ensaio.', 'Peça à pessoa responsável para executar fora desta ferramenta.');
    if (is(/^set\s+(session\s+|local\s+)?standard_conforming_strings\s*(=|to)\s*'?\s*(off|false|0)/i)) add('error', 'session_override', line, 'Muda a forma de ler textos no meio do arquivo.', 'Retire o comando.');
    if (is(/^(re)?set\s+(session\s+|local\s+)?(lock_timeout|statement_timeout|all)\b/i) || /set_config\s*\(\s*'(lock|statement)_timeout/i.test(text)) add('error', 'timeout_override', line, 'O arquivo desliga o limite de espera por travas. Uma migração parada na fila também para quem vem atrás.', 'Retire o comando e use --timeout se precisar de mais tempo.');
    if (/\bsetval\s*\(/i.test(text)) add('error', 'sequence_set', line, 'O ensaio não desfaz setval. A sequência muda de verdade, e um valor menor causa chaves repetidas.', 'Confira o valor e aceite só depois disso.');
    if ((match = code.match(new RegExp(`^create\\s+(?:(?:global|local)\\s+)?temp(?:orary)?\\s+table\\s+(?:if\\s+not\\s+exists\\s+)?${NAME}`, 'i')))) { created.add(short(match[1])); secured.add(short(match[1])); }
    if ((match = code.match(new RegExp(`^create\\s+(?:unlogged\\s+)?table\\s+(?:if\\s+not\\s+exists\\s+)?${NAME}`, 'i')))) {
      created.add(short(match[1]));
      if (!/\bprimary\s+key\b/i.test(code) && !/\bpartition\s+of\b/i.test(code)) add('warn', 'no_primary_key', line, `A tabela ${plain(match[1])} nasce sem chave primária.`, 'Defina uma chave primária.');
      if (/\btimestamp\b(?!\s*(\(\d\)\s*)?with\s+time\s+zone)/i.test(code)) add('warn', 'timestamp_without_zone', line, 'Coluna de data e hora sem fuso.', 'Use timestamptz.');
      if (/\b(price|amount|total|valor|preco|cost|balance|saldo)\w*"?\s+(real|float\d?|double\s+precision|money)\b/i.test(code)) add('error', 'imprecise_money', line, 'Dinheiro em tipo aproximado perde centavos.', 'Use numeric ou centavos em bigint.');
      if (/\b(big|small)?serial\b/i.test(code)) add('info', 'serial_column', line, 'Coluna serial depende de sequência com permissões próprias.', 'Prefira bigint generated always as identity.');
    }
    if ((match = code.match(new RegExp(`^alter\\s+table\\s+(?:if\\s+exists\\s+)?(?:only\\s+)?${NAME}`, 'i')))) {
      const table = short(match[1]); const existing = !created.has(table); const body = code.slice(match[0].length);
      const has = pattern => pattern.test(body);
      if (has(/\b(enable|force)\s+row\s+level\s+security\b/i)) secured.add(table);
      if (has(/\bdisable\s+row\s+level\s+security\b/i)) add('error', 'rls_disabled', line, `Desliga a proteção por linha em ${table}.`, 'Corrija a política em vez de desligar a proteção.');
      if (has(/\bdrop\s+(column\b|(?!constraint\b|default\b|not\b|identity\b|expression\b|column\b)"?\w)/i)) { if (existing) targets.add(table); add('error', 'drops_data', line, `Apaga uma coluna de ${table}. O dado não volta com rollback do código.`, 'Primeiro publique o código que não usa a coluna. Depois apague, com cópia dos dados.'); }
      if (existing) {
        const constraint = has(/\badd\s+(constraint\b[^,]*?\b)?(foreign\s+key|check)\b/i) || has(/\badd\s+(column\s+)?(if\s+not\s+exists\s+)?"?\w+"?\s+[^,]*\breferences\b/i);
        if (constraint && !has(/\bnot\s+valid\b/i)) add('warn', 'constraint_scan', line, `Nova restrição em ${table} confere a tabela inteira com trava.`, 'Crie com NOT VALID e rode VALIDATE CONSTRAINT em outra migração.');
        if (has(/\badd\s+(constraint\s+\S+\s+)?(unique|primary\s+key)\b/i) && !has(/\busing\s+index\b/i)) add('error', 'constraint_builds_index', line, `Monta um índice em ${table} e bloqueia leituras e escritas enquanto isso.`, 'Crie o índice único com CONCURRENTLY e depois use ADD CONSTRAINT ... USING INDEX.');
        if (has(/\bset\s+not\s+null\b/i)) add('warn', 'set_not_null', line, `Confere todas as linhas de ${table} com trava total.`, 'Antes, valide um CHECK (coluna IS NOT NULL) criado com NOT VALID. O Postgres aproveita essa prova.');
        if (has(/\balter\s+(column\s+)?"?\w+"?\s+(set\s+data\s+)?type\b/i)) add('error', 'type_change', line, `Mudar o tipo pode reescrever ${table} com trava total.`, 'Crie uma coluna nova, copie em lotes e troque o uso. Aceite só se a tabela for pequena ou a mudança for de varchar para text.');
        if (has(/\badd\s+(column\s+)?(if\s+not\s+exists\s+)?(?!constraint\b|foreign\b|check\b|unique\b|primary\b)"?\w+"?\s/i)) {
          if (VOLATILE.test(body) || has(/\bgenerated\s+always\s+as\s*\([\s\S]*\)\s*stored\b/i) || has(/\bserial\b/i) || has(/\bas\s+identity\b/i)) add('error', 'table_rewrite', line, `A coluna nova obriga o Postgres a reescrever ${table}.`, 'Adicione a coluna sem valor padrão, preencha em lotes e só então defina o padrão.');
          if (has(/\bnot\s+null\b/i) && !has(/\bdefault\b|\bgenerated\b/i)) add('error', 'not_null_without_default', line, `Falha se ${table} já tiver linhas.`, 'Adicione como opcional, preencha e depois torne obrigatória.');
        }
      }
      if (has(/\brename\s+(to|column\b|(?!constraint\b)"?\w+"?\s+to)\b/i)) add('error', 'rename_breaks_clients', line, `O código em produção ainda usa o nome antigo de ${table}.`, 'Crie o nome novo, mantenha os dois durante a troca e remova o antigo depois.');
    }
    if ((match = code.match(new RegExp(`^create\\s+(?:unique\\s+)?index\\s+(?!concurrently)[\\s\\S]*?\\bon\\s+(?:only\\s+)?${NAME}`, 'i'))) && !created.has(short(match[1]))) add('warn', 'index_blocks_writes', line, `Bloqueia escritas em ${plain(match[1])} enquanto monta o índice.`, 'Use CREATE INDEX CONCURRENTLY em um arquivo separado.');
    if (is(/^drop\s+index\s+(?!concurrently)/i)) add('warn', 'index_drop_blocks', line, 'Remover o índice trava a tabela por um instante.', 'Use DROP INDEX CONCURRENTLY em um arquivo separado.');
    if ((match = code.match(/^drop\s+(table|schema|owned)\s+(?:if\s+exists\s+)?([\s\S]*?)(\s+cascade|\s+restrict)?$/i))) {
      for (const item of match[1].toLowerCase() === 'table' ? match[2].split(',') : [null]) targets.add(item && short(item.trim()));
      add('error', 'drops_data', line, `Apaga um objeto do banco: ${text.split('\n')[0].slice(0, 90)}`, 'Confirme que nada usa o objeto e tenha uma cópia dos dados.');
    } else if (is(/^drop\s+(?!index\b|database\b|tablespace\b|subscription\b)/i)) add('warn', 'drops_object', line, `Remove um objeto: ${text.split('\n')[0].slice(0, 90)}`, 'Confira quem ainda usa.');
    if (is(/\bcascade\s*$/i) && is(/^(drop|truncate)\b/i)) { targets.add(null); add('error', 'cascade', line, 'CASCADE também apaga objetos que não aparecem no arquivo.', 'Liste os dependentes e remova cada um de propósito.'); }
    if ((match = code.match(/^truncate\s+(?:table\s+)?(?:only\s+)?([\s\S]*?)(\s+(restart|continue)\s+identity)?(\s+(cascade|restrict))?$/i))) { for (const item of match[1].split(',')) targets.add(short(item.trim())); add('error', 'drops_data', line, 'Esvazia a tabela.', 'Tenha uma cópia dos dados e autorização explícita.'); }
    if (!is(/^(create|alter|grant|revoke|comment)\b/i)) for (const write of code.matchAll(WRITE)) {
      const table = short(write[2] ?? write[4] ?? write[6]); const existing = !created.has(table);
      if (write[5]) { if (/\bthen\s+(delete|update)\b/i.test(code)) { if (existing) targets.add(table); add('warn', 'merge_overwrites', line, `MERGE altera ou apaga linhas de ${table}.`, 'Guarde uma cópia e confira o número de linhas no ensaio.'); } continue; }
      const whole = !/\bwhere\b/i.test(own_text(code, write.index));
      if (whole) add('error', 'whole_table_write', line, `Altera ou apaga todas as linhas de ${table}.`, 'Inclua WHERE. Se a intenção for a tabela inteira, trabalhe em lotes.');
      else add('info', 'data_change', line, `Altera dados existentes de ${table}.`, 'Confira o número de linhas no ensaio.');
      if (write[1]) add('warn', 'deletes_rows', line, `As linhas apagadas de ${table} só voltam com uma cópia.`, 'Guarde uma cópia antes.');
      if (existing && (whole || write[1])) targets.add(table);
    }
    if ((match = code.match(new RegExp(`^create\\s+(?:or\\s+replace\\s+)?view\\s+${NAME}`, 'i'))) && !/security_invoker\s*(=\s*'?(true|on|1|yes)|\s*[,)])/i.test(text)) add('warn', 'view_bypasses_rls', line, `A view ${plain(match[1])} lê com as permissões do dono e ignora a proteção por linha.`, 'Use WITH (security_invoker = true), disponível desde o Postgres 15.');
    if (is(/^create\s+(or\s+replace\s+)?(function|procedure)\b/i) && is(/\bsecurity\s+definer\b/i)) {
      if (!is(/\bset\s+search_path\b/i)) add('error', 'definer_search_path', line, 'Função com privilégio do dono e busca de esquemas aberta.', "Inclua SET search_path = '' e escreva os nomes completos.");
      add('info', 'definer_function', line, 'A função ignora a proteção por linha.', 'Confira quem pode executar, revogue de PUBLIC e valide o usuário dentro dela.');
    }
    if (is(/^(create|alter)\s+policy\b/i)) {
      if (/\b(raw_)?user_meta_?data\b/i.test(text)) add('error', 'policy_user_metadata', line, 'A política confia em dados que o próprio usuário edita.', 'Use app_metadata ou uma tabela de permissões.');
      if (AUTH_CALL.test(code)) add('warn', 'policy_per_row_call', line, 'A função de autenticação roda de novo a cada linha.', 'Escreva (select auth.uid()) para calcular uma vez só.');
      if (is(/\b(using|with\s+check)\s*\(\s*true\s*\)/i) && !is(/\bfor\s+select\b/i)) add('error', 'policy_open_write', line, 'A política libera escrita para qualquer pessoa.', 'Escreva a condição de quem pode alterar.');
      if (is(/^create/i) && !is(/\bto\s+("[^"]+"|\w+)/i)) add('warn', 'policy_without_role', line, 'Sem TO, a política vale para todos os papéis, inclusive anônimo.', 'Informe TO authenticated ou o papel correto.');
    }
    if (is(/^grant\s+all\b[\s\S]*\bto\b[^;]*\b(anon|public)\b/i)) add('error', 'grant_all_public', line, 'Dá todas as permissões a visitantes sem login.', 'Conceda só o necessário, por tabela.');
    if (is(/^do\b/i) && HIDDEN_LOSS.test(text)) { targets.add(null); add('error', 'opaque_write', line, 'O bloco apaga, altera ou monta comandos, e esta análise não consegue conferir quais.', 'Escreva os comandos fora do bloco. Se não der, leia o bloco, tenha uma cópia e aceite o risco.'); }
    else if (is(/^do\b/i)) add('info', 'opaque_block', line, 'Esta análise não lê o conteúdo do bloco.', 'Leia o bloco e confira o efeito no ensaio.');
    if ((match = code.match(/^alter\s+type\s+(\S+)\s+add\s+value\b/i))) enums.add(short(match[1]));
    else if (enums.size && is(/^(insert|update|create\s+(table|policy|index|view)|alter\s+table)\b/i)) { add('warn', 'enum_same_transaction', line, 'Um valor novo de enum não pode ser usado na mesma transação.', 'Separe em dois arquivos.'); enums.clear(); }
  }
  for (const table of created) if (!secured.has(table) && !table.startsWith('pg_temp.')) add('warn', 'new_table_without_rls', 1, `A tabela ${table} nasce sem proteção por linha.`, 'Ative ROW LEVEL SECURITY se a tabela ficar acessível pela API ou por usuários diferentes.');
  return { statements: statements.length, transactional: !isolated.length, destructive: targets.size > 0, data_loss_in: [...targets], findings };
}
