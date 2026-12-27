import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';

import { dataDir } from './lib/config.mjs';
import { runHook } from './lib/run.mjs';

const stateDir = process.env.AUDRA_STATE || path.join(os.tmpdir(), 'audra');
const minute = 60_000;
const hash = s => createHash('sha256').update(s).digest('hex').slice(0, 24);
const fold = s => s.normalize('NFC').replace(/[İIı]/g, 'i').toLowerCase();

function programName(command, tool) {
  // Keep spaces and command separators inside quoted arguments.
  const tokens = command.match(/(?:[^\s;&|"']|"[^"]*"|'[^']*')+|[;&|\r\n]+/g) || [];
  let skip = false;
  for (const token of tokens) {
    if (/^[;&|\r\n]/.test(token)) { skip = false; continue; }
    if (skip) continue;
    if (/^(cd|export|set-location|chdir)$/i.test(token) || /^\$env:/i.test(token)) {
      skip = true;
      continue;
    }
    if (/^[a-z_]\w*\+?=/i.test(token)) continue;
    const name = path.win32.basename(token.replace(/["']/g, '')).replace(/\.(exe|cmd)$/i, '');
    return /^[\p{L}\d_.+-]{1,80}$/u.test(name) ? name.toLowerCase() : tool;
  }
  return tool;
}

function signature(error) {
  return fold(error)
    .replace(/"(?:(?:[a-z]:)?[\\/])[^"\r\n]*"|'(?:(?:[a-z]:)?[\\/])[^'\r\n]*'/g, '<path>')
    .replace(/(?:[a-z]:|\.{1,2}|~)?[\\/][^\s"']*/g, '<path>')
    .replace(/\b(?:0x[\da-f]+|[\da-f]{8,})\b/g, '#')
    .replace(/\d+/g, '#').replace(/\s+/g, ' ').trim().slice(0, 200);
}

const common = new Set(('error failed failure file code exit line char command path with from this that ' +
  'cannot could unable process returned status exception directory windows powershell bash ' +
  'hata hatasi dosya dosyasi komut satir yolu kodu için olan olarak').split(' ').map(fold));
const words = s => new Set((fold(s).match(/[\p{L}\d_]+/gu) || [])
  .filter(w => w.replace(/[\d_]/g, '').length >= 4 && !common.has(w)));

function suggestions(query) {
  const lessons = path.join(dataDir(), 'lessons');
  const wanted = words(query);
  const hits = [];
  for (const entry of fs.readdirSync(lessons, { withFileTypes: true })) {
    if (!entry.isFile() || !/\.md$/i.test(entry.name)) continue;
    const file = path.join(lessons, entry.name);
    let md;
    try {
      if (fs.statSync(file).size > 200 * 1024) continue;
      md = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
    } catch { continue; }
    for (const section of md.split(/^##[ \t]+/m).slice(1)) {
      const title = section.split(/\r?\n/, 1)[0].trim();
      const symptom = section.match(/^[ \t]*-[ \t]*\*\*Symptom:\*\*(.*)$/im)?.[1] || '';
      const matches = [...words(title + ' ' + symptom)].filter(w => wanted.has(w));
      const code = matches.some(w => Object.hasOwn(os.constants.errno, w.toUpperCase()));
      if (title && (code || matches.length >= 2))
        hits.push({ score: matches.length + Number(code), label: entry.name + ' › ' + title });
    }
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, 3).map(h => h.label).join('; ');
}

function cleanup(now) {
  for (const entry of fs.readdirSync(stateDir, { withFileTypes: true })) {
    if (!entry.isFile() || !/\.json$/i.test(entry.name)) continue;
    const file = path.join(stateDir, entry.name);
    try {
      if (now - fs.statSync(file).mtimeMs <= 7 * 24 * 60 * minute) continue;
      // A custom state directory may also hold unrelated JSON files.
      const state = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (Array.isArray(state?.records) && state.sent) fs.unlinkSync(file);
    } catch {}
  }
}

function run(input, config) {
  if (!config.lessonsReminder) return;
  const { hook_event_name: event, session_id: id, tool_name: tool, tool_input, error } = input;
  if (typeof id !== 'string' || !id.trim() || typeof tool !== 'string' || !tool) return;
  const shell = /^(Bash|PowerShell)$/i.test(tool);
  const command = typeof tool_input?.command === 'string' ? tool_input.command.trim() : '';
  const failure = event === 'PostToolUseFailure';
  if (failure) {
    if (input.is_interrupt || typeof error !== 'string' || !error.trim() || /^exit code 1$/i.test(error.trim())) return;
    if (/permission/i.test(error) && /denied/i.test(error)) return;
  } else if (event !== 'PostToolUse' || !shell || !command) return;

  const program = shell ? programName(command, tool) : tool;
  const now = Date.now();
  const record = failure
    ? { time: now, program: hash(program), signature: hash(signature(error)) }
    : { time: now, command: hash(command.replace(/\s+/g, ' ')) };
  const safe = id.replace(/[^a-z0-9_-]/gi, '_').slice(0, 100);
  const name = safe === id && !/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(id) ? safe : safe + '-' + hash(id);
  const file = path.join(stateDir, name + '.json');
  fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  let state;
  try { state = JSON.parse(fs.readFileSync(file, 'utf8')); } catch {}
  const recent = t => Number.isFinite(t) && t <= now && now - t < 30 * minute;
  const records = Array.isArray(state?.records) ? state.records.filter(r => recent(r?.time)) : [];
  const sent = Object.fromEntries(Object.entries(state?.sent || {}).filter(([, t]) => recent(t)));

  // Track each trigger separately, even during the session-wide cooldown.
  const keys = [];
  for (const field of failure ? ['program', 'signature'] : ['command']) {
    const count = records.filter(r => r[field] === record[field]).length;
    if (count >= (failure ? 1 : 3)) keys.push(field + '-' + record[field]);
  }
  const notify = keys.some(k => !Object.hasOwn(sent, k)) &&
    Object.values(sent).every(t => now - t >= 3 * minute);
  if (notify) for (const key of keys) sent[key] ??= now;
  records.push(record);
  const temp = file + '.' + process.pid + '.tmp';
  try {
    fs.writeFileSync(temp, JSON.stringify({ records: records.slice(-60), sent }), { mode: 0o600 });
    fs.renameSync(temp, file);
  } finally {
    try { fs.unlinkSync(temp); } catch {}
  }
  if (!state || Math.random() < 0.02) { try { cleanup(now); } catch {} }
  if (!notify) return;

  let message = failure
    ? 'Repeated failure (' + program + ').'
    : 'The same command has run at least four times.';
  message += ' Check /audra:lessons before trying another approach.';
  let similar;
  try { similar = suggestions(program + ' ' + (failure ? error : '')); } catch {}
  if (similar) message += ' Related lessons include ' + similar + '.';
  message += ' Record the fix once you have verified it.';
  return { hookEventName: event, additionalContext: message };
}

await runHook(import.meta.url, run);
