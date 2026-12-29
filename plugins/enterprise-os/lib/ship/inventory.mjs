import { lstatSync } from 'node:fs';
import { EosError, project_files } from '../git.mjs';
import { project_path } from '../store.mjs';
import { text_file } from './evidence.mjs';

const ci = /(?:^|\/)(?:\.(?:github|gitea|forgejo)\/workflows\/[^/]+\.ya?ml|\.gitlab-ci\.ya?ml|\.circleci\/config\.ya?ml|\.travis\.yml|\.?appveyor\.yml|azure-pipelines\.ya?ml|\.azure-pipelines\/[^/]+\.ya?ml|\.drone\.ya?ml|\.buildkite\/pipeline\.ya?ml|\.woodpecker\.ya?ml|Jenkinsfile|bitbucket-pipelines\.yml|cloudbuild\.ya?ml)$/;
const container = /(?:^|\/)(?:[^/]+\.)?(?:Dockerfile|Containerfile)(?:\.[^/]+)?$/i;
const supabase = /(?:^|\/)supabase\/(?:config\.toml|functions\/(?!_)[^/]+\/index\.(?:ts|js|mjs))$/;
const infrastructure = /(?:^|\/)(?:[^/]+\.tf|Pulumi\.ya?ml|Chart\.ya?ml|kustomization\.ya?ml|fly\.toml|wrangler\.(?:toml|jsonc?)|vercel\.json|netlify\.toml|render\.ya?ml|railway\.(?:toml|json)|serverless\.ya?ml|cdk\.json|appspec\.ya?ml)$/;
const release = /(?:^|\/)(?:CHANGELOG\.md|VERSION|\.releaserc(?:\.\w+)?|release-please-config\.json|\.changeset\/config\.json|\.goreleaser(?:\.[^/]+)?\.ya?ml|release\.config\.(?:c?js|mjs|ts)|\.release-it\.(?:json|cjs|ya?ml)|cog\.toml)$/i;

function context(name) {
  if (/(^|\/)(node_modules|vendor|third_party|vendored|\.repos)\//i.test(name)) return 'dependency';
  if (/(^|\/)(__tests__|tests?|__fixtures__|fixtures|snapshots|testdata|mocks?)\//i.test(name)) return 'test';
  if (/(^|\/)(templates?|examples?|samples?|demos?|docs?|playground)\//i.test(name)) return 'example';
  return !name.includes('/') || ci.exec(name)?.index === 0 || supabase.exec(name)?.index === 0
    || name === '.changeset/config.json' ? 'root' : 'subproject';
}

function category(name) {
  const workflow = ci.exec(name);
  if (workflow) return workflow.index === 0 ? 'ci' : 'nested_ci';
  if (/\.dockerignore$/i.test(name)) return 'dockerignore';
  if (/(?:^|\/)(?:docker-)?compose(?:[.-][^/]+)?\.ya?ml$/i.test(name)) return 'compose';
  if (container.test(name) || infrastructure.test(name) || supabase.test(name)) return 'infra';
  if (release.test(name)) return 'release';
}

function workflow_versions(root, file, result) {
  let text;
  try { text = text_file(root, file, 1024 * 1024); }
  catch { result.unscanned_ci.push(file); return; }
  const floating = /^\s*(?:-\s+)?(?:[\w.-]+[-_])?version\s*:\s*(?:latest|"latest"|'latest')(?:\s+#.*)?\s*$/i;
  for (const [i, line] of text.split(/\r?\n/).entries()) {
    if (floating.test(line)) result.floating_versions.push({ file, line: i + 1 });
  }
}

// Inspect the shape only. Resolving includes, variables and YAML tags would trust the checkout.
function compose_shape(root, name) {
  let text;
  try { text = text_file(root, name, 1024 * 1024); }
  catch { return 'unresolved'; }
  if (text.trimStart().startsWith('{')) {
    try {
      const services = JSON.parse(text).services;
      if (services && typeof services === 'object' && !Array.isArray(services) && Object.keys(services).length
        && Object.values(services).every(v => v && typeof v === 'object' && !Array.isArray(v))) return 'candidates';
      return 'excluded';
    } catch { return 'unresolved'; }
  }
  const lines = text.split(/\r?\n/).map(line => line.replace(/(?:^|\s)#.*$/, '').trimEnd()).filter(Boolean);
  const key = /^(?:services|"services"|'services')\s*:\s*(.*)$/;
  const keys = lines.filter(line => key.test(line));
  if (!keys.length) return 'excluded';
  if (keys.length !== 1) return 'unresolved';
  const inline = key.exec(keys[0])[1];
  if (/^\{\s*\}$/.test(inline)) return 'excluded';
  if (inline) return /^\{\s*["']?[\w.-]+["']?\s*:\s*\{[^{}]*\}\s*\}$/.test(inline) ? 'candidates' : 'unresolved';
  const start = lines.indexOf(keys[0]) + 1;
  const indent = lines[start]?.match(/^ +/)?.[0];
  if (!indent) return 'excluded';
  const maps = new Set();
  for (let i = start; i < lines.length && lines[i].startsWith(' '); i++) {
    if (!lines[i].startsWith(indent)) return 'unresolved';
    const service = lines[i].slice(indent.length);
    if (service.startsWith(' ')) continue;
    const match = /^["']?[\w.-]+["']?\s*:\s*(?:&([\w.-]+)\s*)?(.*)$/.exec(service);
    if (!match) return 'unresolved';
    const [, anchor, value] = match;
    if (value) {
      if (!/^\{.*\}$/.test(value) && !(value.startsWith('*') && maps.has(value.slice(1)))) return 'unresolved';
    } else {
      const child = lines[i + 1];
      if (!child?.startsWith(indent + ' ') || !/^(?:["']?(?:[\w.-]+|(?:!!merge +)?<<)["']?\s*:|\{)/.test(child.trimStart())) return 'unresolved';
    }
    if (anchor) maps.add(anchor);
  }
  return 'candidates';
}

export function inspect(root, args, parse) {
  const { values, positionals } = parse(args, { 'compose_file': { type: 'string', multiple: true } });
  if (positionals.length) throw new EosError('invalid_arguments', 'Use ship inspect [--compose_file arquivo].');
  const files = values.compose_file ?? [];
  const compose = { candidates: [], unresolved: [], excluded: [], files, selection: files.length ? 'explicit' : 'unspecified' };
  const result = { ci: [], nested_ci: [], floating_versions: [], unscanned_ci: [],
    infra: [], dockerignore: [], release: [], context: {}, compose };
  const explicit = new Set(files);
  for (const name of [...new Set(project_files(root))].sort()) {
    const kind = category(name) ?? (explicit.has(name) && /\.ya?ml$/i.test(name) ? 'compose' : null);
    if (!kind) continue;
    let file;
    try { file = project_path(root, ...name.split('/')); }
    catch (error) {
      if (error.code === 'unsafe_path') continue;
      throw error;
    }
    if (!lstatSync(file, { throwIfNoEntry: false })?.isFile()) continue;
    if ((kind === 'ci' || kind === 'nested_ci') && /\.ya?ml$/i.test(name)) workflow_versions(root, name, result);
    if (kind === 'compose') {
      const shape = compose_shape(root, name);
      compose[shape].push(name);
      if (shape !== 'candidates') continue;
      result.infra.push(name);
    } else result[kind].push(name);
    result.context[name] = context(name);
  }
  if (files.some(name => !compose.candidates.includes(name))) {
    throw new EosError('unconfirmed_compose', 'Confira os arquivos YAML visíveis no projeto e a presença de serviços na raiz.');
  }
  return result;
}
