import { test } from 'node:test';
import assert from 'node:assert/strict';

import { runAudit } from '../src/checks.mjs';
import { agentPrompt, kindsLine, runFindingId, sectionMarkdown, sectionSummary } from '../src/section.mjs';
import { cleanButton, frame, snapshot, text, variant } from './fixtures.mjs';

const NOW = new Date(2026, 11, 7, 12, 0, 0);

function localReport(s, local) {
  return runAudit(s, { now: NOW, fileKind: 'local', local: local });
}

function makeRun() {
  const promo = localReport(snapshot('Promo button', [
    variant({ Size: 'sm' }, [frame('Frame 4', [text('Label', { textStyle: 'none' })])]),
  ]), {
    rootIds: ['c:1'], usage: 2, ownLayers: 0, detached: [], variables: [],
    instances: [{ id: 'i:1', name: 'Button v2', remote: true, key: 'k', exposed: true, propCount: 0, variant: 'Size=sm', path: 'Button v2',
      overrides: [{ root: true, name: 'Button v2', fields: ['fills'], paints: { fills: [{ type: 'SOLID', visible: true, bound: false }], fillStyle: false, strokes: [], strokeStyle: false } }] }],
  });
  const clean = localReport(cleanButton(), { rootIds: ['c:2'], usage: 5, ownLayers: 3, detached: [], variables: [], instances: [] });
  return {
    name: 'Components', file: 'Checkout flows', page: 'Local', date: '2026-12-07',
    components: [
      { id: '10:1', name: 'Promo button', kind: 'thin', report: promo },
      { id: '10:2', name: 'Button', kind: 'own', report: clean },
    ],
  };
}

test('section: summary and kinds line', function () {
  const run = makeRun();
  assert.equal(kindsLine(run), '1 wrapper of a library component · 1 fully local');
  const s = sectionSummary(run);
  assert.equal(s.name, 'Audit summary — Components');
  assert.equal(s.headline, 'Checked: Components · 2 components');
  assert.equal(s.eyebrow, 'Component Set Audit · Local components');
  assert.match(s.result, /warning/);
  assert.equal(s.tone, 'warning');
});

test('section: markdown has one part per component', function () {
  const md = sectionMarkdown(makeRun());
  assert.match(md, /^# Local components — Components — 2026-12-07/);
  assert.match(md, /\n## Audit — Promo button — /);
  assert.match(md, /\n## Audit — Button — /);
  assert.ok(!/\n# Audit/.test(md), 'component headings are one level down');
});

test('agent prompt: only picked findings, grouped by component, with node ids', function () {
  const run = makeRun();
  assert.equal(agentPrompt(run, []), '');
  const colour = run.components[0].report.findings.find(function (f) { return /Colour changed by hand/.test(f.title); });
  const p = agentPrompt(run, [runFindingId(0, colour.id)]);
  assert.match(p, /^Fix 1 issue in Figma: file "Checkout flows", page "Local", "Components"\./);
  assert.match(p, /Use the Figma MCP tools/);
  assert.match(p, /## 1\. Promo button \(node 10:1\)\nWraps Button v2 \(library\) · used 2 times in this file/);
  assert.match(p, /1\.1 \[warning\] Colour changed by hand on Button v2/);
  assert.match(p, /- Button v2: fills \(hardcoded\)/);
  assert.match(p, /Node ids: i:1/);
  assert.ok(!/Button \(node 10:2\)/.test(p), 'components without picked issues are left out');
});
