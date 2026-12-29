import { createHash, createPublicKey, verify } from 'node:crypto';
import { closeSync, constants, fstatSync, openSync, readSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { LosError } from '../git.mjs';
import { project_path, sha256 } from '../store.mjs';

export const artifact_actions = ['deploy', 'release', 'rollback'];
export const artifact_flags = ['artifact', 'artifact_digest', 'index_digest', 'platform'];
export const plan_flags = ['plan', 'workspace', 'state_version'];

export function field(value, flag) {
  if (typeof value !== 'string' || !value.trim() || /[\x00-\x1f\x7f]/.test(value)) {
    throw new LosError('invalid_arguments', `Informe ${flag} em uma linha.`);
  }
  if (/\b[a-z][a-z0-9+.-]*:\/\/(?:[^/\s]*@|\S*[?#])/i.test(value)) {
    throw new LosError('unsafe_reference', 'Use uma referência sem credenciais, parâmetros ou fragmentos de URL.');
  }
  return value.trim();
}

export function utc(value, label, code = 'invalid_timestamp') {
  const time = typeof value === 'string' ? Date.parse(value) : NaN;
  const match = typeof value === 'string' && /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.\d{1,3})?(?:Z|\+00:00)$/.exec(value);
  if (!match || !Number.isFinite(time) || new Date(time).toISOString().slice(0, 19) !== match[1]) {
    throw new LosError(code, `Informe ${label} em UTC, por exemplo 2026-12-01T09:30:00Z.`);
  }
  return new Date(time).toISOString();
}

function read_file(root, name, consume) {
  let fd;
  try {
    if (!name || path.isAbsolute(name)) throw new Error();
    const file = project_path(root, ...name.replace(/^\.\//, '').split('/'));
    fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const before = fstatSync(fd);
    if (!before.isFile()) throw new Error();
    const result = consume(fd, before.size);
    const after = fstatSync(fd);
    if (after.size !== before.size || after.ctimeMs !== before.ctimeMs) throw new Error();
    return result;
  } catch (error) {
    if (error instanceof LosError && error.code !== 'unsafe_path') throw error;
    throw new LosError('invalid_evidence', 'Use um arquivo regular, estável e legível dentro do projeto, sem links.');
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function chunks(fd, size, put) {
  const buffer = Buffer.alloc(65536);
  for (let total = 0; total < size;) {
    const count = readSync(fd, buffer, 0, Math.min(buffer.length, size - total), null);
    if (!count) throw new Error();
    put(buffer.subarray(0, count));
    total += count;
  }
}

export function text_file(root, name, limit) {
  return read_file(root, name, (fd, size) => {
    if (size > limit) throw new LosError('invalid_evidence', `Arquivo excede ${limit} bytes.`);
    const data = Buffer.alloc(size);
    let offset = 0;
    chunks(fd, size, part => { offset += part.copy(data, offset); });
    return new TextDecoder('utf8', { fatal: true }).decode(data);
  });
}

export function json_file(root, name, limit = 65536) {
  const text = text_file(root, name, limit);
  try { return JSON.parse(text); }
  catch { throw new LosError('invalid_evidence', 'Use um arquivo JSON válido em UTF-8.'); }
}

export function file_digest(root, name) {
  return read_file(root, name, (fd, size) => {
    const hash = createHash('sha256');
    chunks(fd, size, part => hash.update(part));
    return 'sha256:' + hash.digest('hex');
  });
}

export function infrastructure_plan(root, values) {
  if (values.action !== 'infra') {
    if (plan_flags.some(key => values[key] !== undefined)) throw new LosError('invalid_arguments', 'Use um plano somente em infra.');
    return;
  }
  if (!values.plan || !values.workspace || !values.state_version) {
    throw new LosError('plan_required', 'Informe --plan, --workspace e --state_version do plano aprovado.');
  }
  const digest = file_digest(root, values.plan);
  if (digest === 'sha256:' + sha256('')) throw new LosError('invalid_evidence', 'Informe um plano salvo com conteúdo.');
  return { digest, workspace: field(values.workspace, '--workspace'),
    state_version: field(values.state_version, '--state_version') };
}

function digest(value) {
  if (typeof value !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(value)) {
    throw new LosError('invalid_digest', 'Use sha256: seguido por 64 dígitos hexadecimais minúsculos.');
  }
  return value;
}

function artifact_digest(root, values, action, optional) {
  const name = values.artifact;
  const declared = values.artifact_digest;
  if (!artifact_actions.includes(action)) {
    if (artifact_flags.some(flag => values[flag] !== undefined)) throw new LosError('invalid_arguments', 'Use artefato em deploy, release ou rollback.');
    return;
  }
  if (name === undefined && declared === undefined) {
    if (optional && values.platform === undefined && values.index_digest === undefined) return;
    throw new LosError('artifact_required', 'Indique o arquivo em --artifact ou a identidade imutável em --artifact_digest.');
  }
  if (declared !== undefined) digest(declared);
  if (name === undefined) return declared;
  const computed = file_digest(root, name);
  if (declared !== undefined && declared !== computed) throw new LosError('artifact_mismatch', 'O arquivo difere do digest informado.');
  return computed;
}

export function artifact(root, values, action, optional = false) {
  const content = artifact_digest(root, values, action, optional);
  if (!content) return;
  const platform = values.platform;
  const index = values.index_digest;
  const basis = values.artifact === undefined ? 'declared' : 'file';
  if (index === undefined && platform === undefined) return { digest: content, basis };
  if (!/^[a-z0-9_-]+\/[a-z0-9_-]+(?:\/[a-z0-9_.-]+)?$/.test(platform) || digest(index) === content) {
    throw new LosError('invalid_variant', 'Use --platform sistema/arquitetura e --index_digest diferente da variante.');
  }
  return { digest: content, basis, platform, index_digest: index };
}

export function artifact_match(expected, observed) {
  if (!expected?.digest || !observed?.artifact_digest) return 'unknown';
  if (expected.digest !== observed.artifact_digest) return 'mismatch';
  if (expected.index_digest && !observed.index_digest) return 'unknown';
  return expected.index_digest === observed.index_digest && expected.platform === observed.platform ? 'match' : 'mismatch';
}

export function artifact_fields(content) {
  if (!content) return {};
  return { artifact_digest: content.digest, digest_basis: content.basis, index_digest: content.index_digest, platform: content.platform };
}

function decode(value) {
  const bytes = Buffer.from(value, 'base64');
  if (!bytes.length || bytes.toString('base64') !== value) throw new Error();
  return bytes;
}

function provenance(root, values, approved, revision) {
  const trust = values.trust;
  if (trust === undefined && values.provenance === undefined) return;
  try {
    if (!approved || !path.isAbsolute(trust)) throw new Error();
    const dir = realpathSync(path.dirname(trust));
    const relative = path.relative(realpathSync(root), dir);
    if (relative !== '..' && !relative.startsWith('..' + path.sep)) throw new Error();
    const { builder, repository, public_key } = json_file(dir, path.basename(trust));
    if (![builder, repository].every(v => typeof v === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,254}$/.test(v))) throw new Error();
    if (!/^-----BEGIN PUBLIC KEY-----\r?\n[A-Za-z0-9+/=\r\n]+-----END PUBLIC KEY-----\s*$/.test(public_key)) throw new Error();
    const key = createPublicKey(public_key);
    const receipt = json_file(root, values.provenance);
    const payload = decode(receipt.payload);
    if (key.asymmetricKeyType !== 'ed25519' || !verify(null, payload, key, decode(receipt.signature))) throw new Error();
    const statement = JSON.parse(new TextDecoder('utf8', { fatal: true }).decode(payload));
    if (statement.type !== 'artifact_provenance_v1' || statement.builder !== builder || statement.repository !== repository
      || statement.revision !== revision || artifact_match(approved, statement) !== 'match') throw new Error();
    return { builder, repository, statement_digest: 'sha256:' + sha256(payload),
      key_digest: 'sha256:' + sha256(key.export({ format: 'der', type: 'spki' })) };
  } catch {
    throw new LosError('invalid_provenance', 'Confira --provenance, --trust externo, assinatura Ed25519, construtor, repositório, revisão e artefato.');
  }
}

export function verify_artifact(root, values, action, revision) {
  const content = artifact(root, values, action);
  const origin = provenance(root, values, content, revision);
  if (origin) content.provenance = origin;
  return content;
}

export function artifact_identity({ authorization, observations }) {
  if (!artifact_actions.includes(authorization.action)) return;
  const expected = authorization.artifact;
  const observed = observations.at(-1);
  return {
    expected_digest: expected?.digest ?? null,
    observed_digest: observed?.artifact_digest ?? null,
    expected_basis: expected?.basis ?? null,
    observed_basis: observed?.digest_basis ?? null,
    match: artifact_match(expected, observed),
    origin: authorization.artifact?.provenance ? 'verified' : 'unknown',
  };
}
