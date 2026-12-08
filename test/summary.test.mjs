import { test } from 'node:test';
import assert from 'node:assert/strict';

import { runAudit } from '../src/checks.mjs';
import { fileKindLabel, fileKindOf, findSpotAbove, setSummary, summaryKey, unionBox } from '../src/summary.mjs';
import { cleanButton, frame, snapshot, text, variant } from './fixtures.mjs';

const NOW = new Date(2026, 11, 7, 12, 0, 0);

test('switch: unknown values fall back to Design system', function () {
  assert.equal(fileKindOf('local'), 'local');
  assert.equal(fileKindOf(undefined), 'ds');
  assert.equal(fileKindOf('product'), 'ds');
  assert.equal(fileKindLabel('local'), 'Local component');
  assert.equal(fileKindLabel('ds'), 'Design system');
});

test('summary key: the same layers give the same key', function () {
  assert.equal(summaryKey('set', ['1:2']), 'set:1:2');
  assert.equal(summaryKey('set', ['3:1', '2:1']), summaryKey('set', ['2:1', '3:1']));
});

test('set summary: what was checked and the counts, in a few lines', function () {
  const s = snapshot('Chip', [
    variant({ Size: 'sm' }, [frame('Frame 4', [text('Label', { textStyle: 'none' })])]),
    variant({ Size: 'md' }, [frame('Frame 4', [text('Label')])]),
  ]);
  const report = runAudit(s, { now: NOW });
  const sum = setSummary(report, 'local');
  assert.equal(sum.name, 'Audit summary — Chip');
  assert.equal(sum.eyebrow, 'Component Set Audit · Local component');
  assert.equal(sum.headline, 'Checked: Chip · 2 variants');
  assert.ok(/warning/.test(sum.result), sum.result);
  assert.equal(sum.tone, report.counts.bySeverity.error ? 'error' : 'warning');
  assert.equal(sum.footer, '2026-12-07 · Full list in the plugin window');
});

test('set summary: a clean set says so', function () {
  const report = runAudit(cleanButton(), { now: NOW });
  const sum = setSummary(report, 'ds');
  assert.equal(sum.result, 'No issues found');
  assert.equal(sum.tone, 'ok');
  assert.match(sum.eyebrow, /Design system$/);
});

test('placement: union box and the spot above, stepping up past obstacles', function () {
  const box = unionBox([{ x: 0, y: 100, width: 300, height: 600 }, { x: 400, y: 120, width: 300, height: 600 }]);
  assert.deepEqual(box, { x: 0, y: 100, width: 700, height: 620 });

  const size = { width: 360, height: 100 };
  assert.deepEqual(findSpotAbove(box, size, [], 32), { x: 0, y: -32, width: 360, height: 100 });
  const title = { x: 0, y: 20, width: 200, height: 40 };
  assert.deepEqual(findSpotAbove(box, size, [title], 32), { x: 0, y: -112, width: 360, height: 100 });
  assert.equal(findSpotAbove(box, size, [title], 32, 48), null, 'no room at the top of a section');
});
