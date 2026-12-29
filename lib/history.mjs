import { chmodSync, createReadStream, existsSync, lstatSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import * as zlib from 'node:zlib';
import { LosError } from './git.mjs';

// Session files hold mostly tool output, so only the newest ones within this many bytes on disk are read.
const SESSION_BUDGET = 1_000_000_000;
const MIN_LENGTH = 35;
const MAX_LENGTH = 900;
// Longer text is a paste. Dropping it first also keeps the patterns below fast.
const MAX_RAW = 5_000;
const NO_PROJECT = 'sem-projeto';

const SECRETS = [
  /-----BEGIN[\s\S]+?-----END[^-]+-----/g,
  /\b(?:sk-[\w-]{16,}|[spr]k_(?:live|test)_\w{10,}|gh[pousr]_\w{20,}|github_pat_\w{20,}|glpat-[\w-]{16,}|npm_\w{20,}|xox\w-[\w-]{10,}|AKIA\w{16}|AIza[\w-]{30,}|eyJ[\w-]{10,}\.[\w-]+\.[\w-]+)/g,
  /\bbearer\s+(?=\S*\d)[\w.~+/=-]{8,}/gi,
  /\b[\w-]{0,40}(?:senha|password|passwd|token|secret|api[_-]?key)(?:[_-][\w-]{0,40})?["']?\s*[:=]\s*(?:"[^"\n]+"|'[^'\n]+'|[^\s"']{6,})/gi,
  /\b[a-z][a-z0-9+.-]{0,20}:\/\/[^\s/:@]*:[^\s/@]+@\S+/gi,
  /\b\d{1,3}(?:\.\d{1,3}){3}\b/g,
  /[\w.+-]{1,64}@[\w-]{1,64}\.(?!\d)[\w.]+/g,
  /\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b|\b(?:\d{4}[ -]){3}\d{1,4}\b/g,
  /\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b|\b\d{10,19}\b|(?:\+?\d{2}\s?)?(?<!\d)\(?\d{2}\)?\s?\d{4,5}[-\s]?\d{4}\b/g,
];
// Passwords pasted without a label: letters, digits and password symbols in one word. Paths and links are kept.
const READABLE = /^\W*(?:R\$[\d.,]+|@?[\w./-]+@[\^~]?\d+(?:\.\d+)+|[\w.-]+[<>]=?[\d.]+|[\w.-]+=[\w.-]*(?:&[\w.-]+=[\w.-]*)+)\W*$/;
const looks_secret = word => word.length >= 8 && !READABLE.test(word) && !/^(?:https?:|[~./@])/.test(word) && !/\/\w+\//.test(word)
  && /\p{L}/u.test(word) && /\d/.test(word) && /[$#^*!%&@]/.test(word.slice(0, -1).replace(/^@/, ''));
const INJECTED = /<([a-z][\w-]*)\b[^>]*>[\s\S]*?<\/\1[^>]*>/gi;
// Exported chats belong to other people.
const CHAT_EXPORT = /\[\d{1,2}\/\d{1,2}\/\d{2,4},? \d{1,2}:\d{2}(?::\d{2})?\]/;
const NOT_TYPED = /^\s*(?:[</!]|#[^\n]*\n|The following is the |This session is being continued|Base directory for this skill)/;
// Corrections and preferences, in Portuguese, English and Spanish.
const DECISION = /(?<!\p{L})(?:nunca|sempre|prefiro|em vez de|ao inv[eé]s|quantas vezes|j[aá] (?:te )?(?:falei|disse|pedi)|(?:para|pare|chega) de|n[aã]o (?:quero|precisa|usa|use|faz sentido|fa[cç]a|invent\p{L}*|cri[ea]|gostei|pode)|errado|regra|deveria|tem que ser|mais simples|desnecess[aá]ri[oa]|gambiarra|never|always|i prefer|instead of|rather than|i (?:already )?told you|stop \p{L}+ing|don['’]?t|do not|should(?:n['’]t)?|too complex|simpler|overkill|siempre|en vez de|no (?:quiero|uses|hagas)|deber[ií]a)(?!\p{L})/iu;

export function redact(text) {
  return SECRETS.reduce((value, pattern) => value.replace(pattern, '[REDACTED]'), text)
    .replace(/\S+/g, word => looks_secret(word) ? '[REDACTED]' : word)
    .replace(/((?:senha|password)[^.\n]{0,40}?\s)(?=\S*\d)(?=\S*\p{L})\S{8,}/giu, '$1[REDACTED]');
}

function clean(text) {
  if (typeof text !== 'string' || text.length > MAX_RAW) return '';
  const typed = text.split(/^## My request for Codex:/m).at(-1).replace(INJECTED, ' ');
  if (NOT_TYPED.test(typed) || CHAT_EXPORT.test(typed)) return '';
  return redact(typed).replace(/\s+/g, ' ').trim();
}

async function each_record(file, visit) {
  let stream = createReadStream(file);
  if (file.endsWith('.zst')) {
    const source = stream;
    stream = source.pipe(zlib.createZstdDecompress());
    source.on('error', error => stream.destroy(error));
  }
  for await (const line of createInterface({ input: stream, crlfDelay: Infinity })) {
    let record;
    try { record = JSON.parse(line); } catch { continue; }
    if (record && typeof record === 'object') visit(record);
  }
}

// Folders without permission are skipped. Linked folders are not followed, which also avoids cycles.
function session_files(directory) {
  let entries;
  try { entries = readdirSync(directory, { withFileTypes: true }); } catch { return []; }
  return entries.flatMap(entry => {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) return session_files(file);
    const info = /\.jsonl(\.zst)?$/.test(entry.name) && statSync(file, { throwIfNoEntry: false });
    return info && info.isFile() ? [{ file, size: info.size, mtime: info.mtimeMs }] : [];
  });
}

const folder = value => typeof value === 'string' ? path.basename(value) : '';
const iso = value => {
  if (value === null || value === undefined) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10);
};

export async function mineHistory({ out, env = process.env, budget = SESSION_BUDGET }) {
  const claude = path.join(env.CLAUDE_CONFIG_DIR || path.join(homedir(), '.claude'), 'history.jsonl');
  const codex_home = env.CODEX_HOME || path.join(homedir(), '.codex');
  const codex = path.join(codex_home, 'history.jsonl');
  const messages = [];
  const sources = [];
  const add = (host, date, place, text) => messages.push({ host, date, place: place || NO_PROJECT, text: clean(text) });
  const session_places = new Map();
  const prompts = async (host, file, visit) => {
    if (!existsSync(file)) return;
    const start = messages.length;
    let unreadable = false;
    try { await each_record(file, visit); } catch { unreadable = true; }
    sources.push({ host, kind: 'prompt_history', messages: messages.length - start, ...(unreadable && { unreadable }) });
  };

  await prompts('claude', claude, row => add('claude', iso(row.timestamp), folder(row.project), row.display));
  await prompts('codex', codex, row => {
    add('codex', iso(typeof row.ts === 'number' ? row.ts * 1000 : null), '', row.text);
    messages.at(-1).session = row.session_id;
  });
  const files = ['sessions', 'archived_sessions'].flatMap(name => session_files(path.join(codex_home, name)))
    .sort((a, b) => b.mtime - a.mtime);
  if (files.length) {
    const start = messages.length;
    let used = 0;
    let read = 0;
    let unreadable = 0;
    for (const { file, size } of files) {
      if (used + size > budget) continue;
      if (file.endsWith('.zst') && !zlib.createZstdDecompress) { unreadable += 1; continue; }
      used += size;
      let place = '';
      let automated = false;
      try {
        await each_record(file, row => {
          const item = row.payload;
          if (row.type === 'session_meta') {
            place ||= folder(item?.cwd);
            if (item?.id && place) session_places.set(item.id, place);
            automated ||= item?.source === 'exec' || typeof item?.source === 'object' && item.source !== null;
          }
          if (automated || row.type !== 'response_item' || item?.role !== 'user' || !Array.isArray(item.content)) return;
          for (const part of item.content) if (part?.type === 'input_text') add('codex', iso(row.timestamp), place, part.text);
        });
        read += 1;
      } catch { unreadable += 1; }
    }
    sources.push({ host: 'codex', kind: 'sessions', messages: messages.length - start,
      files_read: read, files_skipped: files.length - read - unreadable, files_unreadable: unreadable });
  }
  if (!sources.length) {
    throw new LosError('missing_source', 'Nenhum histórico do Claude Code ou do Codex foi encontrado neste computador.');
  }

  for (const message of messages) if (message.session) message.place = session_places.get(message.session) ?? NO_PROJECT;
  // The same correction on another day is evidence. The same day is usually one message stored twice.
  const seen = new Set();
  const selected = messages.filter(({ text, date }) => {
    if (!date || text.length < MIN_LENGTH || text.length > MAX_LENGTH || !DECISION.test(text)) return false;
    const key = date + text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
    return !seen.has(key) && seen.add(key);
  }).sort((a, b) => a.date.localeCompare(b.date));

  const directory = path.dirname(out);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  if (lstatSync(out, { throwIfNoEntry: false })?.isSymbolicLink()) throw new LosError('unsafe_path', `Link simbólico não permitido em ${out}.`);
  writeFileSync(out, selected.map((m, i) => `[m${i + 1}|${m.date}|${m.host}:${m.place}] ${m.text}\n`).join(''), { mode: 0o600 });
  chmodSync(out, 0o600);

  return {
    mode: 'history',
    eligible: selected.length > 0,
    notes: out,
    messages: messages.length,
    selected: selected.length,
    projects: new Set(selected.map(m => m.place).filter(place => place !== NO_PROJECT)).size,
    from: selected[0]?.date ?? null,
    to: selected.at(-1)?.date ?? null,
    sources,
    next: selected.length
      ? `Leia ${out} inteiro, em partes se for grande, e grave as propostas em ${path.join(directory, 'heuristics.json')} com source "${path.basename(out)}". Depois rode los heuristics propose --from com esse arquivo.`
      : 'O histórico ainda não tem correções ou preferências suficientes. Volte a rodar depois de mais conversas.',
  };
}
