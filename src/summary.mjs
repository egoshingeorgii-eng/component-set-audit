// The short "what was checked" frame that appears on the canvas after every
// run, and the Design system / Local switch. Pure:
// canvas.mjs draws what this returns.

import { plural } from './util.mjs';

// What is being checked: a design system component or a local component in a
// product file. Only recorded for now: the checks do not differ yet.
export const FILE_KINDS = ['ds', 'local'];
const FILE_KIND_LABEL = { ds: 'Design system', local: 'Local component' };

export function fileKindOf(value) {
  return FILE_KINDS.indexOf(value) !== -1 ? value : 'ds';
}

export function fileKindLabel(kind) {
  return FILE_KIND_LABEL[fileKindOf(kind)];
}

// Plugin data key on the summary frame. Its value says what was checked, so a
// re-run replaces the frame for the same set or the same screens.
export const SUMMARY_DATA_KEY = 'csa-summary';

export function summaryKey(kind, ids) {
  return kind + ':' + ids.slice().sort().join(',');
}

function severityParts(c) {
  const parts = [];
  if (c.error) parts.push(plural(c.error, 'error'));
  if (c.warning) parts.push(plural(c.warning, 'warning'));
  if (c.info) parts.push(c.info + ' info');
  return parts;
}

// { name, eyebrow, headline, origin, result, tone, footer }. tone: error | warning | ok | neutral.
export function setSummary(report, fileKind) {
  const c = report.counts.bySeverity;
  const parts = severityParts(c);
  return {
    name: 'Audit summary — ' + report.setName,
    eyebrow: 'Component Set Audit · ' + fileKindLabel(fileKind),
    headline: 'Checked: ' + report.setName + ' · ' + (report.single ? 'single component' : plural(report.variantCount, 'variant')),
    origin: report.origin || '',
    result: parts.length ? parts.join(' · ') : 'No issues found',
    tone: c.error ? 'error' : c.warning ? 'warning' : parts.length ? 'neutral' : 'ok',
    footer: report.date + ' · Full list in the plugin window',
  };
}

// The box around several layers.
export function unionBox(boxes) {
  const x = Math.min.apply(null, boxes.map(function (b) { return b.x; }));
  const y = Math.min.apply(null, boxes.map(function (b) { return b.y; }));
  const r = Math.max.apply(null, boxes.map(function (b) { return b.x + b.width; }));
  const btm = Math.max.apply(null, boxes.map(function (b) { return b.y + b.height; }));
  return { x: x, y: y, width: r - x, height: btm - y };
}

function overlaps(a, b) {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

// Above the anchor, left-aligned with it, stepping up past anything in the
// way. Sets grow right and down, so above stays clear of them.
// Returns null when the spot would go above minY (the top of a section).
export function findSpotAbove(anchorBox, size, obstacles, gap, minY) {
  const rect = { x: anchorBox.x, y: anchorBox.y - gap - size.height, width: size.width, height: size.height };
  for (let i = 0; i < 200; i++) {
    if (typeof minY === 'number' && rect.y < minY) return null;
    const hit = obstacles.find(function (o) { return overlaps(rect, o); });
    if (!hit) return rect;
    rect.y = hit.y - gap - size.height;
  }
  return null;
}
