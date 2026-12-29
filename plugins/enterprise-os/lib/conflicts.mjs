import { existsSync, lstatSync, readFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

const HOSTS = ['.claude', '.codex', '.agents', '.gemini', '.cursor'];
const KINDS = ['skills', 'agents', 'commands'];
const AIOX_NAME = /^aiox(?:$|[-_.])/i;
const AIOX_HOOK = /\/\.aiox\/|\/conductor-(?:intercept|intercept-bash|child-status|stop-inbox)\.cjs/;

const present = file => { try { lstatSync(file); return true; } catch { return false; } };
const entries = dir => { try { return readdirSync(dir); } catch { return []; } };

function catalog(base) {
  return HOSTS.flatMap(host => KINDS.flatMap(kind => {
    const dir = path.join(base, host, kind);
    return entries(dir).filter(name => AIOX_NAME.test(name)).map(name => path.join(dir, name));
  }));
}

function hooks(file) {
  if (!existsSync(file)) return [];
  let settings;
  try { settings = JSON.parse(readFileSync(file, 'utf8')); } catch { return [{ file, unreadable: true }]; }
  return Object.entries(settings?.hooks ?? {}).flatMap(([event, groups]) => (Array.isArray(groups) ? groups : [])
    .flatMap(group => (Array.isArray(group?.hooks) ? group.hooks : [])
      .filter(hook => AIOX_HOOK.test(hook?.command ?? ''))
      .map(hook => ({ file, event, matcher: group.matcher ?? null, command: hook.command }))));
}

// A personal install is a warning: it must not fail the checks of a project.
// Read-only. Removal needs the person's confirmation and lives in eos-setup.
export function find_aiox(root, { home = homedir(), applications = '/Applications' } = {}) {
  const computer = [
    path.join(applications, 'AIOX Cockpit.app'),
    path.join(home, '.aiox'),
    ...entries(home).filter(name => name.startsWith('.aiox-cockpit')).map(name => path.join(home, name)),
    path.join(home, '.local', 'bin', 'aiox-core'),
    path.join(home, 'Library', 'Preferences', 'com.aiox.cockpit.plist'),
    ...catalog(home),
  ].filter(present);
  const found_hooks = [path.join(home, '.claude', 'settings.json'), path.join(home, '.claude', 'settings.local.json')].flatMap(hooks);
  const at_home = path.resolve(root) === path.resolve(home);
  const project = at_home ? [] : [
    ...['.aiox', '.aiox-core'].map(name => path.join(root, name)).filter(present),
    ...catalog(root),
  ];
  const project_hooks = at_home ? []
    : [path.join(root, '.claude', 'settings.json'), path.join(root, '.claude', 'settings.local.json')].flatMap(hooks);
  const unreadable = [...found_hooks, ...project_hooks].filter(item => item.unreadable).map(item => item.file);
  return {
    computer,
    hooks: found_hooks.filter(item => !item.unreadable),
    project,
    project_hooks: project_hooks.filter(item => !item.unreadable),
    unreadable,
  };
}

export function aiox_check(root, options) {
  const found = find_aiox(root, options);
  const installed = found.computer.length + found.hooks.length + found.project_hooks.length > 0;
  if (!installed && !found.project.length && !found.unreadable.length) return { name: 'aiox', ok: true, detail: 'não encontrado' };
  return {
    name: 'aiox',
    ok: true,
    ...(installed ? { warning: 'incompatible' } : {}),
    detail: {
      message: installed
        ? 'O AIOX está instalado e é incompatível com o EnterpriseOS. Siga a seção AIOX do eos-setup para entender o motivo e remover com confirmação.'
        : 'Nenhuma instalação do AIOX foi encontrada no computador. Confira os itens listados com o responsável pelo repositório.',
      ...found,
    },
  };
}
