// Guards against publishing private data by accident. It scans the project's
// text files for generic patterns only (personal emails, home folders, Figma
// file links, credentials). Project-specific words belong in a local,
// git-ignored `.privacy-denylist` file (one word or phrase per line); when it
// exists, those are checked too.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const SKIP_DIRS = new Set(['.git', 'node_modules', 'out', '.claude', '.cursor', '.cache', 'tmp']);
const TEXT = /\.(m?js|json|html|md|svg|txt|ya?ml)$|^(LICENSE|\.gitignore)$/;
const SELF = relative(root, fileURLToPath(import.meta.url));

const PATTERNS = [
  { name: 'email address', re: /[\w.+-]+@(?!example\.(com|org)\b|users\.noreply\.github\.com\b)[\w-]+\.[\w.-]+/g },
  { name: 'home folder path', re: /(\/Users\/|\/home\/)[A-Za-z][\w.-]+/g },
  { name: 'Figma file link', re: /figma\.com\/(file|design|proto|board)\/[A-Za-z0-9]{10,}/g },
  { name: 'private key', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
  { name: 'access token', re: /\b(ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9-]{20,}|AKIA[0-9A-Z]{16}|figd_[A-Za-z0-9_-]{20,}|xox[bp]-[A-Za-z0-9-]{10,})/g },
];

function files(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) { if (!SKIP_DIRS.has(name)) out.push.apply(out, files(p)); }
    else if (TEXT.test(name)) out.push(p);
  }
  return out;
}

function denylist() {
  const p = join(root, '.privacy-denylist');
  if (!existsSync(p)) return [];
  return readFileSync(p, 'utf8').split('\n').map(function (l) { return l.trim(); }).filter(function (l) { return l && l[0] !== '#'; });
}

test('privacy: no personal emails, home paths, Figma file links or credentials in the project', function () {
  const words = denylist().map(function (w) { return w.toLowerCase(); });
  const hits = [];
  for (const f of files(root)) {
    const rel = relative(root, f);
    if (rel === SELF) continue;
    const text = readFileSync(f, 'utf8');
    for (const p of PATTERNS) for (const m of text.matchAll(p.re)) hits.push(rel + ': ' + p.name + ': ' + m[0]);
    const lower = text.toLowerCase();
    for (const w of words) if (lower.indexOf(w) !== -1) hits.push(rel + ': a word from .privacy-denylist');
  }
  assert.deepEqual(hits, []);
});
