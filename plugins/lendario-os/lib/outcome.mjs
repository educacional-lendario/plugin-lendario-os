import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { LosError, STATE_DIR } from './git.mjs';
import { now, readWork, record_artifact, sha256, with_lock, workDir, write_atomic } from './store.mjs';

const fields = ['hypothesis', 'indicator', 'baseline', 'period', 'owner'];
const present = value => typeof value === 'string' && Boolean(value.trim());

function entries(text) {
  const blocks = [...text.matchAll(/^```outcome[ \t]*\n([\s\S]*?)^```[ \t]*$/gm)];
  try {
    if (blocks.length !== [...text.matchAll(/^```outcome\b/gm)].length) throw new SyntaxError();
    return blocks.map(([, body]) => JSON.parse(body));
  } catch {
    throw new LosError('invalid_outcome', 'Confira o JSON e o fechamento do bloco outcome.');
  }
}

export function outcome_plan(spec) {
  const plans = entries(spec || '');
  if (!plans.length) return null;
  const [plan] = plans;
  if (plans.length !== 1 || !plan || !fields.every(key => present(plan[key])) || Object.keys(plan).length !== fields.length) {
    throw new LosError('invalid_outcome', `Use um bloco outcome com ${fields.join(', ')}.`);
  }
  return plan;
}

function valid_measurement(item) {
  if (!present(item?.source) || /\bhttps?:\/\/(?:[^/\s]*@|\S*\?)/i.test(item.source)) return false;
  if (item.status === 'observed') return present(item.value) && ['keep', 'revise', 'stop'].includes(item.decision) && item.reason === undefined;
  return item.status === 'unknown' && present(item.reason) && item.decision === undefined && item.value === undefined;
}

function summary(state, plan, text) {
  const results = entries(text);
  const latest = results.at(-1);
  if (results.some(item => !valid_measurement(item) || state.status !== 'done' || item.fingerprint !== state.final_fingerprint
      || !isDeepStrictEqual(item.plan, plan) || !Number.isFinite(Date.parse(item.at)))) {
    throw new LosError('invalid_outcome', 'Confira os registros de outcome.md e a versão encerrada.');
  }
  return {
    status: latest?.status ?? (plan ? 'pending' : text.trim() ? 'unstructured' : 'not_planned'),
    plan, latest, count: results.length, file: path.join(STATE_DIR, 'work', state.slug, 'outcome.md'),
  };
}

export function outcome_status(root, state, plan) {
  const file = workDir(root, state.slug, 'outcome.md');
  return summary(state, plan, existsSync(file) ? readFileSync(file, 'utf8').replaceAll('\r\n', '\n') : '');
}

export function record_outcome(root, slug, { source, value, decision, unknown }) {
  readWork(root, slug);
  return with_lock(workDir(root, slug, '.lock'), () => {
    const state = readWork(root, slug);
    if (state.status !== 'done') throw new LosError('not_finished', 'Registre a medição depois do fechamento local.');
    const file = workDir(root, slug, 'outcome.md');
    const before = existsSync(file) ? readFileSync(file, 'utf8') : `# Resultado de ${slug}\n`;
    const result = {
      status: unknown === undefined ? 'observed' : 'unknown', at: now(), fingerprint: state.final_fingerprint,
      plan: state.outcome_plan ?? null, source, value, decision, reason: unknown,
    };
    if (!valid_measurement(result)) {
      throw new LosError('invalid_outcome', 'Indique a fonte sem credenciais, a leitura e a decisão ou explique a ausência de medição com --unknown.');
    }
    const text = before + '\n\n```outcome\n' + JSON.stringify(result, null, 2) + '\n```\n';
    const view = summary(state, result.plan, text.replaceAll('\r\n', '\n'));
    write_atomic(file, text);
    record_artifact(root, file, text, 'outcome', [{ source:'los://outcome/measurement', sha256:sha256(JSON.stringify(result)) }]);
    return view;
  });
}
