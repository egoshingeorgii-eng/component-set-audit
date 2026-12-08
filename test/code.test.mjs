import { test } from 'node:test';
import assert from 'node:assert/strict';

import { runAudit } from '../src/checks.mjs';
import { checkCode, codeNote, libraryLabel, manifestProblem, matchSet, sourceLabel } from '../src/code.mjs';
import { variantModel } from '../src/checks.mjs';
import { toMarkdown } from '../src/markdown.mjs';
import { snapshot, variant, vector, text } from './fixtures.mjs';

function manifest() {
  return {
    format: 'component-set-audit/code-manifest@1',
    source: { repo: 'acme/app', ref: 'main', commit: 'c0ffee42b7d1e9a3', commitDate: '2026-03-14T10:00:00+01:00' },
    components: [
      { name: 'CheckboxV2', kind: 'props', props: [
        { name: 'checked', origin: 'library', kind: 'boolean', values: ['true', 'false'] },
        { name: 'disabled', origin: 'library', kind: 'boolean', values: ['true', 'false'] },
        { name: 'indeterminate', origin: 'library', kind: 'boolean', values: ['true', 'false'] },
      ] },
      { name: 'ButtonV2', kind: 'props', props: [
        { name: 'disabled', origin: 'dom', kind: 'boolean', values: ['true', 'false'] },
        { name: 'processing', origin: 'own', kind: 'boolean', values: ['true', 'false'] },
        { name: 'size', origin: 'variants', kind: 'enum', values: ['sm', 'md', 'lg', '2xl'] },
        { name: 'variant', origin: 'variants', kind: 'enum', values: ['default', 'ghost', 'outline'] },
      ] },
      { name: 'SelectV2', kind: 'parts', parts: ['SelectV2Trigger', 'SelectV2Item'], props: [] },
      { name: 'SelectV2Trigger', kind: 'props', partOf: 'SelectV2', props: [] },
      { name: 'Badge', kind: 'props', props: [] },
    ],
    figmaLinks: [
      { nodeId: '1:1', component: 'CheckboxV2', storybookComponent: null, candidates: [], via: 'stories/Checkbox/_checkbox.tsx FIGMA.checkbox' },
      { nodeId: '2:2', component: null, storybookComponent: 'BadgeV2', candidates: [], via: 'stories/Badge/_badge.tsx FIGMA.set' },
    ],
    warnings: [],
  };
}

function checkboxSet(id) {
  const s = snapshot('Checkbox v2', [
    variant({ Checked: 'False', State: 'Default' }, [vector('Check')], { width: 16, height: 16 }),
    variant({ Checked: 'True', State: 'Focused' }, [vector('Check')], { width: 16, height: 16 }),
    variant({ Checked: 'Indeterminate', State: 'Disabled' }, [vector('Check')], { width: 16, height: 16 }),
  ]);
  s.set.id = id || '1:1';
  return s;
}

const ON = { useStorybook: true, useName: true };

test('manifest: rejects other files, labels the source', function () {
  assert.ok(manifestProblem({ hello: 1 }));
  assert.equal(manifestProblem(manifest()), null);
  assert.equal(sourceLabel(manifest()), 'app main @ c0ffee42b, 14 Mar 2026');
});

test('match: Storybook link by node id, but only when names agree', function () {
  const m = manifest();
  assert.equal(matchSet({ id: '1:1', name: 'Checkbox v2' }, m, ON).via, 'storybook');
  // Same id in another file, unrelated set: the link is ignored.
  const other = matchSet({ id: '1:1', name: 'Avatar' }, m, ON);
  assert.equal(other.component, null);
});

test('match: by name when Storybook links are off; manual link wins', function () {
  const m = manifest();
  const r = matchSet({ id: '9:9', name: 'Checkbox v2' }, m, { useStorybook: false, useName: true });
  assert.equal(r.via, 'name');
  assert.equal(r.component.name, 'CheckboxV2');
  assert.equal(matchSet({ id: '9:9', name: 'Checkbox v2' }, m, { useStorybook: false, useName: false }).component, null);
  const manual = matchSet({ id: '1:1', name: 'Checkbox v2' }, m, ON, 'ButtonV2');
  assert.equal(manual.via, 'manual');
  assert.equal(manual.component.name, 'ButtonV2');
});

test('code: checkbox matches; Indeterminate maps to its own boolean prop, states map to props or CSS', function () {
  const s = checkboxSet();
  const res = checkCode(s, variantModel(s), { manifest: manifest(), settings: ON });
  assert.equal(res.summary.component, 'CheckboxV2');
  const warnings = res.findings.filter(function (f) { return f.severity !== 'info'; });
  assert.deepEqual(warnings.map(function (f) { return f.title; }), []);
});

test('code: missing state prop, Figma values not in code, code values not in Figma', function () {
  const s = snapshot('Button v2', [
    variant({ Size: 'md', Type: 'Default', State: 'Default' }, [text('Label')]),
    variant({ Size: 'xl', Type: 'Ghost', State: 'Hover' }, [text('Label')]),
    variant({ Size: 'md', Type: 'Default', State: 'Loading' }, [text('Label')]),
    variant({ Size: 'md', Type: 'Default', State: 'Invalid' }, [text('Label')]),
  ]);
  const res = checkCode(s, variantModel(s), { manifest: manifest(), settings: ON });
  const titles = res.findings.map(function (f) { return f.severity + ': ' + f.title; });
  assert.ok(titles.indexOf('warning: "Size": 1 value is not in code') !== -1, titles.join('\n'));
  assert.ok(titles.indexOf('warning: 1 state has no matching prop in ButtonV2') !== -1, titles.join('\n'));
  const state = res.findings.find(function (f) { return /no matching prop/.test(f.title); });
  assert.deepEqual(state.items, ['State=Invalid (expected a prop like invalid)']);
  assert.ok(titles.some(function (t) { return /^info: Code size has 3 values Figma does not$/.test(t); }), titles.join('\n'));
  assert.ok(titles.some(function (t) { return /^info: Code variant has 1 value Figma does not$/.test(t); }), titles.join('\n'));
});

test('code: parts vs one set, Storybook-only wrapper, no match', function () {
  const sel = snapshot('Select v2', [variant({ State: 'Default' }, [text('Value')]), variant({ State: 'Hover' }, [text('Value')])]);
  const r1 = checkCode(sel, variantModel(sel), { manifest: manifest(), settings: ON });
  assert.ok(r1.findings.some(function (f) { return /from parts/.test(f.title); }));

  const badge = snapshot('Badge v2', [variant({ Color: 'Blue' }, [text('Label')])]);
  badge.set.id = '2:2';
  const r2 = checkCode(badge, variantModel(badge), { manifest: manifest(), settings: ON });
  assert.equal(r2.summary.component, null);
  assert.ok(r2.findings.some(function (f) { return f.severity === 'warning' && /only as a Storybook wrapper: BadgeV2/.test(f.title); }));

  const lone = snapshot('Lonely thing', [variant({ State: 'Default' }, [text('x')])]);
  const r3 = checkCode(lone, variantModel(lone), { manifest: manifest(), settings: ON });
  assert.ok(r3.findings.some(function (f) { return /No matching component in code/.test(f.title); }));
});

test('runAudit: the Code section appears only with a manifest, and shows in the summary line', function () {
  const s = checkboxSet();
  const off = runAudit(s, { now: new Date(2026, 2, 14) });
  assert.ok(!off.checks.some(function (c) { return c.id === 'code'; }));
  assert.equal(off.code, null);
  const on = runAudit(s, { now: new Date(2026, 2, 14), code: { manifest: manifest(), settings: ON } });
  assert.ok(on.checks.some(function (c) { return c.id === 'code'; }));
  assert.ok(/Code: app main @ c0ffee42b, 14 Mar 2026 → CheckboxV2 \(Storybook link\)/.test(toMarkdown(on)), toMarkdown(on).slice(0, 300));
});

// ---------------------------------------------------------- one-line note
// The line designers write by hand next to a set.

function noteManifest() {
  return {
    format: 'component-set-audit/code-manifest@1',
    source: { repo: 'acme/app', ref: 'main', commit: 'c0ffee42b7d1e9a3', commitDate: '2026-03-14T10:00:00+01:00' },
    components: [
      { name: 'SelectItem', file: 'Select.tsx', line: 114, kind: 'props', wraps: ['@radix-ui/react-select'], uses: [], props: [] },
      { name: 'Select', file: 'Select.tsx', line: 10, kind: 'props', wraps: [], uses: ['SelectItem'], props: [] },
      { name: 'Command', file: 'Command.tsx', line: 20, kind: 'parts', parts: ['CommandInput', 'CommandItem'], wraps: ['cmdk'], uses: [], props: [] },
      { name: 'CommandInput', file: 'Command.tsx', line: 40, kind: 'props', partOf: 'Command', wraps: ['cmdk'], uses: [], props: [] },
      { name: 'CommandItem', file: 'Command.tsx', line: 110, kind: 'props', partOf: 'Command', wraps: ['cmdk'], uses: [], props: [] },
      { name: 'Checkbox', file: 'Checkbox.tsx', line: 5, kind: 'props', wraps: ['@radix-ui/react-checkbox', '@base-ui/react/use-render'], uses: [], props: [] },
      { name: 'Combobox', file: 'Combobox.tsx', line: 94, kind: 'props', wraps: [], uses: ['Popover', 'Command', 'CommandInput', 'CommandItem'], props: [] },
      { name: 'CheckboxCombobox', file: 'CheckboxCombobox.tsx', line: 219, kind: 'props', wraps: [], uses: ['CommandInput', 'CommandItem', 'Tooltip', 'Checkbox', 'Popover'], props: [] },
      { name: 'Popover', file: 'Popover.tsx', line: 1, kind: 'props', wraps: ['@radix-ui/react-popover'], uses: [], props: [] },
      { name: 'Tooltip', file: 'Tooltip.tsx', line: 1, kind: 'props', wraps: ['@radix-ui/react-tooltip'], uses: [], props: [] },
      { name: 'SelectV2', file: 'v2/Select.tsx', line: 8, kind: 'parts', wraps: ['@base-ui/react/select'], uses: [],
        parts: ['SelectV2Content', 'SelectV2Group', 'SelectV2Item', 'SelectV2Label', 'SelectV2Trigger', 'SelectV2Value', 'SelectV2Icon'], props: [] },
    ],
    figmaLinks: [{ nodeId: '1:1', component: 'Checkbox', storybookComponent: null, candidates: [], via: 'Checkbox/_c.tsx FIGMA.set' }],
    warnings: [],
  };
}

function note(name) {
  const m = noteManifest();
  return codeNote(m, m.components.find(function (c) { return c.name === name; }));
}

test('note: library labels read like a designer writes them', function () {
  assert.equal(libraryLabel('@radix-ui/react-select'), 'Radix Select');
  assert.equal(libraryLabel('@base-ui/react/checkbox'), 'Base UI Checkbox');
  assert.equal(libraryLabel('cmdk'), 'cmdk');
});

test('note: built on a library, used in; composites list what they render, parts folded into the owner', function () {
  assert.equal(note('SelectItem'), 'SelectItem \u2190 Radix Select (used in Select)');
  assert.equal(note('CommandItem'), 'CommandItem \u2190 cmdk (used in Combobox, CheckboxCombobox)');
  assert.equal(note('CheckboxCombobox'), 'CheckboxCombobox = Command + Checkbox');
  assert.equal(note('Command'), 'Command \u2190 cmdk (parts: Input, Item; used in Combobox, CheckboxCombobox)');
  // Helper hooks are not a base; Checkbox is used in a composite.
  assert.equal(note('Checkbox'), 'Checkbox \u2190 Radix Checkbox (used in CheckboxCombobox)');
  assert.equal(note('SelectV2'), 'SelectV2 \u2190 Base UI Select (parts: Content, Group, Item, Label, Trigger, Value +1 more)');
});

test('note: in the Code summary with file and line, at the top of the check in Markdown; none without a match', function () {
  const m = noteManifest();
  const s = snapshot('Checkbox', [variant({ State: 'Default' }, [vector('Check')], { width: 16, height: 16 })]);
  s.set.id = '1:1';
  const res = checkCode(s, variantModel(s), { manifest: m, settings: ON });
  assert.equal(res.summary.via, 'storybook');
  assert.equal(res.summary.note, 'Checkbox \u2190 Radix Checkbox (used in CheckboxCombobox)');
  assert.equal(res.summary.file, 'Checkbox.tsx:5');
  // Not a finding: it adds nothing to the counts.
  assert.ok(!res.findings.some(function (f) { return /\u2190/.test(f.title); }));

  const report = runAudit(s, { now: new Date(2026, 2, 14), code: { manifest: m, settings: ON } });
  const md = toMarkdown(report);
  assert.ok(md.indexOf('## Code\n\nCheckbox \u2190 Radix Checkbox (used in CheckboxCombobox) \u2014 `Checkbox.tsx:5`\n') !== -1, md);

  const manual = checkCode(s, variantModel(s), { manifest: m, settings: ON, manualLink: 'CommandItem' });
  assert.equal(manual.summary.file, 'Command.tsx:110');

  const lone = snapshot('Lonely thing', [variant({ State: 'Default' }, [text('x')])]);
  const none = checkCode(lone, variantModel(lone), { manifest: m, settings: ON });
  assert.equal(none.summary.note, null);
  assert.ok(toMarkdown(runAudit(lone, { now: new Date(2026, 2, 14), code: { manifest: m, settings: ON } })).indexOf('\u2014 `') === -1);
});
