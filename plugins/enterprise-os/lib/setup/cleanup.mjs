import { spawnSync } from 'node:child_process';
import {
  chmodSync, closeSync, cpSync, existsSync, lstatSync, mkdirSync, openSync,
  readFileSync, readSync, readlinkSync, readdirSync, realpathSync, renameSync, rmSync, statSync, symlinkSync,
} from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import * as zlib from 'node:zlib';
import { EosError } from '../git.mjs';
import { readJson, sha256, with_lock, writeJson, write_atomic } from '../store.mjs';
import { REASON_LABEL, render_cleanup_html } from './cleanup-report.mjs';
import { compare_semver } from './semver.mjs';

const COLLECTION_DATA = JSON.parse(readFileSync(new URL('./mattpocock-hashes.json', import.meta.url), 'utf8'));
const EOS_SKILL_DIR = new URL('../../skills/', import.meta.url);
const VALID_EOS_SKILLS = new Set(
  readdirSync(EOS_SKILL_DIR, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name),
);

const INTERFERENCE_REASONS = ['replaced', 'session_hook', 'duplicate_version', 'overlaps_eos'];
const COMPLEXITY_REASONS = ['disabled_installed', 'unused', 'broken', 'tool_not_installed', 'leftover', 'outdated_copy'];
const HOOK_EVENTS = new Set(['SessionStart', 'UserPromptSubmit', 'PreInvocation', 'PreToolUse', 'PostToolUse']);
const CODEX_FACTORY_MARKETS = new Set(['openai-bundled', 'openai-primary-runtime', 'openai-curated', 'openai-curated-remote']);

const SKILL_LOCATIONS = [
  { rel: '.claude/skills', tool: 'claude', disabled: false, measurable: true },
  { rel: '.claude/skills-off', tool: 'claude', disabled: true, measurable: true },
  { rel: '.agents/skills', tool: 'shared', disabled: false, measurable: true },
  { rel: '.codex/skills', tool: 'codex', disabled: false, measurable: true },
  { rel: '.cursor/skills', tool: 'cursor', disabled: false, measurable: false },
  { rel: '.gemini/skills', tool: 'antigravity', disabled: false, measurable: false },
  { rel: '.config/opencode/skills', tool: 'opencode', disabled: false, measurable: false },
  { rel: '.kiro/skills', tool: 'kiro', disabled: false, measurable: false },
  { rel: '.clawdbot/skills', tool: 'clawdbot', disabled: false, measurable: false },
];

const present = file => { try { lstatSync(file); return true; } catch { return false; } };
const safe_entries = dir => { try { return readdirSync(dir, { withFileTypes: true }); } catch { return []; } };
const iso_day = ts => (ts && Number.isFinite(ts) ? new Date(ts).toISOString().slice(0, 10) : null);

function norm_content_hash(text) {
  return sha256(String(text).replace(/\r\n/g, '\n').trim()).slice(0, 24);
}

function parse_frontmatter(text) {
  const m = String(text).match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) return { meta: {}, body: String(text) };
  const meta = {};
  let current = null;
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
    if (kv) {
      current = kv[1];
      meta[current] = kv[2].trim().replace(/^['"]|['"]$/g, '');
    } else if (current && /^\s+/.test(line)) {
      const sub = line.trim().match(/^version:\s*(.+)$/);
      if (sub && current === 'metadata') meta.version = sub[1].trim().replace(/^['"]|['"]$/g, '');
      else meta[current] = `${meta[current]} ${line.trim()}`.trim();
    }
  }
  return { meta, body: m[2] };
}

function dir_stats(target) {
  try {
    const st = lstatSync(target);
    const tsOf = s => Math.min(s.birthtimeMs || s.mtimeMs, s.mtimeMs);
    if (st.isSymbolicLink() || st.isFile()) {
      return { size: st.size || 64, mtime: st.mtimeMs, birth: tsOf(st), files: 1 };
    }
    if (!st.isDirectory()) return { size: 0, mtime: st.mtimeMs, birth: tsOf(st), files: 0 };
    let size = 0;
    let files = 0;
    let oldest = tsOf(st);
    let newest = st.mtimeMs;
    const walk = dir => {
      for (const e of safe_entries(dir)) {
        const full = path.join(dir, e.name);
        try {
          const s = lstatSync(full);
          if (s.isDirectory() && !s.isSymbolicLink()) walk(full);
          else {
            size += s.size || 0;
            files += 1;
            const b = tsOf(s);
            if (b && b < oldest) oldest = b;
            if (s.mtimeMs > newest) newest = s.mtimeMs;
          }
        } catch {}
      }
    };
    walk(target);
    return { size: Math.max(size, 64), mtime: newest, birth: oldest, files };
  } catch {
    return { size: 0, mtime: 0, birth: 0, files: 0 };
  }
}

function is_pid_alive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === 'EPERM';
  }
}

function has_active_in_use_marker(dirPath) {
  if (!dirPath || !existsSync(dirPath)) return false;
  const checkDirect = d => {
    if (existsSync(path.join(d, '.lock')) || existsSync(path.join(d, '.inuse'))) return true;
    const inUseDir = path.join(d, '.in_use');
    if (!existsSync(inUseDir)) return false;
    const st = lstatSync(inUseDir, { throwIfNoEntry: false });
    if (!st) return false;
    if (st.isFile()) return true;
    if (st.isDirectory()) {
      for (const e of safe_entries(inUseDir)) {
        const m = e.name.match(/^(\d+)$/);
        if (m && is_pid_alive(Number(m[1]))) return true;
      }
    }
    return false;
  };
  if (checkDirect(dirPath)) return true;
  for (const sub of safe_entries(dirPath)) {
    if (sub.isDirectory() && !sub.name.startsWith('.') && checkDirect(path.join(dirPath, sub.name))) {
      return true;
    }
  }
  return false;
}

function is_protected_plugin_name(name) {
  return name === 'enterprise-os' || name === 'contexto-300k';
}

function is_protected_data_dir_name(name) {
  return (
    name === 'enterprise-os' ||
    name === 'contexto-300k' ||
    name.startsWith('enterprise-os-') ||
    name.startsWith('contexto-300k-')
  );
}

function is_within_home(targetPath, home) {
  const h = path.resolve(home);
  const t = path.resolve(targetPath);
  return t === h || t.startsWith(h + path.sep);
}

function backup_rel_path(targetPath, home) {
  const h = path.resolve(home);
  const t = path.resolve(targetPath);
  if (t === h || t.startsWith(h + path.sep)) {
    return path.join('home', path.relative(h, t));
  }
  return path.join('external', sha256(t).slice(0, 12), path.basename(t));
}

function detect_installed_tools(env, home) {
  if (env.EOS_SETUP_INSTALLED_TOOLS) {
    return new Set(env.EOS_SETUP_INSTALLED_TOOLS.split(',').map(s => s.trim()).filter(Boolean));
  }
  const pathDirs = (env.PATH || '').split(path.delimiter).filter(Boolean);
  const hasBin = bin => pathDirs.some(d => existsSync(path.join(d, bin)) || (process.platform === 'win32' && existsSync(path.join(d, bin + '.exe'))));
  const apps = env.EOS_SETUP_APPLICATIONS || '/Applications';
  const found = new Set();
  if (hasBin('claude') || existsSync(path.join(home, '.claude/plugins'))) found.add('claude');
  if (hasBin('codex') || existsSync(path.join(home, '.codex/config.toml')) || existsSync(path.join(home, '.codex/sessions'))) found.add('codex');
  if (hasBin('agy') || existsSync(path.join(home, '.gemini/config/plugins'))) found.add('antigravity');
  if (hasBin('cursor') || existsSync(path.join(apps, 'Cursor.app'))) found.add('cursor');
  if (hasBin('opencode') || existsSync(path.join(apps, 'OpenCode.app'))) found.add('opencode');
  if (hasBin('kiro') || existsSync(path.join(apps, 'Kiro.app'))) found.add('kiro');
  if (hasBin('clawdbot') || existsSync(path.join(apps, 'Clawdbot.app'))) found.add('clawdbot');
  found.add('shared');
  return found;
}

function run_tool_json(bin, args, env, cwd) {
  const pathDirs = (env.PATH || '').split(path.delimiter).filter(Boolean);
  const exe = pathDirs.map(d => path.join(d, bin)).find(existsSync);
  if (!exe) return null;
  try {
    const res = spawnSync(exe, args, { env, cwd, encoding: 'utf8', timeout: 8000 });
    if (res.status !== 0 || !res.stdout) return null;
    return JSON.parse(res.stdout);
  } catch {
    return null;
  }
}

function parse_codex_toml(content) {
  const marketplaces = {};
  const plugins = {};
  const projects = [];
  const skillConfigs = [];
  const lines = String(content || '').split(/\r?\n/);
  let section = null;
  let currentObj = null;

  for (let idx = 0; idx < lines.length; idx++) {
    const raw = lines[idx];
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const arrMatch = line.match(/^\[\[([^\]]+)\]\]$/);
    if (arrMatch) {
      if (arrMatch[1] === 'skills.config') {
        currentObj = { _line: idx + 1 };
        skillConfigs.push(currentObj);
        section = 'skills.config';
      } else {
        section = null;
        currentObj = null;
      }
      continue;
    }
    const secMatch = line.match(/^\[([^\]]+)\]$/);
    if (secMatch) {
      const s = secMatch[1];
      const mkt = s.match(/^marketplaces\.(?:"([^"]+)"|([A-Za-z0-9_-]+))$/);
      const plg = s.match(/^plugins\.(?:"([^"]+)"|([A-Za-z0-9_@-]+))$/);
      const prj = s.match(/^projects\."([^"]+)"$/);
      if (mkt) {
        const key = mkt[1] || mkt[2];
        currentObj = marketplaces[key] = { id: key, enabled: true };
        section = 'marketplace';
      } else if (plg) {
        const key = plg[1] || plg[2];
        currentObj = plugins[key] = { id: key, enabled: true };
        section = 'plugin';
      } else if (prj) {
        projects.push(prj[1]);
        section = null;
        currentObj = null;
      } else {
        section = null;
        currentObj = null;
      }
      continue;
    }
    if (currentObj) {
      const kv = line.match(/^([A-Za-z0-9_-]+)\s*=\s*(.+)$/);
      if (kv) {
        const k = kv[1];
        let v = kv[2].trim();
        if (v === 'true') v = true;
        else if (v === 'false') v = false;
        else v = v.replace(/^['"]|['"]$/g, '');
        currentObj[k] = v;
      }
    }
  }
  return { marketplaces, plugins, projects, skillConfigs };
}

const TAIL_SKILL_PATH_RE = /\/\.(?:codex|agents|claude|cursor|gemini)\/skills(?:-off)?\/([A-Za-z0-9_.-]+)\/SKILL\.md$/;
const TOOL_CALL_PREFIX_RE = /"(?:arguments|input|cmd)"\s*:\s*"|"command"\s*:\s*\[/;
const CATALOG_FALSE_POS_RE = /<path>[^<]{0,260}$|\(file:\s*[^)]{0,260}$/;
const SKILL_NEEDLE = Buffer.from('/SKILL.md');

function extract_tool_called_skills_from_buffer(buf, found) {
  let pos = 0;
  while ((pos = buf.indexOf(SKILL_NEEDLE, pos)) !== -1) {
    const end = pos + SKILL_NEEDLE.length;
    const tailWin = buf.subarray(Math.max(0, pos - 220), end).toString('utf8');
    const sm = tailWin.match(TAIL_SKILL_PATH_RE);
    if (sm) {
      const sk = sm[1];
      if (sk && sk !== '.system' && !sk.startsWith('eos') && !CATALOG_FALSE_POS_RE.test(tailWin)) {
        const prefixWin = buf.subarray(Math.max(0, pos - 4096), end).toString('utf8');
        if (TOOL_CALL_PREFIX_RE.test(prefixWin)) {
          found.add(sk);
        }
      }
    }
    pos = end;
  }
}

const RG_BATCH_TOOL_SKILL_RE = '"(?:arguments|input|cmd)"\\s*:\\s*"(?:[^"\\\\]|\\\\.){0,4096}/\\.(?:codex|agents|claude|cursor|gemini)/skills(?:-off)?/[A-Za-z0-9_.-]+/SKILL\\.md|"command"\\s*:\\s*\\[(?:[^\\]\\\\]|\\\\.){0,4096}/\\.(?:codex|agents|claude|cursor|gemini)/skills(?:-off)?/[A-Za-z0-9_.-]+/SKILL\\.md';

function find_rg_exe(env) {
  const isolatedTest = Boolean(env?.EOS_TEST_NETWORK_LOG || env?.EOS_SETUP_INSTALLED_TOOLS);
  const dirs = [
    ...(env?.PATH || (!isolatedTest ? process.env.PATH : '') || '').split(path.delimiter),
    ...(!isolatedTest ? ['/opt/homebrew/bin', '/usr/local/bin'] : []),
  ].filter(Boolean);
  for (const d of dirs) {
    const p = path.join(d, process.platform === 'win32' ? 'rg.exe' : 'rg');
    if (existsSync(p)) return p;
  }
  return null;
}

function run_rg_codex_batch(rgExe, targets) {
  if (!rgExe || !targets.length) return null;
  try {
    const res = spawnSync(
      rgExe,
      ['-z', '-o', '--null', '--no-line-number', '--with-filename', '--no-messages', '-g', '*.jsonl*', '-e', RG_BATCH_TOOL_SKILL_RE, ...targets],
      { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 45000 },
    );
    if (res.error) return null;
    const byFile = new Map();
    if (res.stdout) {
      for (const line of res.stdout.split('\n')) {
        if (!line) continue;
        const nulIdx = line.indexOf('\0');
        if (nulIdx <= 0) continue;
        const filePath = line.slice(0, nulIdx);
        const snippet = line.slice(nulIdx + 1);
        let found = byFile.get(filePath);
        if (!found) {
          found = new Set();
          byFile.set(filePath, found);
        }
        extract_tool_called_skills_from_buffer(Buffer.from(snippet, 'utf8'), found);
      }
    }
    return byFile;
  } catch {
    return null;
  }
}

function scan_codex_jsonl_stream(filePath, rgExe = null) {
  const found = new Set();
  if (filePath.endsWith('.jsonl.zst')) {
    let handledInMemory = false;
    if (typeof zlib.zstdDecompressSync === 'function') {
      try {
        const st = statSync(filePath);
        if (st.size <= 4 * 1024 * 1024) {
          const raw = zlib.zstdDecompressSync(readFileSync(filePath), { maxOutputLength: 64 * 1024 * 1024 });
          extract_tool_called_skills_from_buffer(raw, found);
          handledInMemory = true;
        }
      } catch {}
    }
    if (!handledInMemory && rgExe) {
      const batched = run_rg_codex_batch(rgExe, [filePath]);
      if (batched?.get(filePath)) {
        for (const sk of batched.get(filePath)) found.add(sk);
      }
    }
    return [...found];
  }

  const CHUNK = 512 * 1024;
  const OVERLAP = 4608;
  const buf = Buffer.allocUnsafe(CHUNK + OVERLAP);
  let carry = 0;
  let fd = null;
  try {
    fd = openSync(filePath, 'r');
    for (;;) {
      const bytesRead = readSync(fd, buf, carry, CHUNK, null);
      if (bytesRead <= 0) break;
      const total = carry + bytesRead;
      const slice = buf.subarray(0, total);
      extract_tool_called_skills_from_buffer(slice, found);
      if (total > OVERLAP) {
        buf.copy(buf, 0, total - OVERLAP, total);
        carry = OVERLAP;
      } else {
        carry = total;
      }
    }
  } catch {
    // Unreadable session file is safely ignored
  } finally {
    if (fd !== null) {
      try { closeSync(fd); } catch {}
    }
  }
  return [...found];
}

function read_usage_and_projects(home, eosHome, nowMs, env = process.env) {
  const claudeJson = readJson(path.join(home, '.claude.json'), {});
  const skillUsageRaw = claudeJson?.skillUsage && typeof claudeJson.skillUsage === 'object' ? claudeJson.skillUsage : {};
  const projects = new Set(Object.keys(claudeJson?.projects || {}));

  const codexTomlPath = path.join(home, '.codex/config.toml');
  const codexParsed = existsSync(codexTomlPath)
    ? parse_codex_toml(readFileSync(codexTomlPath, 'utf8'))
    : { marketplaces: {}, plugins: {}, projects: [], skillConfigs: [] };
  for (const p of codexParsed.projects) projects.add(p);

  // Saved conversation calls in ~/.claude/projects/*/*.jsonl (fast bounded scan for batch detection & workspace attribution)
  const savedCalls = new Map(); // skillOrAgent -> Map<workspace, { count, last }>
  const claudeProjectsDir = path.join(home, '.claude/projects');
  if (existsSync(claudeProjectsDir)) {
    for (const projEntry of safe_entries(claudeProjectsDir).slice(0, 60)) {
      if (!projEntry.isDirectory()) continue;
      const pdir = path.join(claudeProjectsDir, projEntry.name);
      for (const f of safe_entries(pdir).filter(x => x.name.endsWith('.jsonl')).slice(0, 25)) {
        try {
          const full = path.join(pdir, f.name);
          const st = statSync(full);
          if (st.size > 2 * 1024 * 1024) continue;
          const txt = readFileSync(full, 'utf8');
          for (const m of txt.matchAll(/"skill"\s*:\s*"([^"]+)"/g)) {
            const sk = m[1].split(':').pop();
            const ws = savedCalls.get('skill:' + sk) || new Map();
            const prev = ws.get(projEntry.name) || { count: 0, last: 0 };
            ws.set(projEntry.name, { count: prev.count + 1, last: Math.max(prev.last, st.mtimeMs) });
            savedCalls.set('skill:' + sk, ws);
          }
          for (const m of txt.matchAll(/"subagent_type"\s*:\s*"([^"]+)"/g)) {
            const ag = m[1];
            const ws = savedCalls.get('agent:' + ag) || new Map();
            const prev = ws.get(projEntry.name) || { count: 0, last: 0 };
            ws.set(projEntry.name, { count: prev.count + 1, last: Math.max(prev.last, st.mtimeMs) });
            savedCalls.set('agent:' + ag, ws);
          }
        } catch {}
      }
    }
  }

  // Batch detection (R30): 3+ skills with identical minute timestamp in skillUsage and no saved conversation
  const byMinute = new Map();
  for (const [sk, u] of Object.entries(skillUsageRaw)) {
    if (!u?.lastUsedAt) continue;
    const minuteKey = new Date(u.lastUsedAt).toISOString().slice(0, 16);
    const arr = byMinute.get(minuteKey) || [];
    arr.push(sk);
    byMinute.set(minuteKey, arr);
  }
  const batchSkills = new Map();
  for (const [minuteKey, sks] of byMinute.entries()) {
    const withoutSaved = sks.filter(sk => !savedCalls.has('skill:' + sk));
    if (withoutSaved.length >= 3) {
      for (const sk of withoutSaved) batchSkills.set(sk, { minute: minuteKey, peers: withoutSaved.filter(x => x !== sk) });
    }
  }

  // Scan Codex session transcripts (~/.codex/sessions & ~/.codex/archived_sessions) for REAL tool-call skill reads (ignoring <skills> system-prompt catalogs and audit sessions >= 5 distinct tool-read skills)
  const codexSkillSessions = new Map(); // skillName -> Map<sessionFile, timestampMs>
  const codexSessionSkillSets = new Map(); // sessionFile -> Set<skillName>
  const codexSessionsDirs = [path.join(home, '.codex/sessions'), path.join(home, '.codex/archived_sessions')];
  const hasCodexSessions = codexSessionsDirs.some(d => existsSync(d));
  const cutoffMs = Number.isFinite(nowMs) ? nowMs - 120 * 86400_000 : 0;

  const cachePath = eosHome ? path.join(eosHome, 'setup/codex-usage-cache.json') : null;
  const prevCache = cachePath ? readJson(cachePath, { version: 1, files: {} }) : { version: 1, files: {} };
  const prevFiles = prevCache?.version === 1 && prevCache?.files && typeof prevCache.files === 'object' ? prevCache.files : {};
  const nextCacheFiles = {};
  let cacheDirty = false;
  const rgExe = find_rg_exe(env);
  const existingCodexDirs = codexSessionsDirs.filter(d => existsSync(d));
  const candidateRecords = [];
  const dirtyRecords = [];

  const walkCodexJsonl = (dir, depth = 0) => {
    if (depth > 5 || !existsSync(dir)) return;
    for (const entry of safe_entries(dir)) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        // Prune ancient year folders (e.g. 2025 when cutoff is late 2026)
        if (/^\d{4}$/.test(entry.name) && cutoffMs > 0) {
          const yrEnd = Date.parse(`${entry.name}-12-31T23:59:59Z`);
          if (Number.isFinite(yrEnd) && yrEnd < cutoffMs) continue;
        }
        walkCodexJsonl(full, depth + 1);
      } else if (entry.isFile() && (entry.name.endsWith('.jsonl') || entry.name.endsWith('.jsonl.zst'))) {
        try {
          const dateMatch = entry.name.match(/(\d{4}-\d{2}-\d{2})/);
          const fileDateMs = dateMatch ? Date.parse(`${dateMatch[1]}T12:00:00Z`) : null;
          if (fileDateMs !== null && cutoffMs > 0 && fileDateMs < cutoffMs) continue;
          const st = statSync(full);
          const tsMs = fileDateMs ?? st.mtimeMs;
          if (cutoffMs > 0 && tsMs < cutoffMs && st.mtimeMs < cutoffMs) continue;

          const cached = prevFiles[full];
          if (cached && cached.size === st.size && Math.trunc(cached.mtimeMs) === Math.trunc(st.mtimeMs) && Array.isArray(cached.skills)) {
            candidateRecords.push({ full, size: st.size, mtimeMs: Math.trunc(st.mtimeMs), tsMs, skills: cached.skills });
          } else {
            const rec = { full, size: st.size, mtimeMs: Math.trunc(st.mtimeMs), tsMs, skills: null };
            candidateRecords.push(rec);
            dirtyRecords.push(rec);
            cacheDirty = true;
          }
        } catch {}
      }
    }
  };
  for (const d of existingCodexDirs) walkCodexJsonl(d);

  if (dirtyRecords.length > 0) {
    let batched = null;
    if (rgExe && dirtyRecords.length >= 4) {
      const targets = dirtyRecords.length <= 64 ? dirtyRecords.map(r => r.full) : existingCodexDirs;
      batched = run_rg_codex_batch(rgExe, targets);
    }
    for (const rec of dirtyRecords) {
      if (batched) {
        const hit = batched.get(rec.full);
        rec.skills = hit ? [...hit] : [];
      } else {
        rec.skills = scan_codex_jsonl_stream(rec.full, rgExe);
      }
    }
  }

  for (const rec of candidateRecords) {
    const skillsInFile = rec.skills || [];
    nextCacheFiles[rec.full] = { size: rec.size, mtimeMs: rec.mtimeMs, tsMs: rec.tsMs, skills: skillsInFile };
    if (skillsInFile.length > 0) {
      const sset = new Set(skillsInFile);
      codexSessionSkillSets.set(rec.full, sset);
      for (const sk of sset) {
        let fset = codexSkillSessions.get(sk);
        if (!fset) { fset = new Map(); codexSkillSessions.set(sk, fset); }
        fset.set(rec.full, Math.max(fset.get(rec.full) || 0, rec.tsMs));
      }
    }
  }

  if (cacheDirty && cachePath) {
    try {
      mkdirSync(path.dirname(cachePath), { recursive: true, mode: 0o700 });
      writeJson(cachePath, { version: 1, files: nextCacheFiles }, 0o600);
    } catch {}
  }

  const codexAuditSessions = new Set(
    [...codexSessionSkillSets.entries()].filter(([, sset]) => sset.size >= 8).map(([f]) => f),
  );
  const codexSkillUsage = new Map(); // skillName -> { count, lastUsedMs }
  for (const [sk, fmap] of codexSkillSessions.entries()) {
    let cnt = 0;
    let last = 0;
    for (const [f, ts] of fmap.entries()) {
      if (codexAuditSessions.has(f)) continue;
      cnt += 1;
      if (ts > last) last = ts;
    }
    if (cnt > 0) codexSkillUsage.set(sk, { count: cnt, lastUsedMs: last });
  }

  return {
    skillUsageRaw,
    savedCalls,
    batchSkills,
    codexSkillUsage,
    hasCodexSessions,
    projects: [...projects].filter(p => existsSync(p)),
    codexParsed,
  };
}

function scan_project_copies(projects, home) {
  const copies = new Map(); // `skill:name` or `agent:name` -> [{ root, rel, hash }]
  for (const root of projects) {
    if (path.resolve(root) === path.resolve(home)) continue;
    for (const rel of ['.claude/skills', '.agents/skills', '.codex/skills']) {
      const dir = path.join(root, rel);
      for (const e of safe_entries(dir)) {
        const skFile = path.join(dir, e.name, 'SKILL.md');
        if (!existsSync(skFile)) continue;
        try {
          const h = norm_content_hash(readFileSync(skFile, 'utf8'));
          const key = `skill:${e.name}`;
          const arr = copies.get(key) || [];
          arr.push({ root, project: path.basename(root), path: skFile, hash: h });
          copies.set(key, arr);
        } catch {}
      }
    }
    for (const [rel, ext] of [['.claude/agents', '.md'], ['.codex/agents', '.toml']]) {
      const dir = path.join(root, rel);
      for (const e of safe_entries(dir)) {
        if (!e.name.endsWith(ext)) continue;
        const agName = e.name.slice(0, -ext.length).replace(/_/g, '-');
        const full = path.join(dir, e.name);
        try {
          const h = norm_content_hash(readFileSync(full, 'utf8'));
          const key = `agent:${agName}`;
          const arr = copies.get(key) || [];
          arr.push({ root, project: path.basename(root), path: full, hash: h });
          copies.set(key, arr);
        } catch {}
      }
    }
  }
  return copies;
}

function inspect_plugin_dir(installPath) {
  if (!installPath || !existsSync(installPath)) return { skills: [], agents: [], hasSessionHook: false, hookEvents: [], manifestDescription: '' };
  const skills = [];
  const agents = [];
  const hookEvents = new Set();
  let manifestDescription = '';

  const walkSkills = base => {
    for (const rel of ['skills', 'plugins']) {
      const d = path.join(base, rel);
      if (!existsSync(d)) continue;
      if (rel === 'skills') {
        for (const e of safe_entries(d)) {
          const sk = path.join(d, e.name, 'SKILL.md');
          if (existsSync(sk)) {
            const txt = readFileSync(sk, 'utf8');
            const { meta } = parse_frontmatter(txt);
            skills.push({ name: e.name, path: sk, hash: norm_content_hash(txt), description: meta.description || '', version: meta.version || null });
          }
        }
      } else {
        for (const sub of safe_entries(d)) {
          if (sub.isDirectory()) walkSkills(path.join(d, sub.name));
        }
      }
    }
  };
  walkSkills(installPath);

  for (const rel of ['agents']) {
    const d = path.join(installPath, rel);
    for (const e of safe_entries(d)) {
      if (e.name.endsWith('.md') || e.name.endsWith('.toml')) agents.push(e.name.replace(/\.(md|toml)$/, ''));
    }
  }

  const hookCandidates = new Set(['hooks/hooks.json', 'hooks/brief.json', 'hooks.json', '.claude-plugin/plugin.json', '.codex-plugin/plugin.json', '.antigravity-plugin/plugin.json']);
  for (const mf of ['.claude-plugin/plugin.json', '.codex-plugin/plugin.json', '.antigravity-plugin/plugin.json']) {
    const full = path.join(installPath, mf);
    if (!existsSync(full)) continue;
    try {
      const parsed = JSON.parse(readFileSync(full, 'utf8'));
      if (!manifestDescription && typeof parsed?.description === 'string' && parsed.description.trim()) {
        manifestDescription = parsed.description.trim();
      }
      if (typeof parsed?.hooks === 'string' && parsed.hooks.trim()) {
        const resolvedHook = path.resolve(installPath, parsed.hooks.trim());
        const baseNorm = path.resolve(installPath);
        if (resolvedHook.startsWith(baseNorm + path.sep)) {
          hookCandidates.add(path.relative(baseNorm, resolvedHook));
        }
      }
    } catch {}
  }

  const hashParts = [];
  for (const hf of hookCandidates) {
    const full = path.join(installPath, hf);
    if (!existsSync(full)) continue;
    try {
      const raw = readFileSync(full, 'utf8');
      hashParts.push(`${hf}:${norm_content_hash(raw)}`);
      const parsed = JSON.parse(raw);
      const hooksRoot = parsed?.hooks && typeof parsed.hooks === 'object' ? parsed.hooks : parsed;
      for (const [k, v] of Object.entries(hooksRoot || {})) {
        if (HOOK_EVENTS.has(k) && Array.isArray(v) && v.length > 0) hookEvents.add(k);
        if (v && typeof v === 'object' && !Array.isArray(v)) {
          for (const [ek, ev] of Object.entries(v)) {
            if (HOOK_EVENTS.has(ek) && Array.isArray(ev) && ev.length > 0) hookEvents.add(ek);
          }
        }
      }
    } catch {}
  }
  for (const s of skills) hashParts.push(`skill:${s.name}:${s.hash}`);
  for (const a of agents) {
    for (const ext of ['.md', '.toml']) {
      const af = path.join(installPath, 'agents', a + ext);
      if (existsSync(af)) hashParts.push(`agent:${a}:${norm_content_hash(readFileSync(af, 'utf8'))}`);
    }
  }
  const st = dir_stats(installPath);
  const contentHash = sha256(`${hashParts.sort().join('|')}|${st.files}|${st.size}`).slice(0, 24);

  return { skills, agents, hasSessionHook: hookEvents.size > 0, hookEvents: [...hookEvents], contentHash, manifestDescription };
}

function classify_skill_origin(name, contentHash, lockEntry, marketplaceRepo) {
  const pub = COLLECTION_DATA.published[name];
  const fromMattLock = lockEntry && /mattpocock\/skills/i.test(`${lockEntry.source || ''} ${lockEntry.sourceUrl || ''}`);
  const fromMattMkt = marketplaceRepo && /mattpocock\/skills/i.test(marketplaceRepo);
  const matchesPublished = Boolean(
    pub && ((pub.hashes || []).includes(contentHash) || (pub.latest || []).includes(contentHash)),
  );
  const matchesLatest = Boolean(pub && (pub.latest || []).includes(contentHash));

  if ((fromMattLock || fromMattMkt) && !matchesPublished) {
    return {
      kind: 'modified_by_user',
      third_party: false,
      collection: null,
      outdated: false,
      source: 'mattpocock/skills (reescrita pela pessoa)',
      evidence: pub
        ? 'Registro aponta para mattpocock/skills, mas o hash do arquivo difere de todas as versões publicadas.'
        : 'Registro aponta para mattpocock/skills, mas esta skill não consta nas versões publicadas da coleção.',
    };
  }
  if (fromMattLock || fromMattMkt || matchesPublished) {
    const ev = [];
    if (fromMattLock) ev.push('registro em .skill-lock.json');
    if (fromMattMkt) ev.push(`loja ${marketplaceRepo}`);
    if (matchesPublished) ev.push(`conteúdo idêntico à versão publicada (${contentHash.slice(0, 12)})`);
    return {
      kind: 'collection',
      third_party: true,
      collection: 'mattpocock/skills',
      outdated: Boolean(matchesPublished && !matchesLatest),
      source: 'Coleção mattpocock/skills',
      evidence: ev.join(', '),
    };
  }
  if (lockEntry) {
    return {
      kind: 'lockfile',
      third_party: true,
      collection: lockEntry.source || lockEntry.sourceUrl || 'terceiros',
      outdated: false,
      source: `Instalador (${lockEntry.source || lockEntry.sourceUrl || 'terceiros'})`,
      evidence: 'Registro em ~/.agents/.skill-lock.json',
    };
  }
  if (marketplaceRepo) {
    return {
      kind: 'marketplace',
      third_party: true,
      collection: marketplaceRepo,
      outdated: false,
      source: `Loja ${marketplaceRepo}`,
      evidence: `Instalado via loja ${marketplaceRepo}`,
    };
  }
  if (COLLECTION_DATA.replacements[name]) {
    return {
      kind: 'unproven',
      third_party: false,
      collection: null,
      outdated: false,
      source: 'Pasta pessoal (origem não comprovada)',
      evidence: 'Nome coincide com o mapa de substituição, mas sem lockfile, loja nem hash publicado.',
    };
  }
  return {
    kind: 'user',
    third_party: false,
    collection: null,
    outdated: false,
    source: 'Pasta pessoal',
    evidence: 'Sem registro de instalador externo nem loja de terceiros.',
  };
}

function parse_judgments(rawJudgments) {
  const list = [];
  for (const raw of rawJudgments || []) {
    if (!raw) continue;
    let parsed;
    try {
      parsed = existsSync(raw) ? JSON.parse(readFileSync(raw, 'utf8')) : JSON.parse(raw);
    } catch {
      throw new EosError('invalid_judgment', 'Formato JSON inválido em --judge.');
    }
    for (const entry of Array.isArray(parsed) ? parsed : [parsed]) list.push(entry);
  }
  return list;
}

export function build_cleanup_plan(root, { env = process.env, rawJudgments = [], nowOverride = null } = {}) {
  const home = env.HOME || homedir();
  const eosHome = env.EOS_HOME || path.join(home, '.enterprise-os');
  const nowMs = Date.parse(nowOverride || env.EOS_SETUP_NOW || new Date().toISOString());
  const installedTools = detect_installed_tools(env, home);
  const {
    skillUsageRaw,
    savedCalls,
    batchSkills,
    codexSkillUsage,
    hasCodexSessions,
    projects,
    codexParsed,
  } = read_usage_and_projects(home, eosHome, nowMs, env);
  if (root && existsSync(root) && path.resolve(root) !== path.resolve(home) && !projects.includes(root)) {
    projects.push(root);
  }
  const projectCopies = scan_project_copies(projects, home);
  const lockPath = path.join(home, '.agents/.skill-lock.json');
  const skillLock = readJson(lockPath, { skills: {} })?.skills || {};
  const relHome = p => (is_within_home(p, home) ? '~/' + path.relative(path.resolve(home), path.resolve(p)).split(path.sep).join('/') : p);

  const items = [];
  const installedClaudeIds = new Set();
  const installedClaudeDataNames = new Set();
  const activeMarketplacesClaude = new Set();
  const installedCodexKeys = new Set();
  const activeMarketplacesCodex = new Set();

  // 1. Scan Claude Code plugins (global + project-scoped)
  const claudeCliList = installedTools.has('claude') ? run_tool_json('claude', ['plugin', 'list', '--json'], env, root || home) : null;
  const claudeInstalledJson = readJson(path.join(home, '.claude/plugins/installed_plugins.json'), { plugins: {} })?.plugins || {};
  const claudePluginMap = new Map();

  if (Array.isArray(claudeCliList)) {
    for (const p of claudeCliList) claudePluginMap.set(`${p.id}::${p.projectPath || p.scope || 'user'}`, p);
  }
  for (const [id, entries] of Object.entries(claudeInstalledJson)) {
    for (const entry of Array.isArray(entries) ? entries : []) {
      const key = `${id}::${entry.projectPath || entry.scope || 'user'}`;
      if (!claudePluginMap.has(key)) {
        claudePluginMap.set(key, { id, version: entry.version, scope: entry.scope || 'user', enabled: true, installPath: entry.installPath, installedAt: entry.installedAt });
      }
    }
  }
  for (const proj of projects) {
    if (path.resolve(proj) === path.resolve(home)) continue;
    const pset = readJson(path.join(proj, '.claude/settings.json'), null);
    if (pset?.enabledPlugins && typeof pset.enabledPlugins === 'object') {
      for (const [id, en] of Object.entries(pset.enabledPlugins)) {
        const hasAny = [...claudePluginMap.values()].some(x => x.id === id && (x.projectPath === proj || x.scope === 'project'));
        if (!hasAny) {
          claudePluginMap.set(`${id}::${proj}`, { id, version: 'unknown', scope: 'project', projectPath: proj, enabled: Boolean(en) });
        }
      }
    }
  }

  for (const p of claudePluginMap.values()) {
    const [plugName, mktName = 'unknown'] = String(p.id).split('@');
    installedClaudeIds.add(`${mktName}/${plugName}`);
    installedClaudeDataNames.add(`${plugName}-${mktName}`);
    installedClaudeDataNames.add(`${mktName}-${plugName}`);
    activeMarketplacesClaude.add(mktName);
    const isFactory = mktName === 'builtin' || p.scope === 'builtin';
    const isEos = plugName === 'enterprise-os';
    const isComplement = plugName === 'contexto-300k';
    const isProtected = isFactory || isEos || isComplement;
    const isSynced = mktName === 'synced' || p.scope === 'synced';
    const cacheGuess = p.installPath || (() => {
      const base = path.join(home, '.claude/plugins/cache', mktName, plugName);
      const vers = safe_entries(base).filter(e => e.isDirectory()).map(e => path.join(base, e.name));
      return vers.at(-1) || null;
    })();
    const inspected = inspect_plugin_dir(cacheGuess);
    const stats = cacheGuess ? dir_stats(cacheGuess) : { size: 512, birth: p.installedAt ? Date.parse(p.installedAt) : 0, mtime: 0 };
    const installedMs = p.installedAt ? Date.parse(p.installedAt) : (stats.birth || 0);

    // Aggregate usage across plugin's skills or plugin name
    let usageCount = 0;
    let lastUsedMs = 0;
    const candidateSkillNames = [plugName, ...inspected.skills.map(s => s.name)];
    for (const sn of candidateSkillNames) {
      const u = skillUsageRaw[sn];
      if (u && !batchSkills.has(sn)) {
        usageCount += u.usageCount || 0;
        if (u.lastUsedAt && u.lastUsedAt > lastUsedMs) lastUsedMs = u.lastUsedAt;
      }
      const sc = savedCalls.get('skill:' + sn);
      if (sc) for (const v of sc.values()) { usageCount += v.count; if (v.last > lastUsedMs) lastUsedMs = v.last; }
    }

    const primaryDataDir = path.join(home, '.claude/plugins/data', `${plugName}-${mktName}`);
    const altDataDir = path.join(home, '.claude/plugins/data', `${mktName}-${plugName}`);
    const dataDir = existsSync(primaryDataDir) ? primaryDataDir : existsSync(altDataDir) ? altDataDir : primaryDataDir;
    const accompanying = [];
    if (existsSync(dataDir)) accompanying.push(relHome(dataDir));

    const projectDir = (p.scope === 'project' || p.scope === 'local') && p.projectPath ? p.projectPath : null;
    const projectName = projectDir ? path.basename(projectDir) : null;
    const repoHint = `${p.repository || ''} ${mktName}`;
    const hasMeasurablePluginUsage = !isFactory && (inspected.skills.length > 0 || Boolean(skillUsageRaw[plugName]) || usageCount > 0);

    items.push({
      id: `plugin:claude:${p.id}${projectName ? ':' + projectName : ''}`,
      name: `${plugName}${p.version && p.version !== 'unknown' ? ' ' + p.version : ''}`,
      plugin_id: p.id,
      raw_name: plugName,
      version: p.version || null,
      marketplace: mktName,
      kind: 'plugin',
      tool: 'claude',
      location: cacheGuess ? relHome(cacheGuess) : `Claude Code (${p.id})`,
      abs_path: cacheGuess,
      data_path: existsSync(dataDir) ? dataDir : null,
      dependent_symlinks: [],
      content_hash: inspected.contentHash || sha256(`${p.id}:${p.version || ''}:${stats.size}`).slice(0, 24),
      scope: isFactory ? 'factory' : isSynced ? 'account' : projectName ? 'project' : 'global',
      project: projectName,
      project_path: projectDir,
      plugin_scope: p.scope || (projectDir ? 'project' : 'user'),
      project_warning: projectName ? `A remoção altera a configuração do projeto ${projectName}.` : null,
      enabled: p.enabled !== false,
      synced: isSynced,
      protected: isProtected,
      is_factory: isFactory,
      is_eos: isEos,
      size_bytes: stats.size + (existsSync(dataDir) ? dir_stats(dataDir).size : 0),
      installed_ms: installedMs,
      installed_at: iso_day(installedMs),
      origin: isFactory
        ? { kind: 'factory', third_party: false, source: 'Fábrica do Claude Code', evidence: 'Embutido na própria ferramenta (@builtin).' }
        : isEos
          ? { kind: 'eos', third_party: false, source: 'EnterpriseOS', evidence: 'Plugin principal do EnterpriseOS.' }
          : {
            kind: 'marketplace',
            third_party: !isComplement,
            collection: /mattpocock\/skills|mattpocock-skills/i.test(repoHint) ? 'mattpocock/skills' : mktName,
            source: isSynced ? 'Conta claude.ai (sincronizado)' : `Loja ${mktName}`,
            evidence: isSynced ? 'Sincronizado da conta claude.ai.' : `Instalado pela loja ${mktName}${p.repository ? ' (' + p.repository + ')' : ''}.`,
          },
      usage: {
        measurable: hasMeasurablePluginUsage,
        count: hasMeasurablePluginUsage ? usageCount : null,
        last_used_ms: lastUsedMs || null,
        last_used_at: iso_day(lastUsedMs),
        label: isFactory ? 'interno' : !hasMeasurablePluginUsage ? 'sem registro' : usageCount > 0 ? `${usageCount} uso(s)${lastUsedMs ? ', último em ' + iso_day(lastUsedMs) : ''}` : '0 usos registrados',
      },
      bundled_skills: inspected.skills,
      bundled_agents: inspected.agents,
      has_session_hook: inspected.hasSessionHook,
      hook_events: inspected.hookEvents,
      description: p.summary || inspected.manifestDescription || inspected.skills.map(s => s.description).filter(Boolean).join(' ') || `Plugin ${p.id}`,
      accompanying,
      compatible_skills_leaving: [],
      action: isSynced
        ? `Desligar localmente com claude plugin disable ${p.id} (remoção definitiva na conta claude.ai).`
        : `Desinstalar pelo comando oficial claude plugin uninstall ${p.id}.`,
      restore_hint: isSynced ? `claude plugin enable ${p.id}` : `claude plugin install ${p.id}`,
    });
  }

  // Claude marketplaces without installed plugins (R7 broken)
  const knownClaudeMkts = readJson(path.join(home, '.claude/plugins/known_marketplaces.json'), {});
  for (const [mktName, info] of Object.entries(knownClaudeMkts || {})) {
    if (['claude-plugins-official', 'enterprise-os', 'builtin', 'synced'].includes(mktName)) continue;
    if (!activeMarketplacesClaude.has(mktName)) {
      items.push({
        id: `marketplace:claude:${mktName}`,
        name: `Loja ${mktName}`,
        raw_name: mktName,
        kind: 'marketplace',
        tool: 'claude',
        location: '~/.claude/plugins/known_marketplaces.json',
        abs_path: path.join(home, '.claude/plugins/known_marketplaces.json'),
        scope: 'global',
        project: null,
        project_warning: null,
        enabled: true,
        protected: false,
        size_bytes: 256,
        installed_ms: 0,
        installed_at: null,
        origin: { kind: 'marketplace', third_party: true, source: `Loja ${mktName}`, evidence: `Registrada em known_marketplaces.json (${info?.source || mktName}) sem nenhum plugin instalado.` },
        usage: { measurable: false, count: null, last_used_at: null, label: 'sem registro' },
        empty_marketplace: true,
        description: `Loja de plugins ${mktName} sem nenhum plugin instalado.`,
        accompanying: [],
        compatible_skills_leaving: [],
        action: `Remover loja vazia com claude plugin marketplace remove ${mktName}.`,
        restore_hint: `claude plugin marketplace add ${info?.source || mktName}`,
      });
    }
  }

  // Claude leftover plugin caches & data (R7 leftover, R20 in-use check)
  for (const kindDir of ['cache', 'data']) {
    const base = path.join(home, '.claude/plugins', kindDir);
    for (const e1 of safe_entries(base)) {
      if (!e1.isDirectory()) continue;
      if (kindDir === 'cache') {
        for (const e2 of safe_entries(path.join(base, e1.name))) {
          if (!e2.isDirectory()) continue;
          const key = `${e1.name}/${e2.name}`;
          if (!installedClaudeIds.has(key) && !is_protected_plugin_name(e2.name)) {
            const full = path.join(base, e1.name, e2.name);
            const entriesInPlug = safe_entries(full);
            if (!entriesInPlug.length) continue;
            const st = dir_stats(full);
            const inUse = has_active_in_use_marker(full);
            items.push({
              id: `leftover:claude:cache:${e1.name}:${e2.name}`,
              name: `Cache órfão ${e2.name} (${e1.name})`,
              raw_name: e2.name,
              kind: 'plugin_data',
              tool: 'claude',
              location: relHome(full),
              abs_path: full,
              dependent_symlinks: [],
              content_hash: sha256(`${full}:${st.files}:${st.size}:${st.mtime}`).slice(0, 24),
              in_use: inUse,
              scope: 'global',
              project: null,
              project_warning: null,
              enabled: false,
              protected: false,
              is_leftover: true,
              size_bytes: st.size,
              installed_ms: st.birth,
              installed_at: iso_day(st.birth),
              origin: { kind: 'marketplace', third_party: true, source: `Sobra de plugin (${e1.name})`, evidence: 'Pasta em ~/.claude/plugins/cache de plugin não instalado.' },
              usage: { measurable: false, count: null, last_used_at: null, label: 'sem registro' },
              description: `Cache residual do plugin removido ${e2.name}.`,
              accompanying: [],
              compatible_skills_leaving: [],
              action: inUse ? 'Em uso por sessão aberta: sai quando as sessões fecharem.' : 'Mover cache residual para o backup datado do EnterpriseOS.',
              restore_hint: 'eos setup restore <backup>',
            });
          }
        }
      } else {
        const matchedInstalled = installedClaudeDataNames.has(e1.name);
        if (!matchedInstalled && !is_protected_data_dir_name(e1.name)) {
          const full = path.join(base, e1.name);
          const st = dir_stats(full);
          const inUse = has_active_in_use_marker(full);
          items.push({
            id: `leftover:claude:data:${e1.name}`,
            name: `Dados órfãos de plugin (${e1.name})`,
            raw_name: e1.name,
            kind: 'plugin_data',
            tool: 'claude',
            location: relHome(full),
            abs_path: full,
            dependent_symlinks: [],
            content_hash: sha256(`${full}:${st.files}:${st.size}:${st.mtime}`).slice(0, 24),
            in_use: inUse,
            scope: 'global',
            project: null,
            project_warning: null,
            enabled: false,
            protected: false,
            is_leftover: true,
            size_bytes: st.size,
            installed_ms: st.birth,
            installed_at: iso_day(st.birth),
            origin: { kind: 'marketplace', third_party: true, source: 'Dados residuais de plugin', evidence: 'Pasta em ~/.claude/plugins/data sem plugin instalado.' },
            usage: { measurable: false, count: null, last_used_at: null, label: 'sem registro' },
            description: `Dados residuais em disco do plugin removido ${e1.name}.`,
            accompanying: [],
            compatible_skills_leaving: [],
            action: inUse ? 'Em uso por sessão aberta: sai quando as sessões fecharem.' : 'Mover pasta residual para o backup datado do EnterpriseOS.',
            restore_hint: 'eos setup restore <backup>',
          });
        }
      }
    }
  }

  // 2. Scan Codex plugins, marketplaces, skillConfigs, and leftover data
  for (const [key, plg] of Object.entries(codexParsed.plugins)) {
    const [plugName, mktName = 'unknown'] = key.split('@');
    installedCodexKeys.add(`${mktName}/${plugName}`);
    installedCodexKeys.add(`${mktName}-${plugName}`);
    installedCodexKeys.add(`${plugName}-${mktName}`);
    activeMarketplacesCodex.add(mktName);
    const isFactory = CODEX_FACTORY_MARKETS.has(mktName);
    const isEos = plugName === 'enterprise-os';
    const isComplement = plugName === 'contexto-300k';
    const isProtected = isFactory || isEos || isComplement;
    const cacheBase = path.join(home, '.codex/plugins/cache', mktName, plugName);
    const latestDir = safe_entries(cacheBase).filter(e => e.isDirectory()).map(e => path.join(cacheBase, e.name)).at(-1) || null;
    const codexDataPrimary = path.join(home, '.codex/plugins/data', `${plugName}-${mktName}`);
    const codexDataAlt = path.join(home, '.codex/plugins/data', `${mktName}-${plugName}`);
    const codexDataDir = existsSync(codexDataPrimary) ? codexDataPrimary : existsSync(codexDataAlt) ? codexDataAlt : null;
    const inspected = inspect_plugin_dir(latestDir);
    const st = latestDir ? dir_stats(latestDir) : { size: 512, birth: 0 };
    const mktSource = codexParsed.marketplaces[mktName]?.source || mktName;
    const codexAccompanying = codexDataDir ? [relHome(codexDataDir)] : [];
    items.push({
      id: `plugin:codex:${key}`,
      name: `${plugName} (Codex)`,
      plugin_id: key,
      raw_name: plugName,
      version: latestDir ? path.basename(latestDir) : null,
      marketplace: mktName,
      kind: 'plugin',
      tool: 'codex',
      location: latestDir ? relHome(latestDir) : `~/.codex/config.toml (${key})`,
      abs_path: latestDir,
      data_path: codexDataDir,
      dependent_symlinks: [],
      content_hash: inspected.contentHash || sha256(`${key}:${st.size}`).slice(0, 24),
      scope: isFactory ? 'factory' : 'global',
      project: null,
      project_warning: null,
      enabled: plg.enabled !== false,
      protected: isProtected,
      is_factory: isFactory,
      is_eos: isEos,
      size_bytes: st.size + (codexDataDir ? dir_stats(codexDataDir).size : 0),
      installed_ms: st.birth,
      installed_at: iso_day(st.birth),
      origin: isFactory
        ? { kind: 'factory', third_party: false, source: 'Fábrica do Codex', evidence: `Catálogo interno ${mktName}.` }
        : isEos
          ? { kind: 'eos', third_party: false, source: 'EnterpriseOS', evidence: 'Plugin principal do EnterpriseOS.' }
          : {
            kind: 'marketplace',
            third_party: !isComplement,
            collection: /mattpocock\/skills|mattpocock-skills/i.test(mktSource) ? 'mattpocock/skills' : mktName,
            source: `Loja ${mktName}`,
            evidence: `Registrado em ~/.codex/config.toml (${mktSource}).`,
          },
      usage: { measurable: false, count: null, last_used_at: null, label: isFactory ? 'interno' : 'sem registro' },
      bundled_skills: inspected.skills,
      bundled_agents: inspected.agents,
      has_session_hook: inspected.hasSessionHook,
      hook_events: inspected.hookEvents,
      description: inspected.manifestDescription || inspected.skills.map(s => s.description).filter(Boolean).join(' ') || `Plugin Codex ${key}`,
      accompanying: codexAccompanying,
      compatible_skills_leaving: [],
      action: 'Remover entrada de ~/.codex/config.toml e mover cache ao backup datado.',
      restore_hint: `codex plugin marketplace add ${mktSource}`,
    });
  }

  for (const [mktName, mkt] of Object.entries(codexParsed.marketplaces)) {
    if (CODEX_FACTORY_MARKETS.has(mktName) || mktName === 'enterprise-os') continue;
    if (!activeMarketplacesCodex.has(mktName)) {
      items.push({
        id: `marketplace:codex:${mktName}`,
        name: `Loja Codex ${mktName}`,
        raw_name: mktName,
        kind: 'marketplace',
        tool: 'codex',
        location: '~/.codex/config.toml',
        abs_path: path.join(home, '.codex/config.toml'),
        scope: 'global',
        project: null,
        project_warning: null,
        enabled: true,
        protected: false,
        empty_marketplace: true,
        size_bytes: 256,
        installed_ms: 0,
        installed_at: null,
        origin: { kind: 'marketplace', third_party: true, source: `Loja ${mktName}`, evidence: 'Loja registrada em ~/.codex/config.toml sem plugin instalado.' },
        usage: { measurable: false, count: null, last_used_at: null, label: 'sem registro' },
        description: `Loja ${mktName} sem plugin instalado no Codex.`,
        accompanying: [],
        compatible_skills_leaving: [],
        action: 'Remover bloco [marketplaces.' + mktName + '] de ~/.codex/config.toml (com backup do arquivo).',
        restore_hint: 'eos setup restore <backup>',
      });
    }
  }

  for (const sc of codexParsed.skillConfigs) {
    if (sc.path && !existsSync(sc.path)) {
      items.push({
        id: `skill_config:codex:${sc._line}`,
        name: `Marcação órfã em config.toml (${sc.name || path.basename(path.dirname(sc.path))})`,
        raw_name: sc.name || path.basename(path.dirname(sc.path)),
        kind: 'skill_config',
        tool: 'codex',
        location: '~/.codex/config.toml',
        abs_path: path.join(home, '.codex/config.toml'),
        target_missing_path: sc.path,
        scope: 'global',
        project: null,
        project_warning: null,
        enabled: sc.enabled !== false,
        protected: false,
        is_broken: true,
        size_bytes: 128,
        installed_ms: 0,
        installed_at: null,
        origin: { kind: 'user', third_party: false, source: '~/.codex/config.toml', evidence: `Entrada [[skills.config]] aponta para arquivo inexistente: ${relHome(sc.path)}.` },
        usage: { measurable: false, count: null, last_used_at: null, label: 'sem registro' },
        description: 'Marcação [[skills.config]] apontando para pasta que não existe mais.',
        accompanying: [],
        compatible_skills_leaving: [],
        action: 'Remover entrada órfã de ~/.codex/config.toml guardando cópia no backup.',
        restore_hint: 'eos setup restore <backup>',
      });
    }
  }

  const codexCacheBase = path.join(home, '.codex/plugins/cache');
  for (const mktEntry of safe_entries(codexCacheBase)) {
    if (!mktEntry.isDirectory() || CODEX_FACTORY_MARKETS.has(mktEntry.name)) continue;
    for (const plugEntry of safe_entries(path.join(codexCacheBase, mktEntry.name))) {
      if (!plugEntry.isDirectory() || is_protected_plugin_name(plugEntry.name)) continue;
      const key = `${mktEntry.name}/${plugEntry.name}`;
      if (!installedCodexKeys.has(key)) {
        const full = path.join(codexCacheBase, mktEntry.name, plugEntry.name);
        if (!safe_entries(full).length) continue;
        const st = dir_stats(full);
        const inUse = has_active_in_use_marker(full);
        items.push({
          id: `leftover:codex:cache:${mktEntry.name}:${plugEntry.name}`,
          name: `Cache órfão no Codex ${plugEntry.name} (${mktEntry.name})`,
          raw_name: plugEntry.name,
          kind: 'plugin_data',
          tool: 'codex',
          location: relHome(full),
          abs_path: full,
          dependent_symlinks: [],
          content_hash: sha256(`${full}:${st.files}:${st.size}:${st.mtime}`).slice(0, 24),
          in_use: inUse,
          scope: 'global',
          project: null,
          project_warning: null,
          enabled: false,
          protected: false,
          is_leftover: true,
          size_bytes: st.size,
          installed_ms: st.birth,
          installed_at: iso_day(st.birth),
          origin: { kind: 'marketplace', third_party: true, source: `Cache residual no Codex (${mktEntry.name})`, evidence: 'Pasta em ~/.codex/plugins/cache de plugin removido.' },
          usage: { measurable: false, count: null, last_used_at: null, label: 'sem registro' },
          description: `Cache residual em ~/.codex/plugins/cache/${mktEntry.name}/${plugEntry.name}.`,
          accompanying: [],
          compatible_skills_leaving: [],
          action: inUse ? 'Em uso por sessão aberta: sai quando as sessões fecharem.' : 'Mover cache residual para o backup datado do EnterpriseOS.',
          restore_hint: 'eos setup restore <backup>',
        });
      }
    }
  }

  const codexDataBase = path.join(home, '.codex/plugins/data');
  for (const e of safe_entries(codexDataBase)) {
    if (!e.isDirectory()) continue;
    if (!installedCodexKeys.has(e.name) && !is_protected_data_dir_name(e.name)) {
      const full = path.join(codexDataBase, e.name);
      const st = dir_stats(full);
      const inUse = has_active_in_use_marker(full);
      items.push({
        id: `leftover:codex:data:${e.name}`,
        name: `Dados órfãos no Codex (${e.name})`,
        raw_name: e.name,
        kind: 'plugin_data',
        tool: 'codex',
        location: relHome(full),
        abs_path: full,
        dependent_symlinks: [],
        content_hash: sha256(`${full}:${st.files}:${st.size}:${st.mtime}`).slice(0, 24),
        in_use: inUse,
        scope: 'global',
        project: null,
        project_warning: null,
        enabled: false,
        protected: false,
        is_leftover: true,
        size_bytes: st.size,
        installed_ms: st.birth,
        installed_at: iso_day(st.birth),
        origin: { kind: 'marketplace', third_party: true, source: 'Dados residuais de plugin no Codex', evidence: 'Pasta em ~/.codex/plugins/data de plugin removido.' },
        usage: { measurable: false, count: null, last_used_at: null, label: 'sem registro' },
        description: `Dados residuais em ~/.codex/plugins/data/${e.name}.`,
        accompanying: [],
        compatible_skills_leaving: [],
        action: inUse ? 'Em uso por sessão aberta: sai quando as sessões fecharem.' : 'Mover dados residuais para o backup datado do EnterpriseOS.',
        restore_hint: 'eos setup restore <backup>',
      });
    }
  }

  // 3. Scan Antigravity plugins
  const agyCliList = installedTools.has('antigravity') ? run_tool_json('agy', ['plugin', 'list', '--json'], env, root || home) : null;
  const agyMap = new Map();
  if (Array.isArray(agyCliList)) for (const p of agyCliList) agyMap.set(p.name, p);
  const agyPluginsDir = path.join(home, '.gemini/config/plugins');
  for (const e of safe_entries(agyPluginsDir)) {
    if (!e.isDirectory() || agyMap.has(e.name)) continue;
    const pj = readJson(path.join(agyPluginsDir, e.name, '.antigravity-plugin/plugin.json'), {});
    agyMap.set(e.name, { name: e.name, enabled: true, version: pj?.version || 'unknown', path: path.join(agyPluginsDir, e.name) });
  }

  for (const p of agyMap.values()) {
    const pdir = p.path || path.join(agyPluginsDir, p.name);
    const isEos = p.name === 'enterprise-os';
    const inspected = inspect_plugin_dir(pdir);
    const st = existsSync(pdir) ? dir_stats(pdir) : { size: 512, birth: 0 };
    items.push({
      id: `plugin:antigravity:${p.name}`,
      name: `${p.name}${p.version && p.version !== 'unknown' ? ' ' + p.version : ''}`,
      plugin_id: p.name,
      raw_name: p.name,
      version: p.version || null,
      marketplace: p.source || 'antigravity',
      kind: 'plugin',
      tool: 'antigravity',
      location: existsSync(pdir) ? relHome(pdir) : `Antigravity (${p.name})`,
      abs_path: existsSync(pdir) ? pdir : null,
      dependent_symlinks: [],
      content_hash: inspected.contentHash || sha256(`${p.name}:${st.size}`).slice(0, 24),
      scope: 'global',
      project: null,
      project_warning: null,
      enabled: p.enabled !== false,
      protected: isEos,
      is_factory: false,
      is_eos: isEos,
      size_bytes: st.size,
      installed_ms: st.birth,
      installed_at: iso_day(st.birth),
      origin: isEos
        ? { kind: 'eos', third_party: false, source: 'EnterpriseOS', evidence: 'Plugin principal do EnterpriseOS no Antigravity.' }
        : { kind: 'marketplace', third_party: true, collection: p.source || 'antigravity', source: `Loja ${p.source || 'Antigravity'}`, evidence: 'Instalado no Antigravity.' },
      usage: { measurable: false, count: null, last_used_at: null, label: 'sem registro' },
      bundled_skills: inspected.skills,
      bundled_agents: inspected.agents,
      has_session_hook: inspected.hasSessionHook,
      hook_events: inspected.hookEvents,
      description: inspected.manifestDescription || inspected.skills.map(s => s.description).filter(Boolean).join(' ') || `Plugin Antigravity ${p.name}`,
      accompanying: [],
      compatible_skills_leaving: [],
      action: `Desinstalar pelo comando oficial agy plugin uninstall ${p.name}.`,
      restore_hint: `agy plugin install ${p.name}`,
    });
  }

  // 4. Archived skill leftovers in ~/.local/share/agent-skills/*/*
  const archivedBase = path.join(home, '.local/share/agent-skills');
  for (const col of safe_entries(archivedBase)) {
    if (!col.isDirectory()) continue;
    for (const sk of safe_entries(path.join(archivedBase, col.name))) {
      const full = path.join(archivedBase, col.name, sk.name);
      const st = dir_stats(full);
      items.push({
        id: `leftover:archive:${col.name}:${sk.name}`,
        name: `${sk.name} (arquivada em ${col.name})`,
        raw_name: sk.name,
        kind: 'plugin_data',
        tool: 'shared',
        location: relHome(full),
        abs_path: full,
        dependent_symlinks: [],
        content_hash: sha256(`${full}:${st.files}:${st.size}:${st.mtime}`).slice(0, 24),
        scope: 'global',
        project: null,
        project_warning: null,
        enabled: false,
        protected: false,
        is_leftover: true,
        size_bytes: st.size,
        installed_ms: st.birth,
        installed_at: iso_day(st.birth),
        origin: { kind: 'collection', third_party: true, source: `Arquivo antigo (${col.name})`, evidence: 'Pasta em ~/.local/share/agent-skills que nenhuma ferramenta lê.' },
        usage: { measurable: false, count: null, last_used_at: null, label: 'sem registro' },
        description: `Cópia arquivada de ${sk.name} fora das pastas ativas.`,
        accompanying: [],
        compatible_skills_leaving: [],
        action: 'Mover pasta arquivada para o backup datado do EnterpriseOS.',
        restore_hint: 'eos setup restore <backup>',
      });
    }
  }

  // 5. Scan loose skills & symlinks across all tool skill folders
  const realSkillsByKey = new Map(); // realpath or disabled path -> aggregated skill entry
  const brokenSymlinks = [];
  const validSymlinks = []; // { linkPath, targetReal, tool, name, disabled }

  for (const loc of SKILL_LOCATIONS) {
    const base = path.join(home, loc.rel);
    if (!existsSync(base)) continue;
    const toolMissing = !installedTools.has(loc.tool);

    for (const entry of safe_entries(base)) {
      if (entry.name === '.DS_Store' || entry.name === '.trash' || entry.name === 'synced') continue;
      const full = path.join(base, entry.name);

      // Codex .system is factory protected
      if (loc.tool === 'codex' && entry.name === '.system') {
        const sysStats = dir_stats(full);
        const sysCount = safe_entries(full).filter(x => x.isDirectory()).length;
        items.push({
          id: 'skill:codex:.system',
          name: `Skills de fábrica do Codex (${sysCount})`,
          raw_name: '.system',
          kind: 'skill',
          tool: 'codex',
          location: relHome(full),
          abs_path: full,
          scope: 'factory',
          project: null,
          project_warning: null,
          enabled: true,
          protected: true,
          is_factory: true,
          factory_skill_count: sysCount,
          size_bytes: sysStats.size,
          installed_ms: sysStats.birth,
          installed_at: iso_day(sysStats.birth),
          origin: { kind: 'factory', third_party: false, source: 'Fábrica do Codex', evidence: 'Pasta interna ~/.codex/skills/.system.' },
          usage: { measurable: false, count: null, last_used_at: null, label: 'interno' },
          description: 'Skills internas distribuídas com o próprio Codex.',
          accompanying: [],
          compatible_skills_leaving: [],
          action: 'Mantido (protegido).',
          restore_hint: 'Parte interna do Codex.',
        });
        continue;
      }

      const lst = lstatSync(full);
      if (lst.isSymbolicLink()) {
        if (!existsSync(full)) {
          brokenSymlinks.push({ name: entry.name, tool: loc.tool, full, linkTarget: readlinkSync(full), size: 64 });
          continue;
        }
        const targetReal = realpathSync(full);
        if (toolMissing) {
          items.push({
            id: `symlink:${loc.tool}:${entry.name}`,
            name: `${entry.name} (atalho em ${loc.tool})`,
            raw_name: entry.name,
            kind: 'symlink',
            tool: loc.tool,
            location: relHome(full),
            abs_path: full,
            link_target: readlinkSync(full),
            scope: 'global',
            project: null,
            project_warning: null,
            enabled: !loc.disabled,
            protected: false,
            tool_missing: true,
            size_bytes: 64,
            installed_ms: lst.birthtimeMs || lst.mtimeMs,
            installed_at: iso_day(lst.birthtimeMs || lst.mtimeMs),
            origin: { kind: 'user', third_party: false, source: relHome(base), evidence: `Atalho em pasta da ferramenta ${loc.tool}, que não está instalada.` },
            usage: { measurable: false, count: null, last_used_at: null, label: 'sem registro' },
            description: `Atalho para ${entry.name} em ferramenta ausente (${loc.tool}).`,
            accompanying: [],
            compatible_skills_leaving: [],
            action: 'Mover atalho para o backup datado do EnterpriseOS.',
            restore_hint: 'eos setup restore <backup>',
          });
          continue;
        }
        // EnterpriseOS symlinks in Cursor/OpenCode/Gemini are protected
        if (VALID_EOS_SKILLS.has(entry.name) && /enterprise-os/.test(targetReal)) {
          validSymlinks.push({ linkPath: full, targetReal, tool: loc.tool, name: entry.name, disabled: loc.disabled, eos: true });
          continue;
        }
        validSymlinks.push({ linkPath: full, targetReal, tool: loc.tool, name: entry.name, disabled: loc.disabled, eos: false });
        continue;
      }

      const skFile = path.join(full, 'SKILL.md');
      if (!existsSync(skFile)) continue;
      const real = realpathSync(full);
      const txt = readFileSync(skFile, 'utf8');
      const contentHash = norm_content_hash(txt);
      const groupKey = loc.disabled
        ? `disabled:${full}`
        : `active:${entry.name}:${contentHash}:${toolMissing ? 'missing:' + loc.tool : 'installed'}`;
      let rec = realSkillsByKey.get(groupKey);
      if (!rec) {
        const { meta } = parse_frontmatter(txt);
        const st = dir_stats(full);
        rec = {
          name: entry.name,
          version: meta.version || null,
          description: meta.description || `Skill ${entry.name}`,
          contentHash,
          disabled: loc.disabled,
          toolMissing,
          primaryTool: loc.tool,
          measurable: loc.measurable,
          places: [],
          realDirs: new Set(),
          size_bytes: 0,
          installed_ms: st.birth,
          mtime_ms: st.mtime,
        };
        realSkillsByKey.set(groupKey, rec);
      }
      const st = dir_stats(full);
      rec.places.push({ path: full, rel: relHome(full), tool: loc.tool, link: false, disabled: loc.disabled });
      rec.realDirs.add(real);
      rec.size_bytes += st.size;
      if (loc.measurable) rec.measurable = true;
      if (!toolMissing) rec.toolMissing = false;
      if (st.birth && (!rec.installed_ms || st.birth < rec.installed_ms)) rec.installed_ms = st.birth;
      if (st.mtime && (!rec.mtime_ms || st.mtime > rec.mtime_ms)) rec.mtime_ms = st.mtime;
    }
  }

  for (const br of brokenSymlinks) {
    items.push({
      id: `broken_link:${br.tool}:${br.name}:${sha256(br.full).slice(0, 8)}`,
      name: `Atalho quebrado ${br.name}`,
      raw_name: br.name,
      kind: 'symlink',
      tool: br.tool,
      location: relHome(br.full),
      abs_path: br.full,
      link_target: br.linkTarget,
      content_hash: sha256(`${br.full}:${br.linkTarget}`).slice(0, 24),
      scope: 'global',
      project: null,
      project_warning: null,
      enabled: false,
      protected: false,
      is_broken: true,
      size_bytes: br.size,
      installed_ms: 0,
      installed_at: null,
      origin: { kind: 'user', third_party: false, source: relHome(path.dirname(br.full)), evidence: `Aponta para destino inexistente: ${br.linkTarget}.` },
      usage: { measurable: false, count: null, last_used_at: null, label: 'sem registro' },
      description: `Atalho simbólico quebrado em ${relHome(br.full)}.`,
      accompanying: [],
      compatible_skills_leaving: [],
      action: 'Mover atalho quebrado para o backup datado do EnterpriseOS.',
      restore_hint: 'eos setup restore <backup>',
    });
  }

  // Attach valid symlinks to their target real skills (or create standalone skill record if target lives outside scanned folders)
  const eosSymlinks = validSymlinks.filter(s => s.eos);
  if (eosSymlinks.length) {
    items.push({
      id: 'skill:eos:symlinks',
      name: `Atalhos das skills do EnterpriseOS (${new Set(eosSymlinks.map(s => s.name)).size})`,
      raw_name: 'eos',
      kind: 'skill',
      tool: 'shared',
      location: [...new Set(eosSymlinks.map(s => relHome(path.dirname(s.linkPath))))].join(', '),
      abs_path: null,
      scope: 'global',
      project: null,
      project_warning: null,
      enabled: true,
      protected: true,
      is_eos: true,
      eos_skill_count: new Set(eosSymlinks.map(s => s.name)).size,
      size_bytes: eosSymlinks.length * 64,
      installed_ms: 0,
      installed_at: null,
      origin: { kind: 'eos', third_party: false, source: 'EnterpriseOS', evidence: 'Atalhos oficiais para o catálogo instalado do EnterpriseOS.' },
      usage: { measurable: false, count: null, last_used_at: null, label: 'ativo' },
      description: 'Atalhos globais das skills do EnterpriseOS.',
      accompanying: [],
      compatible_skills_leaving: [],
      action: 'Mantido (protegido).',
      restore_hint: 'Reinstalado pelo EnterpriseOS.',
    });
  }

  for (const sym of validSymlinks.filter(s => !s.eos)) {
    const owner = [...realSkillsByKey.values()].find(r => r.realDirs.has(sym.targetReal));
    if (owner) {
      owner.places.push({ path: sym.linkPath, rel: relHome(sym.linkPath), tool: sym.tool, link: true, linkTarget: readlinkSync(sym.linkPath), disabled: sym.disabled });
      if (sym.tool === 'claude' || sym.tool === 'codex' || sym.tool === 'shared') owner.measurable = true;
      continue;
    }
    const owningPluginItem = items.find(it =>
      (it.kind === 'plugin' || it.kind === 'plugin_data') &&
      it.abs_path &&
      (sym.targetReal === it.abs_path || sym.targetReal.startsWith(it.abs_path + path.sep)),
    );
    if (owningPluginItem) {
      owningPluginItem.dependent_symlinks = owningPluginItem.dependent_symlinks || [];
      owningPluginItem.dependent_symlinks.push(sym.linkPath);
      owningPluginItem.accompanying = owningPluginItem.accompanying || [];
      owningPluginItem.accompanying.push(`${relHome(sym.linkPath)} (atalho)`);
      continue;
    }
    if (existsSync(path.join(sym.targetReal, 'SKILL.md'))) {
      const skFile = path.join(sym.targetReal, 'SKILL.md');
      const txt = readFileSync(skFile, 'utf8');
      const { meta } = parse_frontmatter(txt);
      const st = dir_stats(sym.targetReal);
      realSkillsByKey.set(`sym:${sym.linkPath}`, {
        name: sym.name,
        version: meta.version || null,
        description: meta.description || `Skill ${sym.name}`,
        contentHash: norm_content_hash(txt),
        disabled: sym.disabled,
        toolMissing: false,
        primaryTool: sym.tool,
        measurable: sym.tool === 'claude' || sym.tool === 'codex' || sym.tool === 'shared',
        places: [{ path: sym.linkPath, rel: relHome(sym.linkPath), tool: sym.tool, link: true, linkTarget: readlinkSync(sym.linkPath), disabled: sym.disabled }],
        realDirs: new Set([sym.targetReal]),
        size_bytes: 64,
        installed_ms: st.birth,
      });
    }
  }

  // Convert loose skills into items
  const allActiveSkillRecords = [...realSkillsByKey.values()].filter(r => !r.disabled && !r.toolMissing);
  const allActiveSkillNames = new Set(allActiveSkillRecords.map(r => r.name));
  for (const [gkey, rec] of realSkillsByKey.entries()) {
    const isEosSkill = VALID_EOS_SKILLS.has(rec.name);
    const lockEntry = skillLock[rec.name] || null;
    const origin = isEosSkill
      ? { kind: 'eos', third_party: false, source: 'EnterpriseOS', evidence: 'Skill nativa do EnterpriseOS.' }
      : classify_skill_origin(rec.name, rec.contentHash, lockEntry, null);

    const lockMs = lockEntry?.installedAt ? Date.parse(lockEntry.installedAt) : 0;
    const installedMs = origin.kind === 'modified_by_user'
      ? (rec.mtime_ms || rec.installed_ms || lockMs || 0)
      : (lockMs || rec.installed_ms || 0);

    // Usage calculation with R2, R8, R30 rules: Claude (.claude + .agents), Codex sessions, project-collision exclusion, batch filter
    const pCopies = projectCopies.get(`skill:${rec.name}`) || [];
    const inClaudeOrShared = rec.places.some(p => p.tool === 'claude' || p.tool === 'shared');
    const inCodexOrShared = rec.places.some(p => p.tool === 'codex' || p.tool === 'shared');
    const claudeMeasurable = inClaudeOrShared && installedTools.has('claude');
    const codexMeasurable = inCodexOrShared && hasCodexSessions;
    const isMeasurable = !rec.toolMissing && (claudeMeasurable || codexMeasurable);

    const rawU = skillUsageRaw[rec.name];
    const batch = batchSkills.get(rec.name);
    const saved = savedCalls.get(`skill:${rec.name}`);
    const codexU = codexSkillUsage.get(rec.name);
    let count = 0;
    let lastUsedMs = 0;
    const usageLines = [];

    if (claudeMeasurable && rawU?.usageCount) {
      if (batch) {
        usageLines.push(`Claude Code: contador marca ${rawU.usageCount} uso(s) em ${batch.minute} no mesmo minuto de outras ${batch.peers.length} skills sem conversa guardada (teste em lote ignorado).`);
      } else if (saved && pCopies.length > 0) {
        let nonColliding = 0;
        let nonCollidingLast = 0;
        let collidingTotal = 0;
        const keptWs = [];
        for (const [ws, v] of saved.entries()) {
          const collides = pCopies.some(c => ws.includes(c.project));
          if (collides) collidingTotal += v.count;
          else {
            nonColliding += v.count;
            if (v.last > nonCollidingLast) nonCollidingLast = v.last;
            keptWs.push(`${ws} (${v.count})`);
          }
        }
        if (nonColliding > 0) {
          count += nonColliding;
          lastUsedMs = Math.max(lastUsedMs, nonCollidingLast || rawU.lastUsedAt || 0);
          usageLines.push(`Claude Code: ${nonColliding} uso(s) fora de projetos com cópia local, último em ${iso_day(lastUsedMs)} · Pastas: ${keptWs.join(', ')}.`);
        } else if (collidingTotal > 0) {
          usageLines.push(`Claude Code: ${collidingTotal} uso(s) registrados ocorreram em projeto com cópia local (${pCopies.map(c => c.project).join(', ')}) e não contam para o item global.`);
        } else {
          count += rawU.usageCount;
          lastUsedMs = Math.max(lastUsedMs, rawU.lastUsedAt || 0);
          usageLines.push(`Claude Code: ${rawU.usageCount} uso(s), último em ${iso_day(lastUsedMs)}.`);
        }
      } else {
        count += rawU.usageCount;
        lastUsedMs = Math.max(lastUsedMs, rawU.lastUsedAt || 0);
        const wsList = saved ? [...saved.entries()].map(([w, v]) => `${w} (${v.count})`).join(', ') : null;
        usageLines.push(`Claude Code: ${rawU.usageCount} uso(s), último em ${iso_day(lastUsedMs)}${wsList ? ' · Pastas: ' + wsList : ''}.`);
      }
    } else if (!inClaudeOrShared && rawU?.usageCount && pCopies.length) {
      usageLines.push(`Claude Code: ${rawU.usageCount} uso(s) registrados pertencem à cópia de projeto (${pCopies.map(c => c.project).join(', ')}), não a esta cópia.`);
    }

    if (inCodexOrShared && codexU?.count) {
      count += codexU.count;
      if (codexU.lastUsedMs > lastUsedMs) lastUsedMs = codexU.lastUsedMs;
      usageLines.push(`Codex: ${codexU.count} sessão(ões) com leitura real da skill, última em ${iso_day(codexU.lastUsedMs)}.`);
    }

    if (!usageLines.length) {
      if (isMeasurable) usageLines.push('Claude Code / Codex: 0 usos registrados na cópia global.');
      else usageLines.push(`${rec.primaryTool}: a ferramenta não guarda contador de uso.`);
    }

    // R7 outdated_copy: requires ANOTHER active copy or enabled plugin with a different (newer / non-outdated) version!
    const hasNewerCopy = Boolean(origin.outdated) && (
      allActiveSkillRecords.some(other => {
        if (other === rec || other.name !== rec.name || other.contentHash === rec.contentHash) return false;
        const otherOrig = classify_skill_origin(other.name, other.contentHash, lockEntry, null);
        return !otherOrig.outdated;
      }) ||
      items.some(i => i.kind === 'plugin' && i.enabled !== false && (i.bundled_skills || []).some(s => s.name === rec.name && s.hash !== rec.contentHash))
    );

    const hasOtherActiveSameName = allActiveSkillRecords.some(other => other !== rec && other.name === rec.name);
    const dependentLinks = rec.places.filter(p => p.link).map(p => p.rel);
    const accompanying = [...dependentLinks];
    if (lockEntry && !rec.disabled && !hasOtherActiveSameName) accompanying.push(`~/.agents/.skill-lock.json (${rec.name})`);

    items.push({
      id: `skill:${rec.disabled ? 'off' : rec.primaryTool}:${rec.name}:${sha256(gkey).slice(0, 6)}`,
      name: rec.name,
      raw_name: rec.name,
      version: rec.version,
      kind: 'skill',
      tool: rec.primaryTool,
      location: rec.places.map(p => p.rel + (p.link ? ' (atalho)' : '')).join(', '),
      abs_paths: rec.places.map(p => ({ path: p.path, link: p.link, linkTarget: p.linkTarget || null })),
      lock_key: lockEntry && !rec.disabled && !hasOtherActiveSameName ? rec.name : null,
      scope: 'global',
      project: null,
      project_warning: null,
      enabled: !rec.disabled,
      protected: isEosSkill,
      is_eos: isEosSkill,
      tool_missing: rec.toolMissing,
      is_outdated_copy: hasNewerCopy,
      content_hash: rec.contentHash,
      project_copies: pCopies.map(c => ({ project: c.project, path: relHome(c.path), same: c.hash === rec.contentHash })),
      size_bytes: rec.size_bytes,
      weight_chars: rec.description.length,
      installed_ms: installedMs,
      installed_at: iso_day(installedMs),
      origin,
      usage: {
        measurable: isMeasurable,
        count: isMeasurable ? count : null,
        last_used_ms: lastUsedMs || null,
        last_used_at: iso_day(lastUsedMs),
        batch_ignored: Boolean(batch && count === 0),
        label: !isMeasurable ? 'sem registro' : count > 0 ? `${count} uso(s), último em ${iso_day(lastUsedMs)}` : batch ? 'apenas teste em lote (0 usos reais)' : '0 usos registrados',
        lines: usageLines,
      },
      description: rec.description,
      accompanying,
      compatible_skills_leaving: [],
      action: 'Mover pasta(s), atalhos dependentes e registro do instalador para o backup datado do EnterpriseOS.',
      restore_hint: 'eos setup restore <backup>',
    });
  }

  // 6. Orphaned .skill-lock.json entries (R7 broken)
  for (const [lockedName, info] of Object.entries(skillLock)) {
    const existsAnywhere = [...realSkillsByKey.values()].some(r => r.name === lockedName);
    if (!existsAnywhere) {
      items.push({
        id: `lock_entry:${lockedName}`,
        name: `Registro órfão ${lockedName} (.skill-lock.json)`,
        raw_name: lockedName,
        kind: 'lock_entry',
        tool: 'shared',
        location: '~/.agents/.skill-lock.json',
        abs_path: lockPath,
        lock_key: lockedName,
        scope: 'global',
        project: null,
        project_warning: null,
        enabled: false,
        protected: false,
        is_broken: true,
        size_bytes: 192,
        installed_ms: info?.installedAt ? Date.parse(info.installedAt) : 0,
        installed_at: info?.installedAt ? iso_day(Date.parse(info.installedAt)) : null,
        origin: { kind: 'lockfile', third_party: true, source: info?.source || 'skill-lock', evidence: 'Entrada em ~/.agents/.skill-lock.json cuja pasta não existe mais.' },
        usage: { measurable: false, count: null, last_used_at: null, label: 'sem registro' },
        description: `Registro órfão do instalador para ${lockedName}.`,
        accompanying: [],
        compatible_skills_leaving: [],
        action: 'Remover entrada órfã de ~/.agents/.skill-lock.json guardando cópia no backup.',
        restore_hint: 'eos setup restore <backup>',
      });
    }
  }

  // 7. Scan global user agents (~/.claude/agents/*.md and ~/.codex/agents/*.toml)
  const agentMap = new Map();
  for (const [rel, tool, ext] of [['.claude/agents', 'claude', '.md'], ['.codex/agents', 'codex', '.toml']]) {
    const base = path.join(home, rel);
    for (const e of safe_entries(base)) {
      if (!e.name.endsWith(ext)) continue;
      const full = path.join(base, e.name);
      const normName = e.name.slice(0, -ext.length).replace(/_/g, '-');
      const txt = readFileSync(full, 'utf8');
      const { meta, body } = parse_frontmatter(txt);
      const st = dir_stats(full);
      let rec = agentMap.get(normName);
      if (!rec) {
        rec = {
          name: normName,
          description: meta.description || `Agente ${normName}`,
          body: '',
          places: [],
          size_bytes: 0,
          installed_ms: st.birth,
          contentHash: norm_content_hash(txt),
        };
        agentMap.set(normName, rec);
      }
      rec.body += '\n' + body;
      rec.places.push({ path: full, rel: relHome(full), tool, link: lstatSync(full).isSymbolicLink() });
      rec.size_bytes += st.size;
      if (st.birth && st.birth < rec.installed_ms) rec.installed_ms = st.birth;
    }
  }

  for (const rec of agentMap.values()) {
    const pCopies = projectCopies.get(`agent:${rec.name}`) || [];
    const saved = savedCalls.get(`agent:${rec.name}`);
    let count = 0;
    let lastMs = 0;
    const usageLines = [];
    if (saved) {
      for (const [ws, v] of saved.entries()) {
        const collidesInWs = pCopies.some(c => ws.includes(c.project));
        if (!collidesInWs) {
          count += v.count;
          if (v.last > lastMs) lastMs = v.last;
        }
      }
    }
    if (count > 0) usageLines.push(`Claude Code: ${count} chamada(s), última em ${iso_day(lastMs)}.`);
    else usageLines.push('Claude Code: 0 chamadas registradas no agente global.');
    if (rec.places.some(p => p.tool === 'codex')) usageLines.push('Codex: a ferramenta não registra contador de chamadas de agente.');

    const referencedSkills = [...allActiveSkillNames].filter(sk => new RegExp(`(?<![\\w-])${sk.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`).test(rec.body));

    items.push({
      id: `agent:global:${rec.name}`,
      name: rec.name,
      raw_name: rec.name,
      kind: 'agent',
      tool: rec.places[0]?.tool || 'claude',
      location: rec.places.map(p => p.rel).join(' e '),
      abs_paths: rec.places.map(p => ({ path: p.path, link: p.link })),
      referenced_skills: referencedSkills,
      content_hash: rec.contentHash,
      project_copies: pCopies.map(c => ({ project: c.project, path: relHome(c.path), same: c.hash === rec.contentHash })),
      scope: 'global',
      project: null,
      project_warning: null,
      enabled: true,
      protected: false,
      size_bytes: rec.size_bytes,
      weight_chars: rec.description.length,
      installed_ms: rec.installed_ms,
      installed_at: iso_day(rec.installed_ms),
      origin: { kind: 'user', third_party: false, source: 'Agente instalado no perfil global', evidence: rec.places.map(p => p.rel).join(', ') },
      usage: {
        measurable: rec.places.some(p => p.tool === 'claude'),
        count,
        last_used_ms: lastMs || null,
        last_used_at: iso_day(lastMs),
        label: count > 0 ? `${count} chamada(s), última em ${iso_day(lastMs)}` : '0 chamadas registradas',
        lines: usageLines,
      },
      description: rec.description,
      accompanying: [],
      compatible_skills_leaving: [],
      action: 'Mover arquivo(s) do agente para o backup datado do EnterpriseOS.',
      restore_hint: 'eos setup restore <backup>',
    });
  }

  // 8. Detect duplicate_version across items visible to the same tool (R4)
  const visibleByToolAndName = new Map();
  for (const item of items) {
    if (item.protected || !item.enabled || (item.kind !== 'plugin' && item.kind !== 'skill')) continue;
    const names = [item.raw_name, ...(item.bundled_skills || []).map(s => s.name)];
    const tools = item.tool === 'shared' ? ['codex', 'claude'] : [item.tool];
    for (const t of tools) {
      for (const n of new Set(names)) {
        if (!n) continue;
        const k = `${t}::${n}`;
        const arr = visibleByToolAndName.get(k) || [];
        arr.push(item);
        visibleByToolAndName.set(k, arr);
      }
    }
  }
  const olderDuplicates = new Map(); // item.id -> newerItem.name
  for (const group of visibleByToolAndName.values()) {
    const uniq = [...new Map(group.map(x => [x.id, x])).values()];
    if (uniq.length < 2) continue;
    uniq.sort((a, b) => {
      if (a.version && b.version && a.version !== b.version) {
        const cmp = compare_semver(a.version, b.version);
        if (cmp !== 0) return cmp;
      }
      return (a.installed_ms || 0) - (b.installed_ms || 0);
    });
    const newest = uniq.at(-1);
    for (const older of uniq.slice(0, -1)) {
      const bothHaveVersion = Boolean(older.version && newest.version);
      const strictlyOlderSemver = bothHaveVersion && compare_semver(older.version, newest.version) < 0;
      const crossKindDuplicate = !bothHaveVersion && older.kind !== newest.kind && (older.installed_ms || 0) <= (newest.installed_ms || 0);
      if (strictlyOlderSemver || crossKindDuplicate) {
        olderDuplicates.set(older.id, `${newest.name} (${newest.location})`);
      }
    }
  }

  // 9. Validate and index agent judgments (R6)
  const judgments = parse_judgments(rawJudgments);
  const judgmentById = new Map();
  const byId = new Map(items.map(i => [i.id, i]));
  for (const j of judgments) {
    const target = byId.get(j?.id);
    if (!target) throw new EosError('invalid_judgment', `Item desconhecido em --judge: ${j?.id || '(vazio)'}.`);
    if (target.protected || !target.origin?.third_party) {
      throw new EosError('invalid_judgment', `Avaliação overlaps_eos só é permitida em itens de terceiros (${target.name}).`);
    }
    if (!VALID_EOS_SKILLS.has(j?.eos_skill)) {
      throw new EosError('invalid_judgment', `Skill do EnterpriseOS inválida em --judge: ${j?.eos_skill}.`);
    }
    const quote = String(j?.quote || '').trim();
    if (!quote || !String(target.description || '').includes(quote)) {
      throw new EosError('invalid_judgment', `A avaliação de ${target.name} precisa citar um trecho literal da descrição do próprio item.`);
    }
    judgmentById.set(target.id, { eos_skill: j.eos_skill, quote });
  }

  // 10. Compute verdicts for every item (R3–R11)
  for (const item of items) {
    if (item.protected) {
      item.verdict = 'compatible';
      item.reason = item.is_eos ? 'enterprise_os' : item.is_factory ? 'factory' : 'in_use';
      item.additional_reasons = [];
      item.justification = item.is_eos
        ? 'Parte do EnterpriseOS (protegido).'
        : item.is_factory
          ? 'Componente de fábrica da própria ferramenta (protegido).'
          : 'Plugin complementar protegido pela configuração.';
      item.agent_judgment = false;
      continue;
    }

    const applicable = []; // [{ verdict, reason, text, agent }]

    // Interference checks
    if (item.kind === 'skill' && item.origin?.collection === 'mattpocock/skills' && COLLECTION_DATA.replacements[item.raw_name]) {
      const rep = COLLECTION_DATA.replacements[item.raw_name];
      applicable.push({
        verdict: 'interference',
        reason: 'replaced',
        text: `Substituída por ${rep.eos_skill} (${rep.reason}) Origem comprovada: ${item.origin.evidence}.`,
      });
    }
    if (item.kind === 'plugin') {
      const provenMattCollection = item.origin?.collection === 'mattpocock/skills';
      const bundled = item.bundled_skills || [];
      const replacedBundled = [];
      const compatBundled = [];
      for (const bs of bundled) {
        const bOrigin = classify_skill_origin(bs.name, bs.hash, null, provenMattCollection ? 'mattpocock/skills' : item.marketplace);
        if (bOrigin.collection === 'mattpocock/skills' && COLLECTION_DATA.replacements[bs.name]) replacedBundled.push(bs.name);
        else compatBundled.push(bs.name);
      }
      if (replacedBundled.length > 0 || (provenMattCollection && bundled.length === 0)) {
        item.compatible_skills_leaving = compatBundled;
        applicable.push({
          verdict: 'interference',
          reason: 'replaced',
          text: replacedBundled.length
            ? `Contém skills substituídas pelo EnterpriseOS (${replacedBundled.slice(0, 6).join(', ')}). Evidência: ${item.origin.evidence}`
            : `Coleção mattpocock/skills substituída pelo EnterpriseOS. Evidência: ${item.origin.evidence}`,
        });
      }
      if (item.has_session_hook && item.origin?.third_party) {
        applicable.push({
          verdict: 'interference',
          reason: 'session_hook',
          text: `Plugin de terceiros que injeta script automático nos eventos: ${item.hook_events.join(', ')}.`,
        });
      }
    }
    if (olderDuplicates.has(item.id)) {
      applicable.push({
        verdict: 'interference',
        reason: 'duplicate_version',
        text: `Versão mais antiga duplicada na mesma ferramenta; permanece ${olderDuplicates.get(item.id)}.`,
      });
    }
    if (judgmentById.has(item.id)) {
      const j = judgmentById.get(item.id);
      applicable.push({
        verdict: 'interference',
        reason: 'overlaps_eos',
        agent: true,
        text: `Avaliação do agente: faz o mesmo trabalho de ${j.eos_skill} (trecho da descrição: "${j.quote}").`,
      });
    }

    // Complexity checks
    if (item.is_broken || item.empty_marketplace) {
      applicable.push({ verdict: 'unnecessary_complexity', reason: 'broken', text: item.origin.evidence });
    }
    if (item.tool_missing) {
      applicable.push({
        verdict: 'unnecessary_complexity',
        reason: 'tool_not_installed',
        text: `Pasta de skills da ferramenta ${item.tool}, que não está instalada neste computador.`,
      });
    }
    if (item.is_leftover) {
      applicable.push({ verdict: 'unnecessary_complexity', reason: 'leftover', text: item.origin.evidence });
    }
    if (item.is_outdated_copy) {
      applicable.push({
        verdict: 'unnecessary_complexity',
        reason: 'outdated_copy',
        text: `Cópia idêntica a uma versão antiga publicada (${item.origin.evidence}) quando já existe versão mais nova.`,
      });
    }
    if (item.enabled === false && !item.is_broken && !item.is_leftover) {
      applicable.push({
        verdict: 'unnecessary_complexity',
        reason: 'disabled_installed',
        text: `Item desligado, mas ainda instalado em ${item.location}.`,
      });
    }
    if (item.usage?.measurable) {
      const ageDays = item.installed_ms ? Math.floor((nowMs - item.installed_ms) / 86400_000) : 0;
      const unusedDays = item.usage.last_used_ms ? Math.floor((nowMs - item.usage.last_used_ms) / 86400_000) : null;
      if (item.origin?.third_party) {
        if ((item.usage.count === 0 && ageDays >= 30) || (unusedDays !== null && unusedDays >= 90)) {
          applicable.push({
            verdict: 'unnecessary_complexity',
            reason: 'unused',
            text: unusedDays !== null
              ? `Item de terceiros sem uso há ${unusedDays} dias (último uso em ${item.usage.last_used_at}).`
              : `Item de terceiros nunca usado e instalado há ${ageDays} dias.`,
          });
        }
      } else if (ageDays >= 90 && (unusedDays === null || unusedDays >= 90)) {
        applicable.push({
          verdict: 'unnecessary_complexity',
          reason: 'unused',
          text: unusedDays !== null
            ? `Item pessoal sem uso há ${unusedDays} dias (último uso em ${item.usage.last_used_at}).`
            : `Item pessoal instalado há ${ageDays} dias e sem uso nos últimos 90 dias.`,
        });
      }
    }

    if (applicable.length > 0) {
      const inter = applicable.filter(a => a.verdict === 'interference');
      const ordered = inter.length ? [...inter, ...applicable.filter(a => a.verdict !== 'interference')] : applicable;
      const primary = ordered[0];
      item.verdict = primary.verdict;
      item.reason = primary.reason;
      item.additional_reasons = [...new Set(ordered.slice(1).map(a => a.reason).filter(r => r !== primary.reason))];
      item.justification = primary.text;
      item.agent_judgment = Boolean(primary.agent);
      if (item.kind === 'plugin' && !item.compatible_skills_leaving?.length && (item.bundled_skills || []).length) {
        item.compatible_skills_leaving = item.bundled_skills.map(s => s.name);
      }
    } else {
      item.verdict = 'compatible';
      item.additional_reasons = [];
      item.agent_judgment = false;
      if (item.origin?.kind === 'modified_by_user') {
        item.reason = 'modified_by_user';
        item.justification = `Mantido: alterado pela pessoa (${item.origin.evidence})`;
      } else if (item.origin?.kind === 'unproven') {
        item.reason = 'origin_unproven';
        item.justification = `Mantido: origem não comprovada (${item.origin.evidence})`;
      } else if (!item.usage?.measurable) {
        item.reason = 'no_usage_record';
        item.justification = 'Mantido: a ferramenta não registra contador de uso.';
      } else if ((item.usage?.count || 0) > 0) {
        item.reason = 'in_use';
        item.justification = `Mantido: em uso (${item.usage.label}).`;
      } else {
        item.reason = 'recent';
        item.justification = `Mantido: instalado há pouco tempo${item.installed_at ? ' (' + item.installed_at + ')' : ''}.`;
      }
    }
  }

  // 11. Build candidates_for_judgment (R6: third-party items without interference verdict)
  const candidates_for_judgment = items
    .filter(i => !i.protected && i.origin?.third_party && i.verdict !== 'interference' && (i.kind === 'skill' || i.kind === 'plugin'))
    .map(i => ({ id: i.id, name: i.name, kind: i.kind, tool: i.tool, description: i.description }));

  // 12. Build kept decision units for #ficou (R30–R33)
  const compatibleItems = items.filter(i => i.verdict === 'compatible');
  const keptAgents = compatibleItems.filter(i => i.kind === 'agent');
  const keptSkillsByNameList = new Map();
  for (const sk of compatibleItems.filter(i => i.kind === 'skill' && !i.protected)) {
    const arr = keptSkillsByNameList.get(sk.raw_name) || [];
    arr.push(sk);
    keptSkillsByNameList.set(sk.raw_name, arr);
  }

  // Co-installed packages: agents referencing kept skills (or impeccable + impeccable-* agents)
  const claimedSkills = new Set();
  const claimedAgents = new Set();
  const shared_skill_owners = {};
  const shared_skill_paths = {};
  const kept_units = [];

  // Impeccable package detection (aggregating all compatible multi-host copies of impeccable, e.g. ~/.claude/skills + ~/.agents/skills)
  const impSkills = keptSkillsByNameList.get('impeccable') || [];
  const impSkill = impSkills[0] || null;
  const impAgents = keptAgents.filter(a => a.raw_name.startsWith('impeccable-'));
  if (impSkill && impAgents.length) {
    claimedSkills.add('impeccable');
    for (const a of impAgents) claimedAgents.add(a.id);
    const paths = [
      ...impSkills.flatMap(s => (s.abs_paths || []).map(p => relHome(p.path))),
      ...impAgents.flatMap(a => (a.abs_paths || []).map(p => relHome(p.path))),
    ];
    const allImpProjectCopies = [...new Map(impSkills.flatMap(s => s.project_copies || []).map(c => [c.path, c])).values()];
    kept_units.push({
      id: impSkill.id,
      member_ids: [...impSkills.map(s => s.id), ...impAgents.map(a => a.id)],
      group: 'packages',
      kind_label: 'Skill e agentes',
      name: impSkill.name + (impSkill.version ? ' ' + impSkill.version : ''),
      where: `${impSkills.map(s => s.location).join(', ')} · ${impAgents.length} agentes auxiliares`,
      scope: 'global',
      project: null,
      collide: allImpProjectCopies.length > 0,
      places: [
        ...impSkills.flatMap(s => (s.abs_paths || []).map(p => `Global: ${relHome(p.path)}${p.link ? ' (atalho)' : ''}`)),
        ...impAgents.flatMap(a => (a.abs_paths || []).map(p => `Global (agente): ${relHome(p.path)}`)),
      ],
      projects_note: allImpProjectCopies.length
        ? `Existe cópia em projeto: ${allImpProjectCopies.map(c => `${c.project} (${c.same ? 'conteúdo igual' : 'conteúdo diferente'}; o projeto usa a cópia local)`).join(', ')}.`
        : 'Nenhuma cópia com este nome em pastas de projeto.',
      description: impSkill.description,
      origin_text: `${impSkill.origin.source} — ${impSkill.origin.evidence}`,
      stayed_reason: impSkill.justification,
      usage_lines: [...new Set([...impSkills.flatMap(s => s.usage.lines || []), ...impAgents.flatMap(a => a.usage.lines || [])])],
      weight_chars: impSkills.reduce((s, k) => s + (k.weight_chars || 0), 0) + impAgents.reduce((s, a) => s + (a.weight_chars || 0), 0),
      size_bytes: impSkills.reduce((s, k) => s + k.size_bytes, 0) + impAgents.reduce((s, a) => s + a.size_bytes, 0),
      count_label: `${impSkills.length === 1 ? '1 skill' : `1 skill (${impSkills.length} pastas)`} e ${impAgents.length} agentes`,
      rec: 'keep',
      why: impSkills.some(s => s.reason === 'in_use') ? (impSkills.find(s => s.reason === 'in_use').usage.label) : 'Pacote ativo',
      protected: false,
      parts: [
        ...impSkills.map(s => ({ name: `${s.name} (${s.location})`, kind: 'Skill', detail: `${s.description} (${s.usage.label})` })),
        ...impAgents.map(a => ({ name: a.name, kind: 'Agente', detail: `${a.description} (${a.usage.label})` })),
      ],
      needs: [],
      would_leave: paths,
      owned_skills: [],
      restore_hint: 'eos setup restore <backup>',
    });
  }

  // Other agents referencing co-installed global skills form package units (R30)
  for (const ag of keptAgents) {
    if (claimedAgents.has(ag.id)) continue;
    const coSkills = (ag.referenced_skills || []).flatMap(n => keptSkillsByNameList.get(n) || []);
    if (coSkills.length > 0) {
      claimedAgents.add(ag.id);
      for (const sk of coSkills) {
        claimedSkills.add(sk.raw_name);
        shared_skill_owners[sk.raw_name] = shared_skill_owners[sk.raw_name] || [];
        if (!shared_skill_owners[sk.raw_name].includes(ag.id)) shared_skill_owners[sk.raw_name].push(ag.id);
        const existingPaths = shared_skill_paths[sk.raw_name] || [];
        shared_skill_paths[sk.raw_name] = [...new Set([...existingPaths, ...(sk.abs_paths || []).map(p => relHome(p.path))])];
      }
      const agPaths = (ag.abs_paths || []).map(p => relHome(p.path));
      const pCopies = ag.project_copies || [];
      kept_units.push({
        id: ag.id,
        member_ids: [ag.id],
        group: 'packages',
        kind_label: 'Pacote (agente + skills)',
        name: ag.name,
        where: ag.location,
        scope: 'global',
        project: null,
        collide: pCopies.length > 0,
        places: [
          ...agPaths.map(p => `Global (agente): ${p}`),
          ...coSkills.flatMap(sk => (sk.abs_paths || []).map(p => `Global (skill ${sk.name}): ${relHome(p.path)}${p.link ? ' (atalho)' : ''}`)),
        ],
        projects_note: pCopies.length
          ? `Existe agente de mesmo nome em projeto: ${pCopies.map(c => `${c.project} (${c.same ? 'conteúdo igual' : 'conteúdo diferente'}; lá vale o agente do projeto)`).join(', ')}.`
          : 'Nenhuma cópia deste agente em pastas de projeto.',
        description: ag.description,
        origin_text: `${ag.origin.source} — ${ag.origin.evidence}`,
        stayed_reason: ag.justification,
        usage_lines: ag.usage.lines || [],
        weight_chars: (ag.weight_chars || 0) + coSkills.reduce((s, k) => s + (k.weight_chars || 0), 0),
        size_bytes: ag.size_bytes + coSkills.reduce((s, k) => s + k.size_bytes, 0),
        count_label: `1 agente e ${coSkills.length} skill(s)`,
        rec: (ag.usage.count || 0) > 0 || coSkills.some(s => (s.usage.count || 0) > 0) ? 'keep' : ag.usage.measurable ? 'keep' : 'decide',
        why: REASON_LABEL[ag.reason] || ag.justification,
        protected: false,
        parts: [
          { name: ag.name, kind: 'Agente', detail: `${ag.description} (${ag.usage.label})` },
          ...coSkills.map(sk => ({ name: sk.name, kind: 'Skill', detail: `${sk.description} (${sk.usage.label})` })),
        ],
        needs: keptAgents.filter(other => other.id !== ag.id && new RegExp(`(?<![\\w-])${other.raw_name}(?![\\w-])`).test(ag.description + ' ' + (ag.referenced_skills || []).join(' '))).map(o => o.id),
        would_leave: agPaths,
        owned_skills: coSkills.map(s => s.raw_name),
        restore_hint: 'eos setup restore <backup>',
      });
    }
  }

  // Remaining compatible items (individual skills, standalone agents, plugins, protected items)
  for (const item of compatibleItems) {
    if (item.kind === 'agent' && claimedAgents.has(item.id)) continue;
    if (item.kind === 'skill' && !item.protected && claimedSkills.has(item.raw_name)) continue;
    const pCopies = item.project_copies || [];
    const group = item.protected ? 'protected' : item.kind === 'plugin' ? 'plugins' : item.kind === 'agent' ? 'agents' : 'skills';
    const rec = item.protected
      ? 'fixed'
      : !item.usage?.measurable
        ? 'decide'
        : 'keep';
    const paths = item.abs_paths
      ? item.abs_paths.map(p => relHome(p.path))
      : item.abs_path
        ? [relHome(item.abs_path)]
        : [item.location];
    kept_units.push({
      id: item.id,
      member_ids: [item.id],
      group,
      kind_label: item.protected ? 'Protegido' : item.kind === 'plugin' ? 'Plugin' : item.kind === 'agent' ? 'Agente' : 'Skill',
      name: item.name,
      where: item.location,
      scope: item.scope,
      project: item.project,
      collide: pCopies.length > 0,
      places: paths.map(p => `${item.scope === 'project' && item.project ? 'Projeto ' + item.project : 'Global'}: ${p}`),
      projects_note: pCopies.length
        ? `Mesmo nome em projeto: ${pCopies.map(c => `${c.project} (${c.same ? 'conteúdo igual' : 'conteúdo diferente'}; o projeto usa a cópia local e esse uso não conta para o global)`).join(', ')}.`
        : item.kind === 'skill' || item.kind === 'agent'
          ? 'Nenhuma cópia com este nome em pastas de projeto.'
          : '',
      description: item.description,
      origin_text: `${item.origin?.source || 'Local'} — ${item.origin?.evidence || ''}`,
      stayed_reason: item.justification,
      usage_lines: item.usage?.lines || [item.usage?.label || 'sem registro'],
      weight_chars: item.weight_chars || 0,
      size_bytes: item.size_bytes,
      count_label: item.kind === 'plugin' ? '1 plugin' : item.kind === 'agent' ? '1 agente' : item.protected ? 'protegido' : '1 skill',
      rec,
      why: REASON_LABEL[item.reason] || item.justification,
      protected: Boolean(item.protected),
      parts: [],
      needs: [],
      would_leave: paths,
      owned_skills: [],
      restore_hint: item.restore_hint || 'eos setup restore <backup>',
    });
  }

  // Cross-unit dependency links (e.g. an agent/skill mentioning another kept unit by raw name)
  const unitById = new Map(kept_units.map(u => [u.id, u]));
  for (const ag of keptAgents) {
    const unit = unitById.get(ag.id);
    if (!unit) continue;
    const rawFile = (ag.abs_paths || [])[0]?.path;
    const bodyText = rawFile && existsSync(rawFile) ? readFileSync(rawFile, 'utf8') : '';
    for (const other of keptAgents) {
      if (other.id === ag.id || !unitById.has(other.id)) continue;
      if (new RegExp(`(?<![\\w-])${other.raw_name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`).test(bodyText)) {
        if (!unit.needs.includes(other.id)) unit.needs.push(other.id);
      }
    }
  }
  for (const u of kept_units) {
    u.needs_names = (u.needs || []).map(id => unitById.get(id)?.name).filter(Boolean);
    u.needed_by_names = kept_units.filter(v => (v.needs || []).includes(u.id)).map(v => v.name);
  }

  // 13. Compute whole-machine consolidated summary across ALL tools for the top dark hero card (R13, R29)
  const userPlugins = items.filter(i => i.kind === 'plugin' && !i.is_factory);
  const factoryPluginCount = items.filter(i => i.kind === 'plugin' && i.is_factory).length;
  const plBefore = userPlugins.length;
  const plRemoved = userPlugins.filter(i => i.verdict !== 'compatible').length;
  const plAfter = plBefore - plRemoved;
  const perToolPluginParts = ['claude', 'codex', 'antigravity'].map(t => {
    const allT = userPlugins.filter(p => p.tool === t);
    if (!allT.length) return null;
    const keptT = allT.filter(p => p.verdict === 'compatible').length;
    const label = t === 'claude' ? 'Claude Code' : t === 'codex' ? 'Codex' : 'Antigravity';
    return `${label} ${allT.length}→${keptT}`;
  }).filter(Boolean);

  const globalAgents = items.filter(i => i.kind === 'agent');
  const pluginAgentsRemoved = userPlugins.filter(p => p.verdict !== 'compatible').reduce((s, p) => s + (p.bundled_agents?.length || 0), 0);
  const pluginAgentsKept = userPlugins.filter(p => p.verdict === 'compatible').reduce((s, p) => s + (p.bundled_agents?.length || 0), 0);
  const agBefore = globalAgents.length + pluginAgentsRemoved + pluginAgentsKept;
  const agRemoved = globalAgents.filter(a => a.verdict !== 'compatible').length + pluginAgentsRemoved;
  const agAfter = agBefore - agRemoved;

  const looseUserSkills = items.filter(i => i.kind === 'skill' && !i.is_factory && !i.is_eos);
  const pluginSkillsRemoved = userPlugins.filter(p => p.verdict !== 'compatible').reduce((s, p) => s + (p.bundled_skills?.length || 0), 0);
  const pluginSkillsKept = userPlugins.filter(p => p.verdict === 'compatible').reduce((s, p) => s + (p.bundled_skills?.length || 0), 0);
  const skLooseBefore = looseUserSkills.length;
  const skLooseAfter = looseUserSkills.filter(s => s.verdict === 'compatible').length;
  const skPlugBefore = pluginSkillsRemoved + pluginSkillsKept;
  const skPlugAfter = pluginSkillsKept;
  const skBefore = skLooseBefore + skPlugBefore;
  const skAfter = skLooseAfter + skPlugAfter;
  const skRemoved = skBefore - skAfter;

  const mktBefore = activeMarketplacesClaude.size + activeMarketplacesCodex.size + items.filter(i => i.empty_marketplace).length;
  const mktRemoved = items.filter(i => i.empty_marketplace).length;
  const mktAfter = Math.max(0, mktBefore - mktRemoved);

  const brkCount = items.filter(i => i.kind === 'symlink' && i.is_broken).length;

  const pct = (rem, tot) => (tot > 0 ? Math.round((rem * 100) / tot) : 0);

  const summary = {
    plugins: {
      before: plBefore,
      after: plAfter,
      removed: plRemoved,
      reduction_pct: pct(plRemoved, plBefore),
      detail: `${perToolPluginParts.join(' · ') || 'Nenhum plugin instalado'}${factoryPluginCount ? ` (fora ${factoryPluginCount} de fábrica)` : ''}`,
    },
    agents: {
      before: agBefore,
      after: agAfter,
      removed: agRemoved,
      reduction_pct: pct(agRemoved, agBefore),
      detail: `Perfil global ${globalAgents.length}→${globalAgents.filter(a => a.verdict === 'compatible').length} · Em plugins ${pluginAgentsRemoved + pluginAgentsKept}→${pluginAgentsKept}`,
    },
    skills: {
      before: skBefore,
      after: skAfter,
      removed: skRemoved,
      reduction_pct: pct(skRemoved, skBefore),
      detail: `Soltas nas ferramentas ${skLooseBefore}→${skLooseAfter} (−${pct(skLooseBefore - skLooseAfter, skLooseBefore)}%) · Em plugins ${skPlugBefore}→${skPlugAfter} (−${pct(skPlugBefore - skPlugAfter, skPlugBefore)}%)`,
    },
    marketplaces: {
      before: mktBefore,
      after: mktAfter,
      removed: mktRemoved,
      reduction_pct: pct(mktRemoved, mktBefore),
    },
    broken_links: {
      before: brkCount,
      after: 0,
    },
  };

  const incompatible_items = items.filter(i => i.verdict !== 'compatible');
  const reasonCounts = {};
  for (const item of items) reasonCounts[item.reason] = (reasonCounts[item.reason] || 0) + 1;

  const sizes = {
    interference: items.filter(i => i.verdict === 'interference').reduce((s, i) => s + i.size_bytes, 0),
    unnecessary_complexity: items.filter(i => i.verdict === 'unnecessary_complexity').reduce((s, i) => s + i.size_bytes, 0),
    compatible: compatibleItems.reduce((s, i) => s + i.size_bytes, 0),
  };
  sizes.total_proposed = sizes.interference + sizes.unnecessary_complexity;

  const counts = {
    interference: items.filter(i => i.verdict === 'interference').length,
    unnecessary_complexity: items.filter(i => i.verdict === 'unnecessary_complexity').length,
    compatible: compatibleItems.length,
    reasons: reasonCounts,
  };

  const planFingerprintPayload = items.map(i => ({
    id: i.id,
    verdict: i.verdict,
    reason: i.reason,
    additional: i.additional_reasons,
    size: i.size_bytes,
    hash: i.content_hash || null,
    enabled: i.enabled,
  })).sort((a, b) => a.id.localeCompare(b.id));
  const plan_code = sha256(JSON.stringify(planFingerprintPayload));

  const pending_notes = [];
  for (const item of incompatible_items) {
    if (item.synced) pending_notes.push(`Plugin sincronizado ${item.plugin_id}: será desligado localmente; remova na conta claude.ai para parar de sincronizar.`);
    if (item.in_use) pending_notes.push(`${item.name}: em uso por outra sessão aberta; sai quando as sessões fecharem.`);
    if (item.project_warning) pending_notes.push(`${item.name}: ${item.project_warning}`);
  }

  return {
    home,
    eosHome,
    plan_code,
    counts,
    sizes,
    summary,
    items,
    incompatible_items,
    kept_units,
    shared_skill_owners,
    shared_skill_paths,
    candidates_for_judgment,
    pending_notes,
  };
}

function write_report_and_state(plan, { executed = false } = {}) {
  const reportDir = path.join(plan.eosHome, 'reports');
  const setupDir = path.join(plan.eosHome, 'setup');
  mkdirSync(reportDir, { recursive: true, mode: 0o700 });
  mkdirSync(setupDir, { recursive: true, mode: 0o700 });
  const reportFile = path.join(reportDir, 'cleanup.html');
  const html = render_cleanup_html({ ...plan, executed });
  write_atomic(reportFile, html, 0o600);
  try { chmodSync(reportFile, 0o600); } catch {}
  writeJson(path.join(setupDir, 'cleanup-last-preview.json'), {
    plan_code: plan.plan_code,
    generated_at: new Date().toISOString(),
    judgments: plan.raw_judgments || [],
  }, 0o600);
  return reportFile;
}

export function preview_cleanup(root, { env = process.env, rawJudgments = [], nowOverride = null } = {}) {
  const plan = build_cleanup_plan(root, { env, rawJudgments, nowOverride });
  plan.raw_judgments = rawJudgments;
  const report = write_report_and_state(plan, { executed: false });
  const hasIncompatible = plan.incompatible_items.length > 0;
  return {
    status: hasIncompatible ? 'preview' : 'nothing_to_clean',
    plan_code: plan.plan_code,
    report,
    total_proposed_bytes: plan.sizes.total_proposed,
    counts: plan.counts,
    sizes: plan.sizes,
    summary: plan.summary,
    items: plan.items.map(({ abs_path, abs_paths, data_path, bundled_skills, bundled_agents, ...pub }) => pub),
    candidates_for_judgment: plan.candidates_for_judgment,
  };
}

export function decline_cleanup(root, planCode, { env = process.env, nowOverride = null } = {}) {
  if (!planCode) throw new EosError('invalid_arguments', 'Informe o código do plano em --decline <código>.');
  const eosHome = env.EOS_HOME || path.join(env.HOME || homedir(), '.enterprise-os');
  mkdirSync(path.join(eosHome, 'setup'), { recursive: true, mode: 0o700 });
  return with_lock(path.join(eosHome, 'setup/cleanup.lock'), () => {
    const lastPreview = readJson(path.join(eosHome, 'setup/cleanup-last-preview.json'), {});
    const plan = build_cleanup_plan(root, { env, rawJudgments: lastPreview.judgments || [], nowOverride });
    if (plan.plan_code !== planCode) {
      throw new EosError('plan_changed', 'O conjunto de itens mudou desde a prévia. Rode eos setup cleanup --dry-run novamente.');
    }
    const file = path.join(eosHome, 'setup/cleanup-declined.json');
    writeJson(file, { plan_code: planCode, declined_at: new Date().toISOString() }, 0o600);
    return { status: 'declined', plan_code: planCode, declined_file: file };
  });
}

function prune_empty_plugin_cache_parents(cacheDir, home) {
  if (!cacheDir) return;
  const bases = [
    path.resolve(home, '.claude/plugins/cache'),
    path.resolve(home, '.codex/plugins/cache'),
  ];
  let cur = path.dirname(path.resolve(cacheDir));
  for (let depth = 0; depth < 2; depth++) {
    if (!bases.some(b => cur.startsWith(b + path.sep))) break;
    if (!existsSync(cur) || safe_entries(cur).length > 0) break;
    try { rmSync(cur, { recursive: false }); } catch { break; }
    cur = path.dirname(cur);
  }
}

function move_to_backup(srcPath, backupRoot, home, manifestItems, meta = {}) {
  if (!srcPath || !present(srcPath)) return null;
  const rel = backup_rel_path(srcPath, home);
  const dest = path.join(backupRoot, 'files', rel);
  mkdirSync(path.dirname(dest), { recursive: true, mode: 0o700 });
  const lst = lstatSync(srcPath);
  if (lst.isSymbolicLink()) {
    const linkTarget = readlinkSync(srcPath);
    rmSync(srcPath, { force: true });
    const entry = { kind: 'symlink', original_path: srcPath, link_target: linkTarget, ...meta };
    manifestItems.push(entry);
    return entry;
  }
  try {
    renameSync(srcPath, dest);
  } catch {
    cpSync(srcPath, dest, { recursive: true });
    rmSync(srcPath, { recursive: true, force: true });
  }
  const entry = { kind: lst.isDirectory() ? 'directory' : 'file', original_path: srcPath, backup_path: dest, ...meta };
  manifestItems.push(entry);
  return entry;
}

function copy_dir_to_backup_stage(srcPath, backupRoot, home) {
  if (!srcPath || !existsSync(srcPath)) return null;
  const rel = backup_rel_path(srcPath, home);
  const dest = path.join(backupRoot, 'files', rel);
  mkdirSync(path.dirname(dest), { recursive: true, mode: 0o700 });
  cpSync(srcPath, dest, { recursive: true });
  return { kind: lstatSync(srcPath).isDirectory() ? 'directory' : 'file', original_path: srcPath, backup_path: dest };
}

function backup_file_once(filePath, backupRoot, home, backedUpConfigs) {
  if (!existsSync(filePath) || backedUpConfigs.has(filePath)) return;
  const rel = backup_rel_path(filePath, home);
  const dest = path.join(backupRoot, 'configs', rel);
  mkdirSync(path.dirname(dest), { recursive: true, mode: 0o700 });
  cpSync(filePath, dest);
  backedUpConfigs.set(filePath, dest);
}

export function execute_cleanup(root, {
  planCode,
  exceptions = [],
  includes = [],
  env = process.env,
  nowOverride = null,
} = {}) {
  if (!planCode) throw new EosError('invalid_arguments', 'Informe --confirm <código-do-plano>.');
  const home = env.HOME || homedir();
  const eosHome = env.EOS_HOME || path.join(home, '.enterprise-os');
  mkdirSync(path.join(eosHome, 'setup'), { recursive: true, mode: 0o700 });

  return with_lock(path.join(eosHome, 'setup/cleanup.lock'), () => {
  const lastPreview = readJson(path.join(eosHome, 'setup/cleanup-last-preview.json'), {});
  const plan = build_cleanup_plan(root, { env, rawJudgments: lastPreview.judgments || [], nowOverride });

  if (plan.plan_code !== planCode) {
    throw new EosError('plan_changed', 'Algum item proposto mudou em disco desde a prévia. Nada foi alterado.', 'eos setup cleanup --dry-run');
  }

  const itemById = new Map(plan.items.map(i => [i.id, i]));
  const unitById = new Map(plan.kept_units.map(u => [u.id, u]));

  // Validate --include (R34) BEFORE touching anything!
  const includedItems = [];
  for (const incId of includes || []) {
    const unit = unitById.get(incId);
    const item = itemById.get(incId);
    const target = item || (unit ? itemById.get(unit.member_ids?.[0]) : null);
    if (!target && !unit) {
      throw new EosError('unknown_item', `Identificador desconhecido na confirmação: ${incId}. Nada foi alterado.`);
    }
    if ((target && target.protected) || (unit && unit.protected)) {
      throw new EosError('protected_item', `O item ${incId} é protegido por regra de segurança e não pode ser removido.`);
    }
    const members = unit?.member_ids ? unit.member_ids.map(mid => itemById.get(mid)).filter(Boolean) : [target];
    for (const m of members) {
      if (!includedItems.some(x => x.id === m.id)) {
        m.included_by_user = true;
        includedItems.push(m);
      }
    }
    // Shared skills owned exclusively by removed units
    for (const skName of unit?.owned_skills || []) {
      const owners = plan.shared_skill_owners[skName] || [];
      if (owners.every(o => (includes || []).includes(o))) {
        const skItem = plan.items.find(i => i.kind === 'skill' && i.raw_name === skName && i.verdict === 'compatible');
        if (skItem && !includedItems.some(x => x.id === skItem.id)) {
          skItem.included_by_user = true;
          includedItems.push(skItem);
        }
      }
    }
  }

  const excSet = new Set(exceptions || []);
  const isExcepted = item => excSet.has(item.id) || excSet.has(item.raw_name) || excSet.has(item.name) || excSet.has(item.reason);

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupId = `cleanup-${stamp}`;
  const backupRoot = path.join(eosHome, 'backups', backupId);
  mkdirSync(backupRoot, { recursive: true, mode: 0o700 });

  const manifestItems = [];
  const manifestPlugins = [];
  const backedUpConfigs = new Map();
  const keptByRequest = [];
  const skippedInUse = [];
  const failures = [];
  const removed = [];

  const incompatibleIdSet = new Set(plan.incompatible_items.map(i => i.id));
  const targets = [
    ...plan.incompatible_items,
    ...includedItems.filter(i => !incompatibleIdSet.has(i.id)),
  ];
  const brokenBeforeIds = new Set(plan.items.filter(i => i.kind === 'symlink' && i.is_broken).map(i => i.id));
  const lockKeysToRemove = new Set();
  const codexMarketplacesToRemove = new Set();
  const codexPluginsToRemove = new Set();
  const codexSkillLinesToRemove = new Set();
  const claudeMarketplacesToRemove = new Set();

  const runBin = (bin, args, cwd) => {
    const pathDirs = (env.PATH || '').split(path.delimiter).filter(Boolean);
    const exe = pathDirs.map(d => path.join(d, bin)).find(existsSync);
    if (!exe) return { status: 1, stderr: `${bin} not found` };
    return spawnSync(exe, args, { env, cwd: cwd || root || home, encoding: 'utf8', timeout: 15000 });
  };

  for (const item of targets) {
    if (!item.included_by_user && isExcepted(item)) {
      item.execution_result = 'mantido a pedido';
      keptByRequest.push({ id: item.id, name: item.name, reason: item.reason, status: 'mantido a pedido' });
      continue;
    }
    if (item.in_use) {
      item.execution_result = 'sai quando as sessões fecharem';
      skippedInUse.push({ id: item.id, name: item.name, status: 'sai quando as sessões fecharem' });
      continue;
    }

    try {
      if (item.kind === 'plugin') {
        if (item.tool === 'claude') {
          if (item.synced) {
            const r = runBin('claude', ['plugin', 'disable', item.plugin_id], item.project_path || root || home);
            if (r.status !== 0) throw new Error(r.stderr || r.stdout || 'claude plugin disable failed');
            manifestPlugins.push({ tool: 'claude', action: 'disabled_synced', id: item.plugin_id, restore: ['claude', 'plugin', 'enable', item.plugin_id] });
            item.execution_result = 'desligado; remova na conta';
          } else {
            // Stage data_path and abs_path BEFORE claude plugin uninstall so persistent data is never lost!
            const stagedData = item.data_path && existsSync(item.data_path)
              ? copy_dir_to_backup_stage(item.data_path, backupRoot, home)
              : null;
            const stagedCache = item.abs_path && existsSync(item.abs_path)
              ? copy_dir_to_backup_stage(item.abs_path, backupRoot, home)
              : null;
            const scopeArgs = item.project_path && (item.plugin_scope === 'project' || item.plugin_scope === 'local')
              ? ['--scope', item.plugin_scope]
              : [];
            const args = ['plugin', 'uninstall', ...scopeArgs, item.plugin_id];
            const r = runBin('claude', args, item.project_path || root || home);
            if (r.status !== 0) {
              if (stagedData) rmSync(stagedData.backup_path, { recursive: true, force: true });
              if (stagedCache) rmSync(stagedCache.backup_path, { recursive: true, force: true });
              throw new Error(r.stderr || r.stdout || 'claude plugin uninstall failed');
            }
            if (item.project_path) {
              const projSettings = path.join(item.project_path, '.claude/settings.json');
              backup_file_once(projSettings, backupRoot, home, backedUpConfigs);
              if (existsSync(projSettings)) {
                const ps = readJson(projSettings, {});
                if (ps?.enabledPlugins && item.plugin_id in ps.enabledPlugins) {
                  delete ps.enabledPlugins[item.plugin_id];
                  writeJson(projSettings, ps);
                }
              }
            }
            if (stagedData) {
              if (existsSync(item.data_path)) rmSync(item.data_path, { recursive: true, force: true });
              manifestItems.push({ ...stagedData, name: item.name });
            }
            if (stagedCache) {
              if (existsSync(item.abs_path)) rmSync(item.abs_path, { recursive: true, force: true });
              prune_empty_plugin_cache_parents(item.abs_path, home);
              manifestItems.push({ ...stagedCache, name: item.name });
            }
            for (const depSym of item.dependent_symlinks || []) {
              if (present(depSym)) move_to_backup(depSym, backupRoot, home, manifestItems, { name: item.name });
            }
            manifestPlugins.push({
              tool: 'claude',
              action: 'uninstalled',
              id: item.plugin_id,
              marketplace: item.marketplace,
              project_path: item.project_path || null,
              restore: ['claude', 'plugin', 'install', ...scopeArgs, item.plugin_id],
            });
            item.execution_result = 'desinstalado pelo comando oficial';
          }
        } else if (item.tool === 'antigravity') {
          const stagedAgy = item.abs_path && existsSync(item.abs_path)
            ? copy_dir_to_backup_stage(item.abs_path, backupRoot, home)
            : null;
          const r = runBin('agy', ['plugin', 'uninstall', item.plugin_id], root || home);
          if (r.status !== 0) {
            if (stagedAgy) rmSync(stagedAgy.backup_path, { recursive: true, force: true });
            throw new Error(r.stderr || r.stdout || 'agy plugin uninstall failed');
          }
          if (stagedAgy) {
            if (existsSync(item.abs_path)) rmSync(item.abs_path, { recursive: true, force: true });
            manifestItems.push({ ...stagedAgy, name: item.name });
          }
          for (const depSym of item.dependent_symlinks || []) {
            if (present(depSym)) move_to_backup(depSym, backupRoot, home, manifestItems, { name: item.name });
          }
          manifestPlugins.push({
            tool: 'antigravity',
            action: 'uninstalled',
            id: item.plugin_id,
            marketplace: item.marketplace,
            restore: ['agy', 'plugin', 'install', item.plugin_id],
          });
          item.execution_result = 'desinstalado pelo comando oficial';
        } else if (item.tool === 'codex') {
          const codexCfg = path.join(home, '.codex/config.toml');
          if (existsSync(codexCfg)) backup_file_once(codexCfg, backupRoot, home, backedUpConfigs);
          runBin('codex', ['plugin', 'remove', item.plugin_id], root || home);
          codexPluginsToRemove.add(item.plugin_id);
          if (item.data_path && existsSync(item.data_path)) move_to_backup(item.data_path, backupRoot, home, manifestItems, { name: item.name });
          if (item.abs_path && existsSync(item.abs_path)) {
            move_to_backup(item.abs_path, backupRoot, home, manifestItems, { name: item.name });
            prune_empty_plugin_cache_parents(item.abs_path, home);
          }
          for (const depSym of item.dependent_symlinks || []) {
            if (present(depSym)) move_to_backup(depSym, backupRoot, home, manifestItems, { name: item.name });
          }
          manifestPlugins.push({ tool: 'codex', action: 'uninstalled', id: item.plugin_id, marketplace: item.marketplace });
          item.execution_result = 'removido da configuração do Codex com backup';
        }
      } else if (item.kind === 'marketplace') {
        if (item.tool === 'claude') {
          claudeMarketplacesToRemove.add(item.raw_name);
          runBin('claude', ['plugin', 'marketplace', 'remove', item.raw_name], root || home);
        } else if (item.tool === 'codex') {
          codexMarketplacesToRemove.add(item.raw_name);
        }
        item.execution_result = 'loja vazia removida com backup';
      } else if (item.kind === 'skill' || item.kind === 'agent') {
        for (const p of item.abs_paths || []) {
          if (present(p.path)) move_to_backup(p.path, backupRoot, home, manifestItems, { name: item.name });
        }
        if (item.lock_key) lockKeysToRemove.add(item.lock_key);
        item.execution_result = 'movido para o backup datado';
      } else if (item.kind === 'symlink' || item.kind === 'plugin_data') {
        if (item.abs_path && present(item.abs_path)) {
          move_to_backup(item.abs_path, backupRoot, home, manifestItems, { name: item.name });
          if (item.kind === 'plugin_data') prune_empty_plugin_cache_parents(item.abs_path, home);
        }
        for (const depSym of item.dependent_symlinks || []) {
          if (present(depSym)) move_to_backup(depSym, backupRoot, home, manifestItems, { name: item.name });
        }
        item.execution_result = 'movido para o backup datado';
      } else if (item.kind === 'lock_entry') {
        if (item.lock_key) lockKeysToRemove.add(item.lock_key);
        item.execution_result = 'registro removido de .skill-lock.json com backup';
      } else if (item.kind === 'skill_config') {
        if (item.target_missing_path) codexSkillLinesToRemove.add(item.target_missing_path);
        item.execution_result = 'entrada órfã removida de config.toml com backup';
      }
      item.executed = true;
      removed.push({ id: item.id, name: item.name, result: item.execution_result });
    } catch (err) {
      item.execution_result = `não removido: ${err.message}`;
      failures.push({ id: item.id, name: item.name, status: 'não removido', error: err.message });
    }
  }

  // Apply batched config file pruning (after saving full original file into backup!)
  const lockFile = path.join(home, '.agents/.skill-lock.json');
  if (lockKeysToRemove.size > 0 && existsSync(lockFile)) {
    backup_file_once(lockFile, backupRoot, home, backedUpConfigs);
    const lockObj = readJson(lockFile, { version: 3, skills: {} });
    for (const k of lockKeysToRemove) delete lockObj.skills?.[k];
    writeJson(lockFile, lockObj);
  }

  const claudeMktFile = path.join(home, '.claude/plugins/known_marketplaces.json');
  if (claudeMarketplacesToRemove.size > 0 && existsSync(claudeMktFile)) {
    backup_file_once(claudeMktFile, backupRoot, home, backedUpConfigs);
    const mkts = readJson(claudeMktFile, {});
    for (const k of claudeMarketplacesToRemove) delete mkts[k];
    writeJson(claudeMktFile, mkts);
  }

  const codexCfgFile = path.join(home, '.codex/config.toml');
  if ((codexPluginsToRemove.size > 0 || codexMarketplacesToRemove.size > 0 || codexSkillLinesToRemove.size > 0) && existsSync(codexCfgFile)) {
    backup_file_once(codexCfgFile, backupRoot, home, backedUpConfigs);
    const raw = readFileSync(codexCfgFile, 'utf8');
    // Remove targeted TOML sections cleanly
    const blocks = raw.split(/(?=^\[)/m);
    const keptBlocks = blocks.filter(block => {
      const header = block.split(/\r?\n/, 1)[0].trim();
      for (const pid of codexPluginsToRemove) {
        if (header === `[plugins."${pid}"]` || header === `[plugins.${pid}]`) return false;
      }
      for (const mid of codexMarketplacesToRemove) {
        if (header === `[marketplaces."${mid}"]` || header === `[marketplaces.${mid}]`) return false;
      }
      if (header === '[[skills.config]]') {
        for (const miss of codexSkillLinesToRemove) {
          if (block.includes(miss)) return false;
        }
      }
      return true;
    });
    write_atomic(codexCfgFile, keptBlocks.join(''));
  }

  const manifest = {
    schema_version: 1,
    backup_id: backupId,
    plan_code: planCode,
    executed_at: new Date().toISOString(),
    items: manifestItems,
    configs: [...backedUpConfigs.entries()].map(([original_path, backup_path]) => ({ original_path, backup_path })),
    plugins: manifestPlugins,
    kept_by_request: keptByRequest,
    skipped_in_use: skippedInUse,
    failures,
  };
  writeJson(path.join(backupRoot, 'manifest.json'), manifest, 0o600);
  const backupSize = dir_stats(backupRoot).size;

  // Persist user-approved --except rules so eos doctor does not re-warn on kept-by-request items (R26)
  if (keptByRequest.length > 0) {
    const excFile = path.join(eosHome, 'setup/cleanup-exceptions.json');
    const prevExc = readJson(excFile, { tokens: [], item_ids: [] });
    const nextTokens = [...new Set([...(prevExc.tokens || []), ...(exceptions || [])])];
    const nextIds = [...new Set([...(prevExc.item_ids || []), ...keptByRequest.map(k => k.id)])];
    writeJson(excFile, { tokens: nextTokens, item_ids: nextIds, updated_at: new Date().toISOString() }, 0o600);
  }

  // R22: Post-cleanup verification scan & report update
  const afterPlan = build_cleanup_plan(root, { env, rawJudgments: lastPreview.judgments || [], nowOverride });
  const removedIds = new Set(removed.filter(r => !r.result.startsWith('desligado')).map(r => r.id));
  const stillVisible = afterPlan.items.filter(i => removedIds.has(i.id));
  const brokenLinksAfter = afterPlan.items.filter(i => i.kind === 'symlink' && i.is_broken);
  const newlyBrokenLinks = brokenLinksAfter.filter(i => !brokenBeforeIds.has(i.id));

  plan.executed = true;
  const report = write_report_and_state(plan, { executed: true });

  if (failures.length > 0) {
    throw new EosError(
      'cleanup_incomplete',
      `${failures.length} item(ns) não puderam ser removidos (${failures.map(f => f.name).join(', ')}). Backup salvo em ${backupRoot}.`,
      'eos setup cleanup --dry-run',
    );
  }

  if (stillVisible.length > 0 || newlyBrokenLinks.length > 0) {
    throw new EosError(
      'cleanup_verification_failed',
      `Verificação pós-limpa detectou ${stillVisible.length} item(ns) ainda visíveis e ${newlyBrokenLinks.length} novo(s) atalho(s) quebrado(s). Backup salvo em ${backupRoot}.`,
      `eos setup restore ${backupId}`,
    );
  }

  return {
    status: 'cleaned',
    plan_code: planCode,
    backup_id: backupId,
    backup_path: backupRoot,
    backup_bytes: backupSize,
    report,
    removed_count: removed.length,
    kept_by_request: keptByRequest,
    skipped_in_use: skippedInUse,
    verification: {
      removed_still_visible: stillVisible.length,
      broken_symlinks: newlyBrokenLinks.length,
      total_broken_symlinks: brokenLinksAfter.length,
      ok: stillVisible.length === 0 && newlyBrokenLinks.length === 0,
    },
  };
  });
}

const ALLOWED_RESTORE_BINS = new Set(['claude', 'agy', 'codex']);

function assert_within_backup_root(candidatePath, backupRoot) {
  const rootReal = realpathSync(backupRoot);
  const candReal = realpathSync(candidatePath);
  if (candReal !== rootReal && !candReal.startsWith(rootReal + path.sep)) {
    throw new EosError('unsafe_path', `Arquivo de backup fora da pasta autorizada: ${candidatePath}.`);
  }
}

export function restore_cleanup(root, backupId, { env = process.env } = {}) {
  if (!backupId) throw new EosError('invalid_arguments', 'Informe o identificador do backup em eos setup restore <backup>.');
  if (typeof backupId !== 'string' || path.basename(backupId) !== backupId || backupId === '.' || backupId === '..') {
    throw new EosError('unknown_backup', `Identificador de backup inválido: ${backupId}.`);
  }
  const home = env.HOME || homedir();
  const eosHome = env.EOS_HOME || path.join(home, '.enterprise-os');
  mkdirSync(path.join(eosHome, 'setup'), { recursive: true, mode: 0o700 });

  return with_lock(path.join(eosHome, 'setup/cleanup.lock'), () => {
    const backupRoot = path.join(eosHome, 'backups', backupId);
    const manifestPath = path.join(backupRoot, 'manifest.json');
    if (!existsSync(manifestPath)) {
      throw new EosError('unknown_backup', `Backup desconhecido: ${backupId}.`);
    }
    const manifest = readJson(manifestPath, null);
    if (!manifest || !Array.isArray(manifest.items)) throw new EosError('unknown_backup', `Manifesto inválido em ${backupId}.`);

    for (const cfg of manifest.configs || []) {
      if (cfg.backup_path && existsSync(cfg.backup_path)) {
        assert_within_backup_root(cfg.backup_path, backupRoot);
        mkdirSync(path.dirname(cfg.original_path), { recursive: true });
        cpSync(cfg.backup_path, cfg.original_path);
      }
    }

    for (const item of manifest.items || []) {
      mkdirSync(path.dirname(item.original_path), { recursive: true });
      if (item.kind === 'symlink') {
        if (present(item.original_path)) rmSync(item.original_path, { force: true });
        symlinkSync(item.link_target, item.original_path);
      } else if (item.backup_path && existsSync(item.backup_path)) {
        assert_within_backup_root(item.backup_path, backupRoot);
        if (present(item.original_path)) rmSync(item.original_path, { recursive: true, force: true });
        cpSync(item.backup_path, item.original_path, { recursive: true });
      }
    }

    const manual_commands = [];
    const restored_plugins = [];
    const pathDirs = (env.PATH || '').split(path.delimiter).filter(Boolean);
    for (const plg of manifest.plugins || []) {
      if (Array.isArray(plg.restore) && plg.restore.length >= 2) {
        const [bin, ...args] = plg.restore;
        if (!ALLOWED_RESTORE_BINS.has(bin)) {
          manual_commands.push(plg.restore.join(' '));
          continue;
        }
        const exe = pathDirs.map(d => path.join(d, bin)).find(existsSync);
        if (exe) {
          const r = spawnSync(exe, args, { env, cwd: plg.project_path || root || home, encoding: 'utf8', timeout: 15000 });
          if (r.status === 0) {
            restored_plugins.push(plg.id);
            continue;
          }
        }
        manual_commands.push(plg.restore.join(' '));
      } else if (plg.tool === 'codex') {
        restored_plugins.push(plg.id);
      }
    }

    return {
      status: 'restored',
      backup_id: manifest.backup_id || backupId,
      restored_files: (manifest.items || []).length + (manifest.configs || []).length,
      restored_plugins,
      manual_commands,
    };
  });
}

export function cleanup_doctor_check(root, { env = process.env } = {}) {
  const home = env.HOME || homedir();
  const eosHome = env.EOS_HOME || path.join(home, '.enterprise-os');
  const lastPreview = readJson(path.join(eosHome, 'setup/cleanup-last-preview.json'), {});
  const declined = readJson(path.join(eosHome, 'setup/cleanup-declined.json'), null);
  const exc = readJson(path.join(eosHome, 'setup/cleanup-exceptions.json'), { tokens: [], item_ids: [] });
  const excTokens = new Set(exc.tokens || []);
  const excIds = new Set(exc.item_ids || []);
  const plan = build_cleanup_plan(root, { env, rawJudgments: lastPreview.judgments || [] });

  const unexcepted = plan.incompatible_items.filter(item =>
    !excIds.has(item.id) &&
    !excTokens.has(item.id) &&
    !excTokens.has(item.raw_name) &&
    !excTokens.has(item.name) &&
    !excTokens.has(item.reason),
  );
  const interCount = unexcepted.filter(i => i.verdict === 'interference').length;
  const compCount = unexcepted.filter(i => i.verdict === 'unnecessary_complexity').length;
  const totalIncompat = interCount + compCount;

  if (totalIncompat === 0 || declined?.plan_code === plan.plan_code) {
    return {
      name: 'setup_cleanup',
      ok: true,
      detail: totalIncompat === 0 ? 'nenhum item incompatível pendente' : `recusado em ${declined.declined_at.slice(0, 10)}`,
    };
  }
  return {
    name: 'setup_cleanup',
    ok: true,
    warning: 'incompatible_items',
    detail: {
      interference: interCount,
      unnecessary_complexity: compCount,
      command: 'eos setup cleanup --dry-run',
    },
  };
}
