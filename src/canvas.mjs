// Figma side: draw the report as a frame next to the component set, and the
// short summary frame after every run. These frames are the only writes this
// plugin makes. What was checked is never touched; if it sits in a section,
// the frame goes into the same section and the section grows when needed.

import { codeNoteOf, locationLine, reportTitle, severityLabel, summaryLine } from './markdown.mjs';
import { SUMMARY_DATA_KEY, findSpotAbove, unionBox } from './summary.mjs';

const C = {
  bg: { r: 1, g: 1, b: 1 },
  border: { r: 0.886, g: 0.91, b: 0.941 }, // slate-200
  text: { r: 0.059, g: 0.09, b: 0.165 }, // slate-900
  body: { r: 0.2, g: 0.255, b: 0.333 }, // slate-700
  muted: { r: 0.392, g: 0.455, b: 0.545 }, // slate-500
  surface: { r: 0.973, g: 0.98, b: 0.988 }, // slate-50
  error: { r: 0.725, g: 0.11, b: 0.11 },
  errorBg: { r: 0.996, g: 0.949, b: 0.949 },
  warning: { r: 0.706, g: 0.325, b: 0.035 },
  warningBg: { r: 1, g: 0.984, b: 0.922 },
  info: { r: 0.114, g: 0.306, b: 0.847 },
  infoBg: { r: 0.937, g: 0.965, b: 1 },
  ok: { r: 0.082, g: 0.502, b: 0.239 },
  okBg: { r: 0.941, g: 0.992, b: 0.957 },
};

const WIDTH = 800;
const PAD = 40;
const INNER = WIDTH - PAD * 2;
const BADGE_W = 76;
const ROW_GAP = 12;
const TEXT_W = INNER - BADGE_W - ROW_GAP;
const MAX_PER_CHECK = 25;
const MAX_ITEMS = 8;
const GAP_TO_SET = 120;

// Loads Inter (bundled with Figma) and falls back to any family with a
// Regular style. Style names are looked up, never guessed ("Semi Bold" vs
// "SemiBold" differ between font builds).
export async function loadFonts() {
  async function tryLoad(font) {
    try { await figma.loadFontAsync(font); return true; } catch (e) { return false; }
  }
  const families = ['Inter', 'Roboto'];
  for (const family of families) {
    const regular = { family: family, style: 'Regular' };
    if (!(await tryLoad(regular))) continue;
    let medium = regular;
    for (const s of ['Medium']) {
      if (await tryLoad({ family: family, style: s })) { medium = { family: family, style: s }; break; }
    }
    let bold = medium;
    for (const s of ['Semi Bold', 'SemiBold', 'Bold']) {
      if (await tryLoad({ family: family, style: s })) { bold = { family: family, style: s }; break; }
    }
    return { regular: regular, medium: medium, bold: bold };
  }
  const all = await figma.listAvailableFontsAsync();
  const pick = all.find(function (f) { return f.fontName.style === 'Regular'; }) || all[0];
  await figma.loadFontAsync(pick.fontName);
  return { regular: pick.fontName, medium: pick.fontName, bold: pick.fontName };
}

function solid(color) {
  return [{ type: 'SOLID', color: color }];
}

function stack(direction, props) {
  const f = figma.createFrame();
  f.layoutMode = direction;
  f.primaryAxisSizingMode = 'AUTO';
  f.counterAxisSizingMode = 'AUTO';
  f.fills = [];
  f.clipsContent = false;
  f.itemSpacing = props.gap || 0;
  const p = props.pad || [0, 0, 0, 0];
  f.paddingTop = p[0]; f.paddingRight = p[1]; f.paddingBottom = p[2]; f.paddingLeft = p[3];
  if (props.name) f.name = props.name;
  if (props.fill) f.fills = solid(props.fill);
  if (props.radius) f.cornerRadius = props.radius;
  if (props.align) f.counterAxisAlignItems = props.align;
  return f;
}

function text(fonts, chars, opts) {
  const t = figma.createText();
  t.fontName = fonts[opts.weight || 'regular'];
  t.fontSize = opts.size || 14;
  t.lineHeight = { unit: 'PIXELS', value: opts.line || Math.round((opts.size || 14) * 1.45) };
  if (opts.tracking) t.letterSpacing = { unit: 'PERCENT', value: opts.tracking };
  t.characters = chars;
  t.fills = solid(opts.color || C.text);
  if (opts.name) t.name = opts.name;
  if (opts.width) {
    t.resize(opts.width, t.height);
    t.textAutoResize = 'HEIGHT';
  }
  return t;
}

function severityColors(s) {
  if (s === 'error') return { fg: C.error, bg: C.errorBg };
  if (s === 'warning') return { fg: C.warning, bg: C.warningBg };
  return { fg: C.info, bg: C.infoBg };
}

// For vertical stacks: fixed width, height hugs the content.
// resize() resets both axes to FIXED, so the hug is set again after it.
function fixedWidth(frame, w) {
  frame.resize(w, frame.height);
  frame.counterAxisSizingMode = 'FIXED';
  frame.primaryAxisSizingMode = 'AUTO';
}

function summaryTile(fonts, count, label, colors, w) {
  const tile = stack('VERTICAL', { gap: 2, pad: [16, 20, 16, 20], fill: colors.bg, radius: 12, name: label });
  tile.appendChild(text(fonts, String(count), { weight: 'bold', size: 28, line: 36, color: colors.fg, name: 'Count' }));
  tile.appendChild(text(fonts, label, { weight: 'medium', size: 13, line: 18, color: colors.fg, name: 'Label' }));
  fixedWidth(tile, w);
  return tile;
}

function findingRow(fonts, f, report) {
  const row = stack('HORIZONTAL', { gap: ROW_GAP, name: 'Finding' });
  const col = severityColors(f.severity);
  const badge = stack('HORIZONTAL', { pad: [3, 8, 3, 8], fill: col.bg, radius: 6, name: 'Severity' });
  badge.appendChild(text(fonts, severityLabel(f.severity).toUpperCase(), { weight: 'bold', size: 10, line: 16, tracking: 4, color: col.fg }));
  const badgeSlot = stack('HORIZONTAL', { name: 'Severity slot', pad: [1, 0, 0, 0] });
  badgeSlot.appendChild(badge);
  badgeSlot.resize(BADGE_W, badgeSlot.height);
  badgeSlot.primaryAxisSizingMode = 'FIXED';
  badgeSlot.counterAxisSizingMode = 'AUTO';
  row.appendChild(badgeSlot);

  const body = stack('VERTICAL', { gap: 4, name: 'Text' });
  body.appendChild(text(fonts, f.title, { weight: 'medium', size: 14, line: 20, width: TEXT_W, name: 'Title' }));
  const loc = locationLine(f, report.variantCount);
  if (loc) body.appendChild(text(fonts, loc, { size: 12, line: 18, color: C.muted, width: TEXT_W, name: 'Where' }));
  if (f.detail) body.appendChild(text(fonts, f.detail, { size: 13, line: 19, color: C.body, width: TEXT_W, name: 'Detail' }));
  if (f.items.length) {
    const shown = f.items.slice(0, MAX_ITEMS).map(function (i) { return '•  ' + i; });
    if (f.items.length > MAX_ITEMS) shown.push('…and ' + (f.items.length - MAX_ITEMS) + ' more');
    body.appendChild(text(fonts, shown.join('\n'), { size: 12, line: 18, color: C.body, width: TEXT_W, name: 'Items' }));
  }
  fixedWidth(body, TEXT_W);
  row.appendChild(body);
  return row;
}

// The code note: a plain line, not a finding, so it has no severity badge.
function noteRow(fonts, note) {
  const body = stack('VERTICAL', { gap: 4, name: 'Code note' });
  body.appendChild(text(fonts, note.text, { weight: 'medium', size: 14, line: 20, width: INNER, name: 'Note' }));
  if (note.file) body.appendChild(text(fonts, note.file, { size: 12, line: 18, color: C.muted, width: INNER, name: 'File' }));
  fixedWidth(body, INNER);
  return body;
}

function divider() {
  const r = figma.createRectangle();
  r.name = 'Divider';
  r.resize(INNER, 1);
  r.fills = solid(C.border);
  return r;
}

export function buildReportFrame(fonts, report) {
  const root = stack('VERTICAL', { gap: 32, pad: [PAD, PAD, PAD, PAD], fill: C.bg, radius: 16, name: reportTitle(report) });
  root.strokes = solid(C.border);
  root.strokeWeight = 1;
  root.strokeAlign = 'INSIDE';

  const header = stack('VERTICAL', { gap: 8, name: 'Header' });
  header.appendChild(text(fonts, 'COMPONENT SET AUDIT', { weight: 'bold', size: 11, line: 16, tracking: 8, color: C.muted, name: 'Eyebrow' }));
  header.appendChild(text(fonts, reportTitle(report), { weight: 'bold', size: 28, line: 36, width: INNER, name: 'Title' }));
  const meta = summaryLine(report, '  ·  ');
  header.appendChild(text(fonts, meta, { size: 14, line: 20, color: C.muted, width: INNER, name: 'Meta' }));
  root.appendChild(header);

  const c = report.counts.bySeverity;
  const tileW = Math.floor((INNER - 24) / 3);
  const summary = stack('HORIZONTAL', { gap: 12, name: 'Summary' });
  summary.appendChild(summaryTile(fonts, c.error, c.error === 1 ? 'Error' : 'Errors', severityColors('error'), tileW));
  summary.appendChild(summaryTile(fonts, c.warning, c.warning === 1 ? 'Warning' : 'Warnings', severityColors('warning'), tileW));
  summary.appendChild(summaryTile(fonts, c.info, 'Info', severityColors('info'), tileW));
  root.appendChild(summary);

  if (!report.findings.length) {
    const ok = stack('VERTICAL', { gap: 4, pad: [20, 24, 20, 24], fill: C.okBg, radius: 12, name: 'No issues' });
    ok.appendChild(text(fonts, 'No issues found', { weight: 'bold', size: 16, line: 24, color: C.ok }));
    ok.appendChild(text(fonts, 'This set passes every check in this audit.', { size: 14, line: 20, color: C.ok, width: INNER - 48 }));
    fixedWidth(ok, INNER);
    root.appendChild(ok);
  }

  for (const check of report.checks) {
    const list = report.findings.filter(function (f) { return f.check === check.id; });
    const note = check.id === 'code' ? codeNoteOf(report) : null;
    if (!list.length && !note) continue;
    const section = stack('VERTICAL', { gap: 16, name: check.label });
    const head = stack('HORIZONTAL', { gap: 8, name: 'Heading', align: 'CENTER' });
    head.appendChild(text(fonts, check.label, { weight: 'bold', size: 18, line: 26 }));
    const n = report.counts.byCheck[check.id];
    const parts = [];
    if (n.error) parts.push(n.error + ' error' + (n.error === 1 ? '' : 's'));
    if (n.warning) parts.push(n.warning + ' warning' + (n.warning === 1 ? '' : 's'));
    if (n.info) parts.push(n.info + ' info');
    head.appendChild(text(fonts, parts.length ? parts.join(' · ') : 'No issues', { size: 13, line: 26, color: C.muted }));
    section.appendChild(head);
    section.appendChild(divider());
    if (note) section.appendChild(noteRow(fonts, note));
    for (const f of list.slice(0, MAX_PER_CHECK)) section.appendChild(findingRow(fonts, f, report));
    if (list.length > MAX_PER_CHECK) {
      section.appendChild(text(fonts, '+ ' + (list.length - MAX_PER_CHECK) + ' more in the plugin window or the Markdown copy.', { size: 13, line: 19, color: C.muted, width: INNER }));
    }
    fixedWidth(section, INNER);
    root.appendChild(section);
  }

  root.appendChild(text(fonts, 'Generated by Component Set Audit. Read-only check: the component set was not changed.', { size: 12, line: 18, color: C.muted, width: INNER, name: 'Footer' }));
  fixedWidth(root, WIDTH);
  return root;
}

function overlaps(a, b) {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

// Container = nearest section or the page. Anchor = the container's child
// that holds the set (the set itself, or a frame it is nested in).
export function placementContext(set) {
  let anchor = set;
  let container = set.parent;
  while (container && container.type !== 'SECTION' && container.type !== 'PAGE') {
    anchor = container;
    container = container.parent;
  }
  return { container: container, anchor: anchor };
}

// Pure placement: start right of the anchor, step right past anything in the way.
export function findSpot(anchorBox, size, obstacles, gap) {
  const rect = { x: anchorBox.x + anchorBox.width + gap, y: anchorBox.y, width: size.width, height: size.height };
  for (let i = 0; i < 200; i++) {
    const hit = obstacles.find(function (o) { return overlaps(rect, o); });
    if (!hit) return rect;
    rect.x = hit.x + hit.width + gap;
  }
  return rect;
}

export async function placeReport(set, report) {
  const fonts = await loadFonts();
  const frame = buildReportFrame(fonts, report);
  const ctx = placementContext(set);
  const container = ctx.container;
  container.appendChild(frame);
  const obstacles = container.children
    .filter(function (n) { return n.id !== frame.id; })
    .map(function (n) { return { x: n.x, y: n.y, width: n.width, height: n.height }; });
  const spot = findSpot(
    { x: ctx.anchor.x, y: ctx.anchor.y, width: ctx.anchor.width, height: ctx.anchor.height },
    { width: frame.width, height: frame.height },
    obstacles,
    GAP_TO_SET
  );
  frame.x = spot.x;
  frame.y = spot.y;
  if (container.type === 'SECTION') {
    const needW = Math.max(container.width, spot.x + frame.width + 80);
    const needH = Math.max(container.height, spot.y + frame.height + 80);
    if (needW > container.width || needH > container.height) container.resizeWithoutConstraints(needW, needH);
  }
  return frame;
}

// ---------------------------------------------------------------- summary
// A small card that says what was checked and the key numbers, placed above
// what was checked after every run. A re-run on the same set or the same
// screens replaces it.

const SUMMARY_W = 360;
const SUMMARY_PAD = 16;
const SUMMARY_GAP = 32;
const SECTION_TOP = 48; // keep clear of a section's title

function toneColor(tone) {
  if (tone === 'error') return C.error;
  if (tone === 'warning') return C.warning;
  if (tone === 'ok') return C.ok;
  return C.body;
}

export function buildSummaryFrame(fonts, s) {
  const inner = SUMMARY_W - SUMMARY_PAD * 2;
  const root = stack('VERTICAL', { gap: 4, pad: [SUMMARY_PAD, SUMMARY_PAD, SUMMARY_PAD, SUMMARY_PAD], fill: C.bg, radius: 12, name: s.name });
  root.strokes = solid(C.border);
  root.strokeWeight = 1;
  root.strokeAlign = 'INSIDE';
  root.appendChild(text(fonts, s.eyebrow.toUpperCase(), { weight: 'bold', size: 10, line: 14, tracking: 6, color: C.muted, width: inner, name: 'Eyebrow' }));
  root.appendChild(text(fonts, s.headline, { weight: 'bold', size: 14, line: 20, width: inner, name: 'Checked' }));
  if (s.origin) root.appendChild(text(fonts, s.origin, { size: 13, line: 19, color: C.body, width: inner, name: 'Origin' }));
  root.appendChild(text(fonts, s.result, { weight: 'medium', size: 13, line: 19, color: toneColor(s.tone), width: inner, name: 'Result' }));
  root.appendChild(text(fonts, s.footer, { size: 11, line: 16, color: C.muted, width: inner, name: 'Footer' }));
  fixedWidth(root, SUMMARY_W);
  return root;
}

// targets: the checked layers (the set). Returns the frame.
export async function placeSummary(targets, summary, key) {
  const first = placementContext(targets[0]);
  const container = first.container;
  for (const old of container.children.slice()) {
    let mark = '';
    try { mark = old.getPluginData(SUMMARY_DATA_KEY); } catch (e) { mark = ''; }
    if (mark === key) old.remove();
  }
  const anchors = [];
  for (const t of targets) {
    const ctx = placementContext(t);
    if (ctx.container !== container) continue;
    if (anchors.indexOf(ctx.anchor) === -1) anchors.push(ctx.anchor);
  }
  const box = unionBox(anchors.map(function (a) { return { x: a.x, y: a.y, width: a.width, height: a.height }; }));

  const fonts = await loadFonts();
  const frame = buildSummaryFrame(fonts, summary);
  frame.setPluginData(SUMMARY_DATA_KEY, key);
  container.appendChild(frame);
  const obstacles = container.children
    .filter(function (n) { return n.id !== frame.id; })
    .map(function (n) { return { x: n.x, y: n.y, width: n.width, height: n.height }; });
  const size = { width: frame.width, height: frame.height };
  const spot = findSpotAbove(box, size, obstacles, SUMMARY_GAP, container.type === 'SECTION' ? SECTION_TOP : undefined)
    || findSpot(box, size, obstacles, SUMMARY_GAP);
  frame.x = spot.x;
  frame.y = spot.y;
  if (container.type === 'SECTION') {
    const needW = Math.max(container.width, spot.x + frame.width + 80);
    const needH = Math.max(container.height, spot.y + frame.height + 80);
    if (needW > container.width || needH > container.height) container.resizeWithoutConstraints(needW, needH);
  }
  return frame;
}

// ---------------------------------------------------------------- section report
// Local mode: one frame with a report per component, right of the section.

export async function placeSectionReport(anchorNodes, run) {
  const fonts = await loadFonts();
  const root = stack('VERTICAL', { gap: 48, name: 'Audit — ' + run.name + ' — ' + run.date });
  for (const x of run.components) root.appendChild(buildReportFrame(fonts, x.report));
  const first = placementContext(anchorNodes[0]);
  const container = first.container;
  const anchors = [];
  for (const n of anchorNodes) {
    const ctx = placementContext(n);
    if (ctx.container === container && anchors.indexOf(ctx.anchor) === -1) anchors.push(ctx.anchor);
  }
  const box = unionBox(anchors.map(function (a) { return { x: a.x, y: a.y, width: a.width, height: a.height }; }));
  container.appendChild(root);
  const obstacles = container.children
    .filter(function (n) { return n.id !== root.id; })
    .map(function (n) { return { x: n.x, y: n.y, width: n.width, height: n.height }; });
  const spot = findSpot(box, { width: root.width, height: root.height }, obstacles, GAP_TO_SET);
  root.x = spot.x;
  root.y = spot.y;
  if (container.type === 'SECTION') {
    const needW = Math.max(container.width, spot.x + root.width + 80);
    const needH = Math.max(container.height, spot.y + root.height + 80);
    if (needW > container.width || needH > container.height) container.resizeWithoutConstraints(needW, needH);
  }
  return root;
}
