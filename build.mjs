// Assembles src/*.mjs into the single code.js that Figma loads.
// Zero dependencies: each module becomes a function scope, `import { a } from
// './x.mjs'` becomes a lookup in a module table, `export` keywords are dropped.
//
//   node build.mjs          write code.js
//   node build.mjs --check  fail if code.js is out of date

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

// Dependency order: a module may only import from modules listed before it.
export const MODULES = ['util', 'code', 'local', 'checks', 'markdown', 'summary', 'section', 'snapshot', 'localread', 'canvas', 'main'];

const IMPORT_RE = /^import\s*\{([^}]*)\}\s*from\s*'\.\/([\w-]+)\.mjs';\s*$/;
const EXPORT_RE = /^export\s+(async\s+function|function|const|let|class)\s+([A-Za-z_$][\w$]*)/;

function transform(name, source, done) {
  const exportsList = [];
  const out = [];
  source.split('\n').forEach(function (line, i) {
    if (/^import\s/.test(line)) {
      const m = line.match(IMPORT_RE);
      if (!m) throw new Error(name + '.mjs:' + (i + 1) + ': only single-line named imports from ./x.mjs are supported');
      if (done.indexOf(m[2]) === -1) throw new Error(name + '.mjs imports ' + m[2] + ' before it is built; fix MODULES order');
      out.push('  const {' + m[1] + '} = __modules.' + m[2] + ';');
      return;
    }
    if (/^export\s/.test(line)) {
      const m = line.match(EXPORT_RE);
      if (!m) throw new Error(name + '.mjs:' + (i + 1) + ': unsupported export form');
      exportsList.push(m[2]);
      out.push('  ' + line.replace(/^export\s+/, ''));
      return;
    }
    out.push(line.length ? '  ' + line : '');
  });
  return [
    '// ---- src/' + name + '.mjs',
    '__modules.' + name + ' = (function () {',
    out.join('\n').replace(/\s+$/, ''),
    '  return { ' + exportsList.join(', ') + ' };',
    '})();',
  ].join('\n');
}

// The Figma sandbox has historically rejected some newer syntax. Keep the
// output conservative and fail loudly instead of finding out in Figma.
function guardSyntax(code) {
  const stripped = code
    .replace(/\/\/.*$/gm, '')
    .replace(/'(?:[^'\\\n]|\\.)*'/g, "''")
    .replace(/"(?:[^"\\\n]|\\.)*"/g, '""');
  const banned = [
    [/\?\./, 'optional chaining (?.)'],
    [/\?\?/, 'nullish coalescing (??)'],
    [/\.\.\./, 'spread / rest (...)'],
    [/`/, 'template literals'],
  ];
  for (const b of banned) {
    if (b[0].test(stripped)) throw new Error('code.js contains ' + b[1] + '; rewrite it in older syntax');
  }
}

export function build() {
  const done = [];
  const parts = [
    '// Component Set Audit: built file. Do not edit; edit src/*.mjs and run `node build.mjs`.',
    '(function () {',
    "'use strict';",
    'var __modules = {};',
    '',
  ];
  for (const name of MODULES) {
    const src = readFileSync(join(here, 'src', name + '.mjs'), 'utf8');
    parts.push(transform(name, src, done));
    parts.push('');
    done.push(name);
  }
  parts.push('})();');
  const code = parts.join('\n') + '\n';
  guardSyntax(code);
  return code;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  const code = build();
  const target = join(here, 'code.js');
  if (process.argv.indexOf('--check') !== -1) {
    const current = existsSync(target) ? readFileSync(target, 'utf8') : '';
    if (current !== code) {
      console.error('code.js is out of date. Run: node build.mjs');
      process.exit(1);
    }
    console.log('code.js is up to date.');
  } else {
    writeFileSync(target, code);
    console.log('Wrote code.js (' + code.length + ' bytes).');
  }
}
