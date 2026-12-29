import { spawn } from 'node:child_process';
import { safe_id } from './signature.mjs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const deny = ['read_file', 'write_file', 'command', 'unsandboxed', 'read_url', 'execute_url', 'mcp'].map(action => action + '(*)');
const clients = {
  codex: ['codex', 'exec', '--ephemeral', '--ignore-user-config', '--sandbox', 'read-only', '--skip-git-repo-check',
    '--disable', 'shell_tool', '--disable', 'multi_agent', '--disable', 'plugins', '--json', '-'],
  claude: ['claude', '--print', '--safe-mode', '--restricted', '--no-session-persistence', '--tools', '', '--strict-mcp-config',
    '--permission-mode', 'dontAsk', '--model', 'opus', '--output-format', 'json'],
  gemini: ['agy', '--input-format', 'stream-json', '--output-format', 'stream-json', '--model', 'gemini-4-neon-high',
    '--no-server', '--disable-slash-commands', '--sandbox', '--mode', 'plan', '--print-timeout', '170s',
    '--settings', JSON.stringify({ permissions: { deny } })],
};

export const families = Object.keys(clients);

function invoke(family, prompt, cwd) {
  const [program, ...args] = clients[family];
  const { HOME, USER, LANG, TMPDIR, PATH } = process.env;
  const paths = (PATH ?? '').split(path.delimiter).filter(dir => path.isAbsolute(dir) &&
    !dir.split(path.sep).includes('node_modules') && path.resolve(dir) !== process.cwd());
  const env = { HOME, USER, LANG, TMPDIR, PATH: paths.join(path.delimiter),
    LOS_COUNCIL_CHILD: '1' };
  return new Promise(resolve => {
    const child = spawn(program, args, { cwd, env, stdio: ['pipe', 'pipe', 'ignore'], detached: process.platform !== 'win32' });
    const chunks = [];
    let size = 0;
    let failure;
    function stop(reason) {
      if (failure) return;
      failure = reason;
      if (!child.pid) return;
      if (process.platform === 'win32') child.kill('SIGKILL');
      else {
        try { process.kill(-child.pid, 'SIGKILL'); } catch (error) { if (error.code !== 'ESRCH') child.kill('SIGKILL'); }
      }
    }
    const timer = setTimeout(() => stop('timeout'), 180000);
    child.on('error', error => { failure = error.code === 'ENOENT' ? 'not_installed' : 'unavailable'; });
    child.stdout.on('data', chunk => {
      size += chunk.length;
      if (size > 2 * 1024 * 1024) stop('output_too_large');
      else chunks.push(chunk);
    });
    child.on('close', code => {
      clearTimeout(timer);
      if (failure || code !== 0) resolve({ error: failure || 'unavailable' });
      else resolve({ output: Buffer.concat(chunks).toString('utf8') });
    });
    child.stdin.on('error', () => { failure ??= 'unavailable'; });
    child.stdin.end(family === 'gemini' ? JSON.stringify({ event: 'user', message: { content: prompt } }) + '\n' : prompt);
  });
}

function attribution(names, prefix = '') {
  const values = [...new Set(names.filter(value => value != null).map(safe_id))];
  const models = values.filter(value => typeof value === 'string' && /^[a-z0-9][a-z0-9._-]{0,98}$/i.test(value)
    && value.startsWith(prefix)).sort();
  if (prefix && (!models.length || models.length !== values.length)) return null;
  if (values.length > 1) return { model:null, reported_models:models };
  return { model:models[0] ?? null };
}

function final_message(family, output) {
  if (family === 'claude') {
    const result = JSON.parse(output);
    const author = attribution(Object.keys(result.modelUsage ?? {}),'claude-');
    if (author && result.type === 'result' && result.subtype === 'success' && result.is_error === false && (result.num_turns ?? 1) === 1) {
      return { ...author, text:result.result };
    }
    return;
  }
  const events = output.trim().split('\n').map(line => JSON.parse(line));
  if (family === 'gemini') {
    if (events.some(item => item.step_update && !['user_input', 'agent_response'].includes(item.step_update.step_type))) return;
    const author = attribution(events.filter(item => item.event === 'init').map(item => item.init?.model),'gemini-');
    const results = events.filter(item => item.event === 'result');
    // Antigravity can report SUCCESS even when its print deadline interrupted the response.
    if (results.some(event => event.result?.finished_reason === 'print_timeout')) return { error: 'timeout' };
    if (author && results.length === 1 && results[0].result?.status === 'SUCCESS') {
      return { ...author, text: results[0].result.response };
    }
    return;
  }
  if (events.some(event => event.item && !['agent_message', 'reasoning'].includes(event.item.type))) return;
  if (events.at(-1)?.type === 'turn.completed') {
    const message = events.findLast(event => event.type === 'item.completed' && event.item?.type === 'agent_message');
    const author = attribution(events.filter(event => event.type === 'thread.started').map(event => event.model));
    return { ...author, text: message?.item.text };
  }
}

export async function ask(family, prompt, verdicts, pending = 0) {
  const cwd = mkdtempSync(path.join(tmpdir(), 'los-council-'));
  try {
    const { error, output } = await invoke(family, prompt, cwd);
    if (error) return { family, error };
    const { model, reported_models, text, error: reason } = final_message(family, output) ?? {};
    if (reason) return { family, error: reason };
    const body = JSON.parse(text.trim().replace(/^\x60\x60\x60(?:json)?\s*([\s\S]*?)\s*\x60\x60\x60$/i, '$1'));
    const { verdict, answer, evidence, check, resolutions } = body;
    const valid = value => typeof value === 'string' && value.trim() && value.length <= 12000;
    const resolve = verdict === 'pass' && pending > 0;
    if (verdicts.includes(verdict) && [answer, evidence, check].every(valid) &&
        (!resolve || Array.isArray(resolutions) && resolutions.length === pending && resolutions.every(valid))) {
      return { family, model, ...(reported_models ? { reported_models } : {}), verdict, answer, evidence, check, ...(resolve ? { resolutions } : {}) };
    }
  } catch (error) {
    if (!(error instanceof SyntaxError || error instanceof TypeError)) throw error;
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
  return { family, error: 'invalid_response' };
}
