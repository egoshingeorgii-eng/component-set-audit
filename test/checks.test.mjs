import { test } from 'node:test';
import assert from 'node:assert/strict';

import { runAudit, variantModel, findSizeProperty } from '../src/checks.mjs';
import { cleanButton, frame, instance, snapshot, text, variant, vector } from './fixtures.mjs';

const NOW = new Date(2026, 2, 14, 12, 0, 0);

function audit(s) {
  return runAudit(s, { now: NOW });
}

function only(report, check) {
  return report.findings.filter(function (f) { return f.check === check; });
}

function has(list, severity, re) {
  return list.some(function (f) { return f.severity === severity && re.test(f.title); });
}

function names(list) {
  return list.map(function (f) { return f.severity + ': ' + f.title; }).join('\n');
}

const label = function () { return text('Label'); };

test('clean set: no findings at all', function () {
  const r = audit(cleanButton());
  assert.equal(r.findings.length, 0, names(r.findings));
  assert.deepEqual(r.counts.bySeverity, { error: 0, warning: 0, info: 0 });
  assert.equal(r.variantCount, 6);
  assert.equal(r.variantPropertyCount, 2);
  assert.equal(r.otherPropertyCount, 3);
  assert.equal(r.date, '2026-03-14');
});

test('every finding is serialisable and points at nodes or explains why not', function () {
  const r = audit(namingSet());
  assert.doesNotThrow(function () { JSON.stringify(r); });
  for (const f of r.findings) {
    assert.ok(['error', 'warning', 'info'].indexOf(f.severity) !== -1);
    assert.ok(Array.isArray(f.nodeIds));
    assert.ok(f.title.length > 0);
  }
});

// ---------------------------------------------------------------- matrix

test('matrix: missing and duplicate combinations', function () {
  const s = snapshot('Chip', [
    variant({ Size: 'sm', State: 'Default' }, [label()]),
    variant({ Size: 'sm', State: 'Hover' }, [label()]),
    variant({ Size: 'md', State: 'Default' }, [label()]),
    variant({ Size: 'md', State: 'Default' }, [label()]), // duplicate
    // md + Hover missing
  ]);
  const m = only(audit(s), 'matrix');
  assert.ok(has(m, 'error', /^Duplicate combination: Size=md, State=Default$/), names(m));
  assert.ok(has(m, 'warning', /^Missing combination: Size=md, State=Hover$/), names(m));
  const dup = m.find(function (f) { return /Duplicate/.test(f.title); });
  assert.equal(dup.nodeIds.length, 2);
});

test('matrix: sparse sets report gaps as info, not warnings', function () {
  const s = snapshot('Badge', [
    variant({ Type: 'A', Tone: 'x', Size: 'sm' }, [label()]),
    variant({ Type: 'B', Tone: 'y', Size: 'md' }, [label()]),
  ]);
  const m = only(audit(s), 'matrix');
  assert.ok(m.length > 0);
  assert.ok(m.every(function (f) { return f.severity === 'info'; }), names(m));
});

test('matrix: unparsable variant name and missing property value are errors', function () {
  const s = snapshot('Tag', [
    variant({ Size: 'sm' }, [label()]),
    variant({ Size: 'md' }, [label()], { name: 'Tag copy', unparsable: true }),
    variant({ Tone: 'red' }, [label()]),
  ]);
  const m = only(audit(s), 'matrix');
  assert.ok(has(m, 'error', /not in Property=Value form/), names(m));
  assert.ok(has(m, 'error', /has no value for/), names(m));
});

test('matrix: many gaps are capped and summarised', function () {
  const vs = [];
  for (let i = 0; i < 10; i++) vs.push(variant({ A: 'a' + i, B: 'b' + i }, [label()]));
  const m = only(audit(snapshot('Big', vs)), 'matrix');
  assert.ok(has(m, 'info', /^\d+ more missing combinations$/), names(m));
  assert.ok(m.length <= 31);
});

// ---------------------------------------------------------------- naming

function namingSet() {
  return snapshot('Input', [
    variant({ Size: 'md', state: 'Default', Disabled: 'True', Selected: 'Yes', Variant: 'Primary' }, [label()]),
    variant({ Size: 'md', state: 'Disabled', Disabled: 'False', Selected: 'No', Variant: 'Primay' }, [label()]),
    variant({ Size: 'md', state: 'disabled', Disabled: 'False', Selected: 'No', Variant: 'Primary' }, [label()]),
    variant({ Size: 'md', state: ' Hover', Disabled: 'False', Selected: 'No', Variant: 'Primary' }, [label()]),
  ], {
    Size: { type: 'VARIANT', defaultValue: 'md', variantOptions: ['md'] },
    state: { type: 'VARIANT', defaultValue: 'Default', variantOptions: ['Default', 'Disabled', 'disabled', ' Hover'] },
    Disabled: { type: 'VARIANT', defaultValue: 'False', variantOptions: ['True', 'False'] },
    Selected: { type: 'VARIANT', defaultValue: 'No', variantOptions: ['Yes', 'No'] },
    Variant: { type: 'VARIANT', defaultValue: 'Primary', variantOptions: ['Primary', 'Primay'] },
    'Property 1#3:1': { type: 'BOOLEAN', defaultValue: true },
  });
}

test('naming: casing, stray spaces, near-duplicates, typos, on/off vocabulary', function () {
  const n = only(audit(namingSet()), 'naming');
  assert.ok(has(n, 'error', /"Disabled" and "disabled" in "state" look like the same value/), names(n));
  assert.ok(has(n, 'warning', /Possible typo in "Variant": "Primary" vs "Primay"/), names(n));
  assert.ok(has(n, 'warning', /^Property names mix capitalisation$/), names(n));
  assert.ok(has(n, 'warning', /state value has extra spaces/), names(n));
  assert.ok(has(n, 'warning', /^Values of "state" mix capitalisation$/), names(n));
  assert.ok(has(n, 'warning', /^On\/off properties use different words$/), names(n));
  assert.ok(has(n, 'warning', /^Default property name: "Property 1"$/), names(n));
});

test('naming: on/off values with different capitalisation', function () {
  const s = snapshot('Toggle', [
    variant({ Checked: 'True', Disabled: 'true' }, [label()]),
    variant({ Checked: 'False', Disabled: 'false' }, [label()]),
    variant({ Checked: 'True', Disabled: 'false' }, [label()]),
    variant({ Checked: 'False', Disabled: 'true' }, [label()]),
  ]);
  const n = only(audit(s), 'naming');
  assert.ok(has(n, 'warning', /different capitalisation \(True \/ False\)/), names(n));
});

test('naming: properties that differ only by case are an error', function () {
  const s = snapshot('Card', [variant({ Size: 'md' }, [label()])], {
    Size: { type: 'VARIANT', defaultValue: 'md', variantOptions: ['md'] },
    'size#2:1': { type: 'TEXT', defaultValue: 'x' },
  });
  const n = only(audit(s), 'naming');
  assert.ok(has(n, 'error', /look like the same name/), names(n));
});

test('naming: sizes like sm / md / lg are not typos of each other', function () {
  const s = snapshot('Avatar', [
    variant({ Size: 'sm' }, [label()], { height: 24 }),
    variant({ Size: 'md' }, [label()], { height: 32 }),
    variant({ Size: 'lg' }, [label()], { height: 40 }),
  ]);
  assert.equal(only(audit(s), 'naming').length, 0);
});

// ---------------------------------------------------------------- sizing

test('sizing: height outlier inside one size, and variants without auto layout', function () {
  const s = snapshot('Field', [
    variant({ Size: 'md', State: 'Default' }, [label()], { height: 40 }),
    variant({ Size: 'md', State: 'Hover' }, [label()], { height: 40 }),
    variant({ Size: 'md', State: 'Error' }, [label()], { height: 44 }),
    variant({ Size: 'sm', State: 'Default' }, [label()], { height: 32, autoLayout: false }),
    variant({ Size: 'sm', State: 'Hover' }, [label()], { height: 32 }),
    variant({ Size: 'sm', State: 'Error' }, [label()], { height: 32 }),
  ]);
  const z = only(audit(s), 'sizing');
  const outlier = z.find(function (f) { return /^Size=md: 1 variant is a different height$/.test(f.title); });
  assert.ok(outlier, names(z));
  assert.equal(outlier.severity, 'warning');
  assert.deepEqual(outlier.variants, ['Size=md, State=Error']);
  assert.ok(has(z, 'warning', /^1 variant has no auto layout$/), names(z));
});

test('sizing: a small fixed-size control without text needs no auto layout', function () {
  const s = snapshot('Checkbox', [
    variant({ Checked: 'False', State: 'Default' }, [vector('Check')], { width: 16, height: 16, autoLayout: false }),
    variant({ Checked: 'True', State: 'Default' }, [vector('Check')], { width: 16, height: 16, autoLayout: false }),
  ]);
  const z = only(audit(s), 'sizing');
  assert.ok(!has(z, 'warning', /auto layout/), names(z));
});

test('sizing: a small variant with text still needs auto layout', function () {
  const s = snapshot('Chip', [
    variant({ State: 'Default' }, [label()], { width: 28, height: 20, autoLayout: false }),
    variant({ State: 'Hover' }, [label()], { width: 28, height: 20 }),
  ]);
  const z = only(audit(s), 'sizing');
  assert.ok(has(z, 'warning', /^1 variant has no auto layout$/), names(z));
});

test('sizing: size property detected by its values when not named Size', function () {
  const s = snapshot('Thing', [
    variant({ Scale: 'sm', Tone: 'a' }, [label()]),
    variant({ Scale: 'lg', Tone: 'a' }, [label()]),
  ]);
  assert.equal(findSizeProperty(variantModel(s)), 'Scale');
  const s2 = snapshot('Thing', [
    variant({ State: 'Default' }, [label()]),
    variant({ State: 'Regular' }, [label()]),
  ]);
  assert.equal(findSizeProperty(variantModel(s2)), null);
});

test('sizing: tie in heights is reported once for the group', function () {
  const s = snapshot('Row', [
    variant({ Size: 'md', State: 'A' }, [label()], { height: 40 }),
    variant({ Size: 'md', State: 'B' }, [label()], { height: 48 }),
  ]);
  const z = only(audit(s), 'sizing');
  assert.ok(has(z, 'warning', /^Size=md variants have different heights$/), names(z));
});

// ---------------------------------------------------------------- tokens

test('tokens: hard-coded colours, unstyled text, effects, unbound spacing, grouped per variant', function () {
  const loose = { type: 'SOLID', visible: true, bound: false, hex: '#FF0000' };
  const s = snapshot('Alert', [
    variant({ Tone: 'Danger' }, [
      frame('Content', [
        text('Title', { textStyle: 'none', fills: [loose] }),
        text('Body', { textStyle: 'mixed' }),
        vector('Icon', { strokes: [loose] }),
      ], { looseSpacing: true, looseRadius: true, effects: [{ type: 'DROP_SHADOW', visible: true, bound: false }] }),
    ]),
    variant({ Tone: 'Info' }, [frame('Content', [text('Title')])]),
  ]);
  const t = only(audit(s), 'tokens');
  const danger = t.filter(function (f) { return f.variants[0] === 'Tone=Danger'; });
  const info = t.filter(function (f) { return f.variants[0] === 'Tone=Info'; });
  assert.equal(info.length, 0, names(info));
  assert.ok(has(danger, 'warning', /^2 layers use hard-coded colours$/), names(danger));
  assert.ok(has(danger, 'warning', /^1 text layer has no text style$/), names(danger));
  assert.ok(has(danger, 'warning', /^1 text layer is only partly styled$/), names(danger));
  assert.ok(has(danger, 'warning', /effects without a style/), names(danger));
  const sp = danger.find(function (f) { return /spacing or radius/.test(f.title); });
  assert.equal(sp.severity, 'info');
  assert.ok(sp.items[0].indexOf('Content: padding-top 8, padding-bottom 8, gap 6, radius 6') === 0, sp.items[0]);
  const colours = danger.find(function (f) { return /hard-coded colours/.test(f.title); });
  assert.ok(colours.items.some(function (i) { return i === 'Content / Title: fill #FF0000'; }), colours.items.join('\n'));
});

test('tokens: the same issue in several variants becomes one finding', function () {
  const loose = { type: 'SOLID', visible: true, bound: false, hex: '#111111' };
  const s = snapshot('Pill', [
    variant({ State: 'Default' }, [text('Label', { fills: [loose] })]),
    variant({ State: 'Hover' }, [text('Label', { fills: [loose] })]),
    variant({ State: 'Pressed' }, [text('Label', { fills: [loose] }), text('Hint', { fills: [loose] })]),
  ]);
  const t = only(audit(s), 'tokens');
  assert.equal(t.length, 2, names(t));
  assert.deepEqual(t[0].variants, ['State=Default', 'State=Hover']);
  assert.equal(t[0].nodeIds.length, 2);
  assert.equal(t[1].title, '2 layers use hard-coded colours');
});

test('tokens: hidden paints, image fills, styled layers and instance insides are ignored', function () {
  const s = snapshot('Media', [
    variant({ Kind: 'Photo' }, [
      frame('Image', [], { fills: [{ type: 'IMAGE', visible: true, bound: false }, { type: 'SOLID', visible: false, bound: false, hex: '#000000' }] }),
      instance('Avatar', { mainName: 'Avatar' }),
      text('Caption', { textStyle: 'variables' }),
    ]),
  ]);
  assert.equal(only(audit(s), 'tokens').length, 0);
});

// ---------------------------------------------------------------- properties

test('properties: unused boolean / text / instance swap, and unexplained visibility', function () {
  const mk = function (state, tone, showBadge) {
    return variant({ State: state, Tone: tone }, [
      text('Label', { refs: { characters: 'Label#1:1' } }),
      frame('Badge', [text('Count')], { visible: showBadge }),
    ]);
  };
  const s = snapshot('Tab', [
    mk('Default', 'A', true),
    mk('Default', 'B', false),
    mk('Active', 'A', false),
    mk('Active', 'B', true),
  ], {
    State: { type: 'VARIANT', defaultValue: 'Default', variantOptions: ['Default', 'Active'] },
    Tone: { type: 'VARIANT', defaultValue: 'A', variantOptions: ['A', 'B'] },
    'Label#1:1': { type: 'TEXT', defaultValue: 'Tab' },
    'Show badge#1:2': { type: 'BOOLEAN', defaultValue: false },
    'Leading icon#1:3': { type: 'INSTANCE_SWAP', defaultValue: 'x' },
    'Helper#1:4': { type: 'TEXT', defaultValue: 'x' },
  });
  const p = only(audit(s), 'properties');
  assert.ok(has(p, 'warning', /^Boolean property "Show badge" is not connected/), names(p));
  assert.ok(has(p, 'warning', /^Instance swap property "Leading icon" is not connected/), names(p));
  assert.ok(has(p, 'warning', /^Text property "Helper" is not connected/), names(p));
  assert.ok(!has(p, 'warning', /"Label"/), names(p));
  const vis = p.find(function (f) { return /shown in some variants/.test(f.title); });
  assert.ok(vis, names(p));
  assert.equal(vis.severity, 'info');
  assert.equal(vis.path, 'Badge');
  assert.equal(vis.nodeIds.length, 4);
});

test('properties: visibility that follows a variant property is not flagged', function () {
  const s = snapshot('Button', [
    variant({ State: 'Default' }, [frame('Spinner', [vector('Arc')], { visible: false }), text('Label')]),
    variant({ State: 'Loading' }, [frame('Spinner', [vector('Arc')], { visible: true }), text('Label')]),
    variant({ State: 'Hover' }, [frame('Spinner', [vector('Arc')], { visible: false }), text('Label')]),
  ], { State: { type: 'VARIANT', defaultValue: 'Default', variantOptions: ['Default', 'Loading', 'Hover'] } });
  assert.equal(only(audit(s), 'properties').length, 0);
});

test('properties: unreadable definitions become one info finding', function () {
  const s = snapshot('Broken', [variant({ A: 'x' }, [label()])], null, { definitionsError: 'Figma reported: Component set has existing errors' });
  const p = only(audit(s), 'properties');
  assert.equal(p.length, 1);
  assert.equal(p[0].severity, 'info');
  assert.match(p[0].detail, /existing errors/);
});

// ---------------------------------------------------------------- nested

test('nested: detached-looking frames, local components, missing mains', function () {
  const s = snapshot('List item', [
    variant({ State: 'Default' }, [
      frame('Checkbox', [frame('Box', [])]), // same name as a component on the page
      frame('Size=sm, Type=Check', [vector('Check')]), // kept a variant name after detaching
      frame('Avatar', [instance('Avatar', { mainName: 'Avatar' })]), // wrapper around a real instance: fine
      instance('Row helper', { remote: false, mainId: '5:1', mainName: 'Row helper' }),
      instance('.Private part', { remote: false, mainId: '5:2', mainName: '.Private part' }),
      instance('Ghost', { missing: true }),
      text('Label'),
    ]),
  ], undefined, { componentNames: ['Checkbox', 'Avatar'] });
  const n = only(audit(s), 'nested');
  const detached = n.filter(function (f) { return /detached instance/.test(f.title); });
  assert.equal(detached.length, 2, names(n));
  assert.ok(detached.some(function (f) { return f.path === 'Checkbox'; }));
  assert.ok(detached.some(function (f) { return f.path === 'Size=sm, Type=Check'; }));
  assert.ok(has(n, 'info', /^Uses local component "Row helper"$/), names(n));
  assert.ok(!has(n, 'info', /Private part/), names(n));
  assert.ok(has(n, 'warning', /^1 instance has no main component$/), names(n));
});

// ---------------------------------------------------------------- hygiene

test('hygiene: default layer names, grouped across variants', function () {
  const mk = function (state) {
    return variant({ State: state }, [frame('Frame 12', [vector('Vector'), text('Label')]), frame('Rectangle 3', [])]);
  };
  const s = snapshot('Menu item', [mk('Default'), mk('Hover')]);
  const h = only(audit(s), 'hygiene');
  const frame12 = h.find(function (f) { return f.title === 'Default layer name "Frame 12"'; });
  assert.ok(frame12, names(h));
  assert.equal(frame12.severity, 'warning');
  assert.equal(frame12.nodeIds.length, 2);
  assert.deepEqual(frame12.variants, ['State=Default', 'State=Hover']);
  assert.ok(has(h, 'warning', /"Rectangle 3"/), names(h));
  const bare = h.find(function (f) { return f.title === 'Default layer name "Vector"'; });
  assert.equal(bare.severity, 'info');
  assert.equal(bare.path, 'Frame 12 / Vector');
});

test('findings are ordered by check, then severity', function () {
  const r = audit(namingSet());
  const order = ['matrix', 'naming', 'sizing', 'tokens', 'properties', 'nested', 'hygiene', 'docs'];
  const sev = ['error', 'warning', 'info'];
  for (let i = 1; i < r.findings.length; i++) {
    const a = r.findings[i - 1];
    const b = r.findings[i];
    const ca = order.indexOf(a.check);
    const cb = order.indexOf(b.check);
    assert.ok(ca < cb || (ca === cb && sev.indexOf(a.severity) <= sev.indexOf(b.severity)), a.title + ' / ' + b.title);
  }
});

test('docs: missing description is a warning, missing link is info', function () {
  const none = snapshot('Button', cleanButton().variants, null, { description: '   ', docLinks: [] });
  const d = only(audit(none), 'docs');
  assert.equal(d.length, 2, names(d));
  assert.ok(has(d, 'warning', /^No description$/), names(d));
  assert.ok(has(d, 'info', /^No documentation link$/), names(d));
  for (const f of d) assert.deepEqual(f.nodeIds, [none.set.id]);
  assert.match(d[0].detail, /Assets panel and in Dev Mode/);

  const noDesc = snapshot('Button', cleanButton().variants, null, { description: '' });
  assert.equal(names(only(audit(noDesc), 'docs')), 'warning: No description');
  const noLink = snapshot('Button', cleanButton().variants, null, { docLinks: [] });
  assert.equal(names(only(audit(noLink), 'docs')), 'info: No documentation link');
});

test('docs: description and link present means no findings', function () {
  const r = audit(cleanButton());
  assert.equal(only(r, 'docs').length, 0);
  assert.equal(r.checks[r.checks.length - 1].id, 'docs');
  assert.deepEqual(r.counts.byCheck.docs, { error: 0, warning: 0, info: 0 });
});

test('docs: runs only for design-system components', function () {
  const bare = snapshot('Button', cleanButton().variants, null, { description: '', docLinks: [] });
  const local = runAudit(bare, { now: NOW, fileKind: 'local' });
  assert.ok(!local.checks.some(function (c) { return c.id === 'docs'; }));
  assert.equal(only(local, 'docs').length, 0);
  assert.equal(local.counts.byCheck.docs, undefined);
  const ds = runAudit(bare, { now: NOW, fileKind: 'ds' });
  assert.ok(ds.checks.some(function (c) { return c.id === 'docs'; }));
  assert.equal(only(ds, 'docs').length, 2);
  assert.equal(only(audit(bare), 'docs').length, 2); // 'ds' is the default
});
