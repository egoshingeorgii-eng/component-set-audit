import { test } from 'node:test';
import assert from 'node:assert/strict';

import { classifyOverrides, localAudit, originLine, usageText, wrapperKind } from '../src/local.mjs';

function lib(name, extra) {
  return Object.assign({ id: 'i:' + name, name: name, remote: true, key: 'k-' + name, exposed: false, propCount: 0, overrides: [], variant: 'Default', path: name }, extra || {});
}

function local(extra) {
  return Object.assign({ rootIds: ['c:1'], usage: 3, instances: [], detached: [], ownLayers: 0, variables: [] }, extra || {});
}

const solidRed = { type: 'SOLID', visible: true, bound: false, hex: '#FF0000' };
const boundRed = { type: 'SOLID', visible: true, bound: true, hex: '#FF0000' };

test('origin line: thin wrapper, composite, fully local, usage', function () {
  assert.equal(originLine(local({ instances: [lib('Button v2')], usage: 14 })), 'Wraps Button v2 (library) · used 14 times in this file');
  assert.equal(originLine(local({ instances: [lib('Button v2'), lib('Icon')], ownLayers: 2, usage: 1 })), 'Built on Button v2, Icon (library) + own layers · used 1 time in this file');
  assert.equal(originLine(local({ instances: [lib('Avatar', { remote: false })], ownLayers: 1, usage: 0 })), 'No library components inside · not used in this file yet');
  assert.equal(originLine(local({ usage: null })), 'No library components inside');
  assert.equal(wrapperKind(local({ instances: [lib('A'), lib('B', { remote: false })] })), 'composite');
  assert.equal(usageText(undefined), '');
});

test('overrides: colour and size, the instance\'s own resize is left out', function () {
  const ch = classifyOverrides([
    { root: true, name: 'Button v2', fields: ['width', 'height', 'fills'], paints: { fills: [solidRed], fillStyle: false, strokes: [], strokeStyle: false } },
    { root: false, name: 'Label', fields: ['fontSize'] },
    { root: false, name: 'Icon', fields: ['fills'], paints: { fills: [boundRed], fillStyle: false, strokes: [], strokeStyle: false } },
  ]);
  assert.deepEqual(ch.colour, [
    { layer: 'Button v2', fields: ['fills'], hardcoded: true },
    { layer: 'Icon', fields: ['fills'], hardcoded: false },
  ]);
  assert.deepEqual(ch.size, [{ layer: 'Label', fields: ['fontSize'] }]);
});

test('local audit: changes on library instances, grouped by component', function () {
  const a = lib('Button v2', { id: 'i:1', variant: 'State=Default', overrides: [{ root: true, name: 'Button v2', fields: ['fills'], paints: { fills: [solidRed], fillStyle: false, strokes: [], strokeStyle: false } }] });
  const b = lib('Button v2', { id: 'i:2', variant: 'State=Hover', overrides: [{ root: false, name: 'Label', fields: ['fontSize'] }] });
  const r = localAudit(local({ instances: [a, b] }));
  assert.deepEqual(r.checks.map(function (c) { return c.id; }), ['origin', 'variables']);
  const colour = r.findings.find(function (f) { return f.title === 'Colour changed by hand on Button v2'; });
  assert.equal(colour.severity, 'warning');
  assert.deepEqual(colour.items, ['Button v2: fills (hardcoded)']);
  assert.deepEqual(colour.nodeIds, ['i:1']);
  const size = r.findings.find(function (f) { return f.title === 'Size changed by hand on Button v2'; });
  assert.equal(size.severity, 'info');
  assert.deepEqual(size.variants, ['State=Hover']);
});

test('local audit: detached copies are named when the library component is also used here', function () {
  const r = localAudit(local({
    instances: [lib('Button v2', { key: 'k-btn' })],
    ownLayers: 1,
    detached: [
      { id: 'd:1', type: 'library', componentKey: 'k-btn', variant: 'Default', path: 'Pay' },
      { id: 'd:2', type: 'library', componentKey: 'k-other', variant: 'Default', path: 'Promo' },
      { id: 'd:3', type: 'local', componentName: 'Badge', variant: 'Default', path: 'Badge' },
    ],
  }));
  const titles = r.findings.map(function (f) { return f.title + ' / ' + f.severity; });
  assert.ok(titles.indexOf('Detached from Button v2 (library) / warning') !== -1, titles.join('\n'));
  assert.ok(titles.indexOf('Detached from a library component / warning') !== -1, titles.join('\n'));
  assert.ok(titles.indexOf('Detached from Badge / info') !== -1, titles.join('\n'));
});

test('local audit: a thin wrapper that hides the wrapped properties, unused component', function () {
  const hidden = localAudit(local({ instances: [lib('Button v2', { propCount: 3 })], usage: 0 }));
  const titles = hidden.findings.map(function (f) { return f.title; });
  assert.ok(titles.indexOf('Properties of Button v2 are not exposed') !== -1, titles.join('\n'));
  assert.ok(titles.indexOf('Not used in this file yet') !== -1, titles.join('\n'));
  const exposed = localAudit(local({ instances: [lib('Button v2', { propCount: 3, exposed: true })] }));
  assert.equal(exposed.findings.length, 0);
  const composite = localAudit(local({ instances: [lib('Button v2', { propCount: 3 })], ownLayers: 2 }));
  assert.equal(composite.findings.length, 0, 'only thin wrappers are expected to pass properties through');
});

test('local audit: local variables are listed, library ones are fine', function () {
  const r = localAudit(local({
    variables: [
      { id: 'v:1', name: 'color/brand', remote: false, layers: [{ id: 'n:1', path: 'Bg', variant: 'Default' }, { id: 'n:2', path: 'Border', variant: 'Default' }] },
      { id: 'v:2', name: 'space/m', remote: true, layers: [{ id: 'n:3', path: 'Variant root', variant: 'Default' }] },
    ],
  }));
  const vars = r.findings.filter(function (f) { return f.check === 'variables'; });
  assert.equal(vars.length, 1);
  assert.equal(vars[0].title, 'Local variable "color/brand"');
  assert.deepEqual(vars[0].items, ['Bg', 'Border']);
  assert.equal(r.origin, 'No library components inside · used 3 times in this file');
});
