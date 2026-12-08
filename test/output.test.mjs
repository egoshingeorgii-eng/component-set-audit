import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { runAudit } from '../src/checks.mjs';
import { toMarkdown } from '../src/markdown.mjs';
import { findSpot } from '../src/canvas.mjs';
import { build } from '../build.mjs';
import { cleanButton, frame, snapshot, text, variant } from './fixtures.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const NOW = new Date(2026, 2, 14, 12, 0, 0);

test('markdown: title, summary table and one section per check with findings', function () {
  const s = snapshot('Chip', [
    variant({ Size: 'sm' }, [frame('Frame 4', [text('Label', { textStyle: 'none' })])]),
    variant({ Size: 'md' }, [frame('Frame 4', [text('Label')])]),
  ]);
  const md = toMarkdown(runAudit(s, { now: NOW }));
  assert.match(md, /^# Audit — Chip — 2026-03-14\n/);
  assert.match(md, /\| Check \| Errors \| Warnings \| Info \|/);
  assert.match(md, /\| Layer hygiene \| 0 \| 1 \| 0 \|/);
  assert.match(md, /## Tokens and styles/);
  assert.match(md, /## Layer hygiene/);
  assert.doesNotMatch(md, /## Variant matrix/);
  assert.match(md, /- \*\*Warning\*\* Default layer name "Frame 4"/);
  assert.match(md, /Where: All 2 variants · Frame 4/);
});

test('markdown: clean set says so', function () {
  const md = toMarkdown(runAudit(cleanButton(), { now: NOW }));
  assert.match(md, /No issues found\./);
});

test('markdown: pipes in names do not break the table', function () {
  const s = snapshot('A|B', [variant({ Size: 'sm' }, [frame('Frame 1', [])])]);
  const md = toMarkdown(runAudit(s, { now: NOW }));
  assert.match(md, /Default layer name "Frame 1"/);
});

test('placement: right of the set, stepping past anything in the way', function () {
  const anchor = { x: 0, y: 0, width: 400, height: 300 };
  const free = findSpot(anchor, { width: 800, height: 600 }, [anchor], 120);
  assert.deepEqual(free, { x: 520, y: 0, width: 800, height: 600 });
  const blocked = findSpot(anchor, { width: 800, height: 600 }, [anchor, { x: 600, y: 100, width: 200, height: 200 }], 120);
  assert.equal(blocked.x, 920);
});

test('build: code.js is up to date with src and parses', function () {
  const built = build();
  const onDisk = readFileSync(join(here, '..', 'code.js'), 'utf8');
  assert.equal(onDisk, built, 'code.js is stale: run node build.mjs');
  assert.doesNotThrow(function () { new Function(built); });
  assert.match(built, /figma\.showUI\(__html__/);
});

test('manifest: matches what Figma needs', function () {
  const m = JSON.parse(readFileSync(join(here, '..', 'manifest.json'), 'utf8'));
  assert.equal(m.name, 'Component Set Audit');
  assert.deepEqual(m.editorType, ['figma']);
  assert.equal(m.api, '1.0.0');
  assert.equal(m.documentAccess, 'dynamic-page');
  assert.deepEqual(m.networkAccess.allowedDomains, ['none']);
  assert.equal(m.main, 'code.js');
  assert.equal(m.ui, 'ui.html');
});
