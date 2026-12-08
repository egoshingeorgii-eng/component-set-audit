// Plugin entry: wires the UI, the snapshot, the checks and the canvas report.

import { runAudit } from './checks.mjs';
import { toMarkdown } from './markdown.mjs';
import { pageOf, takeSnapshot } from './snapshot.mjs';
import { asSetLike, readLocal, resolveLocalTargets, resolveTarget } from './localread.mjs';
import { agentPrompt, sectionMarkdown, sectionSummary } from './section.mjs';
import { wrapperKind } from './local.mjs';
import { formatDate } from './checks.mjs';
import { plural } from './util.mjs';
import { placeReport, placeSectionReport, placeSummary } from './canvas.mjs';
import { fileKindOf, setSummary, summaryKey } from './summary.mjs';
import { manifestProblem, sourceLabel } from './code.mjs';

let lastSetId = null;
let lastReport = null;
let busy = false;

function post(msg) {
  figma.ui.postMessage(msg);
}

// ---------------------------------------------------------------- file kind
// What is being checked: a component in the design system file, or a local
// component in a product file (next to the flows). Remembered on this
// computer; shown in the summary frame. The checks do not differ yet.

const FILE_KIND_KEY = 'file-kind-v1';
let fileKind = 'ds';

async function loadFileKind() {
  try {
    fileKind = fileKindOf(await figma.clientStorage.getAsync(FILE_KIND_KEY));
  } catch (e) {
    // Default to the design system file.
  }
}
const fileKindReady = loadFileKind();

async function setFileKind(next) {
  fileKind = fileKindOf(next);
  try { await figma.clientStorage.setAsync(FILE_KIND_KEY, fileKind); } catch (e) { /* keep going */ }
  post({ type: 'file-kind', kind: fileKind });
  if (fileKind === 'local') postLocalSelection();
  else auditSelection({ rerun: true });
}

// The short summary frame after every run. A failure here never hides the
// report in the plugin window.
async function writeSummary(targets, summary, key) {
  try {
    await placeSummary(targets, summary, key);
  } catch (e) {
    post({ type: 'toast', message: 'Could not place the summary frame: ' + String((e && e.message) || e) });
  }
}

// ---------------------------------------------------------------- code check
// Settings, loaded manifests and hand-made links live in clientStorage on this
// computer only. The manifest is the only source of code facts.

const CODE_KEY = 'code-check-v1';
const MAX_MANIFESTS = 3;
let codeState = { enabled: false, useStorybook: true, useName: true, manifests: [], active: 0, links: {} };

async function loadCodeState() {
  try {
    const saved = await figma.clientStorage.getAsync(CODE_KEY);
    if (saved && typeof saved === 'object') codeState = Object.assign(codeState, saved);
  } catch (e) {
    // Start with defaults.
  }
}
const codeReady = loadCodeState();

async function saveCodeState() {
  try {
    await figma.clientStorage.setAsync(CODE_KEY, codeState);
  } catch (e) {
    post({ type: 'toast', message: 'Could not save the code check settings: ' + String((e && e.message) || e) });
  }
}

function activeManifest() {
  return codeState.manifests[codeState.active] || null;
}

function codeOptions(set) {
  const m = activeManifest();
  if (!codeState.enabled || !m) return null;
  return {
    manifest: m,
    settings: { useStorybook: codeState.useStorybook, useName: codeState.useName },
    manualLink: codeState.links[set.id] || null,
  };
}

function postCodeState() {
  const m = activeManifest();
  post({
    type: 'code-state',
    enabled: codeState.enabled,
    useStorybook: codeState.useStorybook,
    useName: codeState.useName,
    active: codeState.active,
    manifests: codeState.manifests.map(function (x) {
      return { label: sourceLabel(x), storybook: !!x.source.storybook, count: x.components.length };
    }),
    componentNames: m ? m.components.filter(function (c) { return !c.partOf; }).map(function (c) { return c.name; }) : [],
    link: lastSetId ? (codeState.links[lastSetId] || null) : null,
    hasSet: !!lastSetId,
  });
}

async function onCodeMessage(msg) {
  await codeReady;
  if (msg.type === 'code-load') {
    let m = null;
    try { m = JSON.parse(msg.text); } catch (e) { m = null; }
    const problem = manifestProblem(m);
    if (problem) { post({ type: 'toast', message: problem }); return; }
    // A newer build of the same repo and branch replaces the old one.
    const same = codeState.manifests.findIndex(function (x) { return x.source.repo === m.source.repo && x.source.ref === m.source.ref; });
    if (same !== -1) codeState.manifests.splice(same, 1);
    codeState.manifests.unshift(m);
    codeState.manifests = codeState.manifests.slice(0, MAX_MANIFESTS);
    codeState.active = 0;
    codeState.enabled = true;
    post({ type: 'toast', message: 'Loaded ' + sourceLabel(m) + '.' });
  } else if (msg.type === 'code-settings') {
    codeState.enabled = !!msg.enabled;
    codeState.useStorybook = !!msg.useStorybook;
    codeState.useName = !!msg.useName;
  } else if (msg.type === 'code-active') {
    if (msg.index >= 0 && msg.index < codeState.manifests.length) codeState.active = msg.index;
  } else if (msg.type === 'code-remove') {
    codeState.manifests.splice(codeState.active, 1);
    codeState.active = 0;
  } else if (msg.type === 'code-link') {
    if (!lastSetId) return;
    if (msg.component) codeState.links[lastSetId] = msg.component;
    else delete codeState.links[lastSetId];
  } else {
    return;
  }
  await saveCodeState();
  postCodeState();
  auditSelection({ rerun: true });
}

function isAuditable(node) {
  return !!node && (node.type === 'COMPONENT_SET' || node.type === 'COMPONENT');
}

// target: a component set, or a single component without variants.
async function audit(target) {
  post({ type: 'working', setName: target.name });
  await codeReady;
  await fileKindReady;
  const snapshot = await takeSnapshot(target.type === 'COMPONENT_SET' ? target : asSetLike(target));
  const local = fileKind === 'local' ? await readLocal(target) : null;
  const report = runAudit(snapshot, { now: new Date(), code: codeOptions(target), fileKind: fileKind, local: local });
  lastSetId = target.id;
  lastReport = report;
  postCodeState();
  post({ type: 'report', report: report, markdown: toMarkdown(report) });
  await writeSummary([target], setSummary(report, fileKind), summaryKey('set', [target.id]));
}

async function auditSelection(opts) {
  if (fileKind === 'local') return; // Local mode runs on its button
  if (busy) return;
  busy = true;
  try {
    const r = await resolveTarget(figma.currentPage.selection);
    if (r.target) {
      if (opts.onlyIfChanged && r.target.id === lastSetId) return;
      await audit(r.target);
      return;
    }
    if (opts.onlyIfChanged) return; // keep the current report on screen
    if (opts.rerun && lastSetId) {
      const node = await figma.getNodeByIdAsync(lastSetId);
      if (isAuditable(node)) { await audit(node); return; }
    }
    lastSetId = null;
    lastReport = null;
    post({ type: 'empty', message: r.message });
  } catch (e) {
    post({ type: 'error', message: 'The audit stopped: ' + String((e && e.message) || e) });
  } finally {
    busy = false;
  }
}

// What the plugin itself selected last (Select buttons, a click on a
// component in Local mode). Local mode does not treat it as a new section.
let pluginSelected = '';

function selectionKey(nodes) {
  return nodes.map(function (n) { return n.id; }).sort().join(',');
}

async function selectNodes(ids) {
  const nodes = [];
  for (const id of ids) {
    const n = await figma.getNodeByIdAsync(id);
    if (n && n.type !== 'PAGE' && n.type !== 'DOCUMENT') nodes.push(n);
  }
  if (!nodes.length) {
    post({ type: 'toast', message: 'These layers no longer exist. Run the audit again.' });
    return;
  }
  const page = pageOf(nodes[0]);
  const onPage = nodes.filter(function (n) { return pageOf(n) === page; });
  if (page && page !== figma.currentPage) await figma.setCurrentPageAsync(page);
  pluginSelected = selectionKey(onPage);
  figma.currentPage.selection = onPage;
  figma.viewport.scrollAndZoomIntoView(onPage);
  if (onPage.length < ids.length) post({ type: 'toast', message: 'Some layers no longer exist. Run the audit again.' });
}

async function place() {
  if (!lastSetId || !lastReport) {
    post({ type: 'toast', message: 'Run an audit first.' });
    return;
  }
  const set = await figma.getNodeByIdAsync(lastSetId);
  if (!isAuditable(set)) {
    post({ type: 'toast', message: 'The component is gone. Select it and run the audit again.' });
    return;
  }
  try {
    const page = pageOf(set);
    if (page && page !== figma.currentPage) await figma.setCurrentPageAsync(page);
    const frame = await placeReport(set, lastReport);
    figma.currentPage.selection = [frame];
    figma.viewport.scrollAndZoomIntoView([frame]);
    post({ type: 'toast', message: set.type === 'COMPONENT' ? 'Report placed next to the component.' : 'Report placed next to the set.' });
  } catch (e) {
    post({ type: 'toast', message: 'Could not place the report: ' + String((e && e.message) || e) });
  }
}

// ---------------------------------------------------------------- local mode
// Select a section of local components, press Check, pick issues, copy a
// prompt for an agent, then the report. Nothing runs on selection change.

let localRun = null; // { run, anchorIds, markdown }
let localBusy = false;

async function postLocalSelection() {
  const sel = figma.currentPage.selection;
  const r = await resolveLocalTargets(sel);
  post({
    type: 'local-selection',
    count: r.targets ? r.targets.length : 0,
    label: sel.length === 1 ? sel[0].name : plural(sel.length, 'layer'),
    message: r.message || null,
  });
}

async function runLocal() {
  if (localBusy) return;
  localBusy = true;
  try {
    await codeReady;
    let sel = figma.currentPage.selection.slice();
    // After the plugin selected something itself, Check again means the last section.
    if (localRun && pluginSelected && selectionKey(sel) === pluginSelected) {
      const back = [];
      for (const id of localRun.anchorIds) {
        const n = await figma.getNodeByIdAsync(id);
        if (n) back.push(n);
      }
      if (back.length) sel = back;
    }
    const r = await resolveLocalTargets(sel);
    if (!r.targets) { post({ type: 'local-empty', message: r.message }); return; }
    const now = new Date();
    const components = [];
    for (let i = 0; i < r.targets.length; i++) {
      const t = r.targets[i];
      post({ type: 'local-working', done: i, total: r.targets.length, name: t.name });
      const snapshot = await takeSnapshot(t.type === 'COMPONENT_SET' ? t : asSetLike(t));
      const local = await readLocal(t);
      const report = runAudit(snapshot, { now: now, code: codeOptions(t), fileKind: 'local', local: local });
      components.push({ id: t.id, name: t.name, kind: wrapperKind(local), usage: local.usage, report: report });
    }
    const run = {
      name: sel.length === 1 ? sel[0].name : plural(sel.length, 'layer'),
      file: figma.root.name,
      page: figma.currentPage.name,
      date: formatDate(now),
      components: components,
    };
    const anchors = sel.filter(function (n) { return n.type !== 'PAGE'; });
    localRun = { run: run, anchorIds: anchors.map(function (n) { return n.id; }), markdown: sectionMarkdown(run) };
    post({ type: 'local-report', run: run, markdown: localRun.markdown });
    await writeSummary(anchors, sectionSummary(run), summaryKey('local', localRun.anchorIds));
  } catch (e) {
    post({ type: 'error', message: 'The check stopped: ' + String((e && e.message) || e) });
  } finally {
    localBusy = false;
  }
}

function postPrompt(ids) {
  post({ type: 'prompt-text', text: localRun ? agentPrompt(localRun.run, ids) : '' });
}

async function placeLocal() {
  if (!localRun) { post({ type: 'toast', message: 'Check a section first.' }); return; }
  const anchors = [];
  for (const id of localRun.anchorIds) {
    const n = await figma.getNodeByIdAsync(id);
    if (n) anchors.push(n);
  }
  if (!anchors.length) { post({ type: 'toast', message: 'The checked layers are gone. Check again.' }); return; }
  try {
    const frame = await placeSectionReport(anchors, localRun.run);
    figma.currentPage.selection = [frame];
    figma.viewport.scrollAndZoomIntoView([frame]);
    post({ type: 'toast', message: 'Report placed next to the section.' });
  } catch (e) {
    post({ type: 'toast', message: 'Could not place the report: ' + String((e && e.message) || e) });
  }
}

figma.showUI(__html__, { width: 480, height: 720, themeColors: true, title: 'Component Set Audit' });

figma.ui.onmessage = function (msg) {
  if (!msg || !msg.type) return;
  if (msg.type === 'ready') {
    fileKindReady.then(function () {
      post({ type: 'file-kind', kind: fileKind });
      if (fileKind === 'local') postLocalSelection();
      else auditSelection({});
    });
  } else if (msg.type === 'file-kind') setFileKind(msg.kind);
  else if (msg.type === 'rerun') auditSelection({ rerun: true });
  else if (msg.type === 'local-run') runLocal();
  else if (msg.type === 'prompt-ids') postPrompt(msg.ids || []);
  else if (msg.type === 'local-place') placeLocal();
  else if (msg.type === 'select') selectNodes(msg.nodeIds || []);
  else if (msg.type === 'place') place();
  else if (msg.type === 'close') figma.closePlugin();
  else if (msg.type.indexOf('code-') === 0) onCodeMessage(msg);
};

codeReady.then(postCodeState);

figma.on('selectionchange', function () {
  if (fileKind === 'local') {
    if (localBusy) return;
    if (pluginSelected && selectionKey(figma.currentPage.selection) === pluginSelected) return;
    pluginSelected = '';
    postLocalSelection();
    return;
  }
  auditSelection({ onlyIfChanged: true });
});
