// Runs the built code.js against a tiny fake `figma` global. This does not
// prove the plugin works in Figma; it catches wiring mistakes (typos, wrong
// message names, a crash while reading nodes or drawing the report).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const CODE = readFileSync(join(here, '..', 'code.js'), 'utf8');

let ids = 0;
function node(type, props) {
  ids += 1;
  const n = Object.assign({
    id: '1:' + ids, type: type, name: type, visible: true, parent: null,
    x: 0, y: 0, width: 100, height: 40,
  }, props || {});
  n.pluginData = {};
  n.getPluginData = function (k) { return n.pluginData[k] || ''; };
  n.setPluginData = function (k, v) { n.pluginData[k] = v; };
  n.remove = function () {
    if (n.parent && n.parent.children) n.parent.children = n.parent.children.filter(function (k) { return k !== n; });
    n.parent = null;
    n.removed = true;
  };
  return n;
}

function container(type, props, kids) {
  const n = node(type, props);
  n.children = [];
  n.appendChild = function (c) {
    if (c.parent && c.parent.children) c.parent.children = c.parent.children.filter(function (k) { return k !== c; });
    c.parent = n;
    n.children.push(c);
  };
  for (const k of kids || []) n.appendChild(k);
  n.findAllWithCriteria = function (crit) {
    const out = [];
    (function rec(x) {
      for (const c of x.children || []) {
        if (crit.types.indexOf(c.type) !== -1) out.push(c);
        rec(c);
      }
    })(n);
    return out;
  };
  return n;
}

function frameLike(type, props, kids) {
  return container(type, Object.assign({
    layoutMode: 'HORIZONTAL', fills: [], fillStyleId: '', strokes: [], strokeStyleId: '', effects: [], effectStyleId: '',
    paddingTop: 8, paddingRight: 12, paddingBottom: 8, paddingLeft: 12, itemSpacing: 8, primaryAxisAlignItems: 'MIN',
    topLeftRadius: 6, topRightRadius: 6, bottomRightRadius: 6, bottomLeftRadius: 6,
    boundVariables: {}, componentPropertyReferences: null,
  }, props), kids);
}

function textNode(name, props) {
  return node('TEXT', Object.assign({
    name: name, fills: [], fillStyleId: '', strokes: [], strokeStyleId: '', effects: [], effectStyleId: '',
    textStyleId: '', boundVariables: {}, componentPropertyReferences: null,
    getStyledTextSegments: function () {
      return [{ fills: [{ type: 'SOLID', color: { r: 1, g: 0, b: 0 }, opacity: 1 }], fillStyleId: '', textStyleId: '' }];
    },
  }, props));
}

function buildDocument() {
  const icon = node('INSTANCE', {
    name: 'Icon', componentPropertyReferences: { visible: 'Show icon#1:0' },
    getMainComponentAsync: function () {
      return Promise.resolve({ id: 'lib:1', name: 'Name=Plus', remote: true, parent: { id: 'lib:set', type: 'COMPONENT_SET', name: 'Icon' } });
    },
  });
  const v1 = frameLike('COMPONENT', { name: 'Size=md, State=Default', height: 40, variantProperties: { Size: 'md', State: 'Default' } }, [
    icon, textNode('Label'), frameLike('FRAME', { name: 'Frame 7' }, []),
  ]);
  const v2 = frameLike('COMPONENT', { name: 'Size=md, State=Hover', height: 44, variantProperties: { Size: 'md', State: 'Hover' } }, [
    textNode('Label'),
  ]);
  const v3 = frameLike('COMPONENT', { name: 'Size=md, State=Pressed', height: 40, variantProperties: { Size: 'md', State: 'Pressed' } }, [
    textNode('Label'),
  ]);
  const set = frameLike('COMPONENT_SET', {
    name: 'Button', x: 100, y: 100, width: 400, height: 200,
    componentPropertyDefinitions: {
      Size: { type: 'VARIANT', defaultValue: 'md', variantOptions: ['md'] },
      State: { type: 'VARIANT', defaultValue: 'Default', variantOptions: ['Default', 'Hover', 'Pressed'] },
      'Show icon#1:0': { type: 'BOOLEAN', defaultValue: true },
      'Unused#1:1': { type: 'BOOLEAN', defaultValue: true },
    },
  }, [v1, v2, v3]);
  const section = container('SECTION', { name: 'Buttons', x: 0, y: 0, width: 700, height: 500,
    resizeWithoutConstraints: function (w, h) { this.width = w; this.height = h; } }, [set]);
  const page = container('PAGE', { name: 'Page 1', selection: [] }, [section]);
  return { page: page, section: section, set: set, v1: v1 };
}

function makeFigma(doc) {
  const posted = [];
  const handlers = {};
  const all = {};
  (function index(n) { all[n.id] = n; for (const c of n.children || []) index(c); })(doc.page);
  const figma = {
    currentPage: doc.page,
    root: { name: 'Test file' },
    ui: { postMessage: function (m) { posted.push(m); }, onmessage: null },
    showUI: function () {},
    on: function (ev, fn) { handlers[ev] = fn; },
    closePlugin: function () {},
    clientStorage: {
      data: {},
      getAsync: function (k) { return Promise.resolve(figma.clientStorage.data[k]); },
      setAsync: function (k, v) { figma.clientStorage.data[k] = JSON.parse(JSON.stringify(v)); return Promise.resolve(); },
    },
    getNodeByIdAsync: function (id) { return Promise.resolve(all[id] || null); },
    setCurrentPageAsync: function (p) { figma.currentPage = p; return Promise.resolve(); },
    viewport: { scrollAndZoomIntoView: function () {} },
    loadFontAsync: function (f) { return f.style === 'SemiBold' ? Promise.reject(new Error('no')) : Promise.resolve(); },
    listAvailableFontsAsync: function () { return Promise.resolve([]); },
    createFrame: function () {
      const f = frameLike('FRAME', { layoutMode: 'NONE', fills: [{ type: 'SOLID', color: { r: 1, g: 1, b: 1 } }], clipsContent: true });
      f.resize = function (w, h) { f.width = w; f.height = h; };
      all[f.id] = f;
      return f;
    },
    createText: function () {
      const t = textNode('Text', { characters: '', height: 20 });
      t.resize = function (w, h) { t.width = w; t.height = h; };
      return t;
    },
    createRectangle: function () {
      const r = node('RECTANGLE', { fills: [] });
      r.resize = function (w, h) { r.width = w; r.height = h; };
      return r;
    },
  };
  return { figma: figma, posted: posted, handlers: handlers };
}

function tick() {
  return new Promise(function (r) { setTimeout(r, 0); });
}

test('plugin: audits the selected variant\'s set and places a report in its section', async function () {
  const doc = buildDocument();
  const env = makeFigma(doc);
  doc.page.selection = [doc.v1];
  new Function('figma', '__html__', CODE)(env.figma, '<html></html>');
  assert.equal(typeof env.figma.ui.onmessage, 'function');

  env.figma.ui.onmessage({ type: 'ready' });
  await tick(); await tick();
  const report = env.posted.find(function (m) { return m.type === 'report'; });
  assert.ok(report, JSON.stringify(env.posted));
  const titles = report.report.findings.map(function (f) { return f.title; });
  assert.ok(titles.indexOf('Default layer name "Frame 7"') !== -1, titles.join('\n'));
  assert.ok(titles.some(function (t) { return /Boolean property "Unused"/.test(t); }), titles.join('\n'));
  assert.ok(titles.some(function (t) { return /hard-coded colours/.test(t); }), titles.join('\n'));
  assert.ok(titles.some(function (t) { return /no text style/.test(t); }), titles.join('\n'));
  assert.ok(titles.some(function (t) { return /different height/.test(t); }), titles.join('\n'));
  assert.match(report.markdown, /^# Audit — Button — /);

  const summaries = function () { return doc.section.children.filter(function (c) { return c.pluginData['csa-summary']; }); };
  assert.equal(summaries().length, 1, 'summary frame placed after the run');
  const sum = summaries()[0];
  assert.equal(sum.name, 'Audit summary — Button');
  assert.equal(sum.pluginData['csa-summary'], 'set:' + doc.set.id);
  assert.ok(sum.children.some(function (t) { return t.characters === 'Checked: Button · 3 variants'; }), 'headline');
  assert.ok(sum.children.some(function (t) { return t.characters === 'COMPONENT SET AUDIT · DESIGN SYSTEM'; }), 'eyebrow');
  assert.ok(sum.x >= doc.set.x + doc.set.width, 'no room above inside the section: goes right of the set');

  env.figma.ui.onmessage({ type: 'rerun' });
  for (let i = 0; i < 6; i++) await tick();
  assert.equal(summaries().length, 1, 're-run replaces the summary instead of adding one');
  assert.ok(sum.removed, 'old summary removed');

  env.posted.length = 0;
  env.figma.ui.onmessage({ type: 'file-kind', kind: 'local' });
  for (let i = 0; i < 6; i++) await tick();
  assert.equal(env.figma.clientStorage.data['file-kind-v1'], 'local');
  assert.ok(env.posted.some(function (m) { return m.type === 'file-kind' && m.kind === 'local'; }));
  assert.ok(env.posted.some(function (m) { return m.type === 'local-selection'; }), 'Local mode reports the selection and waits for Check');
  assert.ok(!env.posted.some(function (m) { return m.type === 'report'; }));
  env.figma.ui.onmessage({ type: 'file-kind', kind: 'ds' });
  for (let i = 0; i < 6; i++) await tick();

  env.figma.ui.onmessage({ type: 'select', nodeIds: [doc.v1.id] });
  await tick();
  assert.deepEqual(env.figma.currentPage.selection, [doc.v1]);

  const setChildrenBefore = doc.set.children.length;
  env.figma.ui.onmessage({ type: 'place' });
  await tick(); await tick(); await tick();
  const toast = env.posted.filter(function (m) { return m.type === 'toast'; }).pop();
  assert.equal(toast && toast.message, 'Report placed next to the set.', JSON.stringify(env.posted.slice(-3)));
  const placed = doc.section.children.find(function (c) { return /^Audit — Button — /.test(c.name); });
  assert.ok(placed, 'report frame in the section');
  assert.ok(placed.x >= doc.set.x + doc.set.width, 'right of the set');
  assert.equal(doc.set.children.length, setChildrenBefore, 'set untouched');
  assert.ok(doc.section.width >= placed.x + placed.width, 'section grew to fit');
});

test('plugin: friendly message when nothing useful is selected', async function () {
  const doc = buildDocument();
  const env = makeFigma(doc);
  doc.page.selection = [];
  new Function('figma', '__html__', CODE)(env.figma, '<html></html>');
  env.figma.ui.onmessage({ type: 'ready' });
  await tick();
  const empty = env.posted.find(function (m) { return m.type === 'empty'; });
  assert.ok(empty);
  assert.match(empty.message, /Select a component set/);
});

test('plugin: code check loads a manifest, matches by name, keeps settings and hand-made links', async function () {
  const doc = buildDocument();
  const env = makeFigma(doc);
  doc.page.selection = [doc.v1];
  new Function('figma', '__html__', CODE)(env.figma, '<html></html>');
  env.figma.ui.onmessage({ type: 'ready' });
  await tick(); await tick();

  env.figma.ui.onmessage({ type: 'code-load', text: '{"not":"a manifest"}' });
  await tick(); await tick();
  assert.match(env.posted.filter(function (m) { return m.type === 'toast'; }).pop().message, /not a code manifest/);

  const manifest = {
    format: 'component-set-audit/code-manifest@1',
    source: { repo: 'acme/app', ref: 'main', commit: 'abcdef1234567', commitDate: '2026-03-14T10:00:00Z', storybook: null },
    components: [
      { name: 'Button', kind: 'props', props: [{ name: 'size', origin: 'variants', kind: 'enum', values: ['sm', 'md'] }] },
      { name: 'Badge', kind: 'props', props: [] },
    ],
    figmaLinks: [], warnings: [],
  };
  env.posted.length = 0;
  env.figma.ui.onmessage({ type: 'code-load', text: JSON.stringify(manifest) });
  for (let i = 0; i < 6; i++) await tick();
  const report = env.posted.filter(function (m) { return m.type === 'report'; }).pop();
  assert.ok(report, JSON.stringify(env.posted.map(function (m) { return m.type; })));
  assert.equal(report.report.code.component, 'Button');
  assert.equal(report.report.code.via, 'name');
  assert.ok(report.report.checks.some(function (c) { return c.id === 'code'; }));
  assert.match(report.markdown, /Code: app main @ abcdef123, 14 Mar 2026/);
  const st = env.posted.filter(function (m) { return m.type === 'code-state'; }).pop();
  assert.equal(st.enabled, true);
  assert.deepEqual(st.componentNames, ['Button', 'Badge']);

  env.posted.length = 0;
  env.figma.ui.onmessage({ type: 'code-link', component: 'Badge' });
  for (let i = 0; i < 6; i++) await tick();
  const linked = env.posted.filter(function (m) { return m.type === 'report'; }).pop();
  assert.equal(linked.report.code.component, 'Badge');
  assert.equal(linked.report.code.via, 'manual');
  const saved = env.figma.clientStorage.data['code-check-v1'];
  assert.equal(saved.links[doc.set.id], 'Badge');

  env.posted.length = 0;
  env.figma.ui.onmessage({ type: 'code-settings', enabled: false, useStorybook: true, useName: true });
  for (let i = 0; i < 6; i++) await tick();
  const off = env.posted.filter(function (m) { return m.type === 'report'; }).pop();
  assert.equal(off.report.code, null);
  assert.ok(!off.report.checks.some(function (c) { return c.id === 'code'; }));
});

test('plugin: Local mode audits a single local component that wraps a library one', async function () {
  const remoteMain = { id: 'lib:btn', name: 'State=Default', remote: true, key: 'k-btn', parent: { id: 'lib:set', type: 'COMPONENT_SET', name: 'Button v2' } };
  const btn = node('INSTANCE', {
    name: 'Button v2', isExposedInstance: false, componentProperties: { 'Label#1:0': {}, 'Icon#1:1': {} },
    getMainComponentAsync: function () { return Promise.resolve(remoteMain); },
    fills: [{ type: 'SOLID', color: { r: 1, g: 0, b: 0 }, opacity: 1 }], fillStyleId: '', strokes: [], strokeStyleId: '',
  });
  btn.overrides = [{ id: btn.id, overriddenFields: ['fills', 'width'] }];
  const promo = frameLike('COMPONENT', {
    name: 'Promo button', x: 0, y: 200, width: 200, height: 48,
    componentPropertyDefinitions: {},
    boundVariables: { itemSpacing: { type: 'VARIABLE_ALIAS', id: 'var:local' } },
    getInstancesAsync: function () { return Promise.resolve([{}, {}, {}]); },
  }, [btn]);
  const page = container('PAGE', { name: 'Checkout', selection: [] }, [promo]);
  const env = makeFigma({ page: page });
  env.figma.variables = {
    getVariableByIdAsync: function (id) { return Promise.resolve(id === 'var:local' ? { id: id, name: 'space/m', remote: false } : null); },
  };
  page.selection = [promo];
  env.figma.clientStorage.data['file-kind-v1'] = 'local';
  new Function('figma', '__html__', CODE)(env.figma, '<html></html>');
  env.figma.ui.onmessage({ type: 'ready' });
  for (let i = 0; i < 6; i++) await tick();
  assert.ok(!env.posted.some(function (m) { return m.type === 'report'; }), 'Local mode does not run on its own');
  const sel = env.posted.filter(function (m) { return m.type === 'local-selection'; }).pop();
  assert.equal(sel.count, 1);
  assert.equal(sel.label, 'Promo button');

  env.figma.ui.onmessage({ type: 'local-run' });
  for (let i = 0; i < 12; i++) await tick();
  const done = env.posted.filter(function (m) { return m.type === 'local-report'; }).pop();
  assert.ok(done, JSON.stringify(env.posted.map(function (m) { return m.type + ':' + (m.message || ''); })));
  assert.equal(done.run.components.length, 1);
  assert.equal(done.run.components[0].kind, 'thin');
  const report = { report: done.run.components[0].report, markdown: done.markdown };
  const r = report.report;
  assert.equal(r.single, true);
  assert.equal(r.fileKind, 'local');
  assert.equal(r.origin, 'Wraps Button v2 (library) · used 3 times in this file');
  const ids = r.checks.map(function (c) { return c.id; });
  assert.ok(ids.indexOf('matrix') === -1 && ids.indexOf('docs') === -1, ids.join(','));
  assert.ok(ids.indexOf('origin') !== -1 && ids.indexOf('variables') !== -1, ids.join(','));
  const titles = r.findings.map(function (f) { return f.title; });
  assert.ok(titles.indexOf('Colour changed by hand on Button v2') !== -1, titles.join('\n'));
  assert.ok(titles.indexOf('Properties of Button v2 are not exposed') !== -1, titles.join('\n'));
  assert.ok(titles.indexOf('Local variable "space/m"') !== -1, titles.join('\n'));
  assert.ok(!titles.some(function (t) { return /Property=Value/.test(t); }), 'no matrix error for a single component');
  assert.match(report.markdown, /Single component, no variants/);

  const sum = page.children.find(function (c) { return c.pluginData['csa-summary']; });
  assert.ok(sum, 'summary frame placed');
  assert.ok(sum.children.some(function (t) { return t.characters === 'Checked: Promo button · 1 component'; }), sum.children.map(function (t) { return t.characters; }).join('|'));
  assert.ok(sum.children.some(function (t) { return t.characters === '1 wrapper of a library component'; }), 'kinds line in the summary');
  assert.ok(sum.y + sum.height <= promo.y, 'above the component');

  const colour = r.findings.find(function (f) { return f.title === 'Colour changed by hand on Button v2'; });
  env.figma.ui.onmessage({ type: 'prompt-ids', ids: ['c0:' + colour.id] });
  await tick();
  const prompt = env.posted.filter(function (m) { return m.type === 'prompt-text'; }).pop();
  assert.match(prompt.text, /^Fix 1 issue in Figma: /);
  assert.match(prompt.text, /Colour changed by hand on Button v2/);

  // Selecting a layer from the plugin keeps the checked section for Check again.
  env.figma.ui.onmessage({ type: 'select', nodeIds: [btn.id] });
  await tick();
  assert.deepEqual(page.selection, [btn]);
  env.posted.length = 0;
  env.handlers.selectionchange();
  await tick();
  assert.ok(!env.posted.some(function (m) { return m.type === 'local-selection'; }), 'plugin-made selection is not a new section');
  env.figma.ui.onmessage({ type: 'local-run' });
  for (let i = 0; i < 12; i++) await tick();
  const again = env.posted.filter(function (m) { return m.type === 'local-report'; }).pop();
  assert.equal(again.run.name, 'Promo button', 'Check again uses the last section');
  assert.equal(again.run.components[0].usage, 3);

  env.figma.ui.onmessage({ type: 'local-place' });
  for (let i = 0; i < 8; i++) await tick();
  const toast = env.posted.filter(function (m) { return m.type === 'toast'; }).pop();
  assert.equal(toast.message, 'Report placed next to the section.');
  assert.ok(page.children.some(function (c) { return /^Audit — Promo button — /.test(c.name); }), 'section report frame placed');
});

test('plugin: a selected library instance says where to audit it', async function () {
  const inst = node('INSTANCE', {
    name: 'Button v2',
    getMainComponentAsync: function () { return Promise.resolve({ id: 'lib:btn', name: 'Default', remote: true, parent: null }); },
  });
  const page = container('PAGE', { name: 'P', selection: [] }, [inst]);
  const env = makeFigma({ page: page });
  page.selection = [inst];
  new Function('figma', '__html__', CODE)(env.figma, '<html></html>');
  env.figma.ui.onmessage({ type: 'ready' });
  for (let i = 0; i < 4; i++) await tick();
  const empty = env.posted.find(function (m) { return m.type === 'empty'; });
  assert.match(empty.message, /comes from a library/);
});
