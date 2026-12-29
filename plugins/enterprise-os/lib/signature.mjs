import { readFileSync } from 'node:fs';
import { EosError, git } from './git.mjs';

const HARNESSES = [
  { name: 'Claude Code', marker: 'CLAUDECODE', session: 'CLAUDE_CODE_SESSION_ID' },
  { name: 'Codex', marker: 'CODEX_THREAD_ID', session: 'CODEX_THREAD_ID', version: 'CODEX_VERSION' },
  { name: 'Antigravity', marker: 'ANTIGRAVITY_AGENT', session: 'ANTIGRAVITY_CONVERSATION_ID' },
];
const VAGUE = /^(?:unknown|desconhecido|n\/?a|none|null|model|modelo|ai|ia|llm|-+|\?+)$/i;
const attempt = (root, args) => { try { return git(root, args) || null; } catch { return null; } };

function declared(value, flag, example) {
  const text = value?.trim();
  if (!text || VAGUE.test(text) || text.length > 100 || /[\x00-\x1f]/.test(text)) {
    throw new EosError('missing_signature', `Todo relatório é assinado. Informe ${flag}.`, `Acrescente ${flag} com ${example}.`);
  }
  return text;
}

/** Who wrote a report. The host names itself through its environment. Only the agent knows its model, so that part is a declaration. */
export function sign(root, { model, harness } = {}, env = process.env) {
  const found = HARNESSES.filter(host => env[host.marker]);
  // One host started from another inherits its variables. Then the agent has to say which one it is.
  const host = harness ? found.find(item => item.name.toLowerCase() === harness.trim().toLowerCase()) : found.length === 1 ? found[0] : null;
  if (harness && found.length && !host) {
    throw new EosError('signature_mismatch', `O ambiente detectado foi ${found.map(item => item.name).join(' ou ')}.`, 'Corrija ou retire --harness.');
  }
  const commit = attempt(root, ['rev-parse', '--short=12', 'HEAD']);
  return {
    generated_at: new Date().toISOString(),
    model: declared(model, '--model', 'o identificador exato do modelo em uso'),
    harness: host?.name ?? declared(harness, '--harness', 'o nome do ambiente em uso'),
    harness_source: host ? 'detected' : 'declared',
    harness_version: (host?.version && env[host.version]) || null,
    session: (host && env[host.session]) || null,
    eos_version: JSON.parse(readFileSync(new URL('../.claude-plugin/plugin.json', import.meta.url), 'utf8')).version,
    commit,
    branch: attempt(root, ['symbolic-ref', '--quiet', '--short', 'HEAD']),
    uncommitted_changes: commit ? attempt(root, ['status', '--porcelain']) !== null : null,
  };
}

export function safe_id(value) {
  const id = typeof value === 'string' ? value.trim() : '';
  return /^[a-z0-9][a-z0-9 _.:/+@-]{0,99}$/i.test(id) && !VAGUE.test(id) ? id : null;
}

export function authorship(root, options = {}, env = process.env, mechanical = false) {
  const model = options.model ?? (env.EOS_MODEL || undefined);
  const harness = options.harness ?? (env.EOS_HARNESS || undefined);
  const automatic = mechanical && !model;
  const found = HARNESSES.filter(host => env[host.marker]);
  const ambiguous = mechanical && !harness && found.length > 1;
  const signature = sign(root, { model: automatic ? 'enterprise-os-cli' : model,
    harness: harness ?? (mechanical && found.length !== 1 ? 'CLI' : undefined) },
    ambiguous ? {} : env);
  return { ...signature, recorded_at:signature.generated_at, time_source:'recorded',
    ...(ambiguous ? { harness:null, harness_source:'unknown' } : {}),
    model: automatic ? null : signature.model, model_source: automatic ? 'not_applicable' : 'declared',
    generator: 'enterprise-os' };
}
