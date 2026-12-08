// Local mode works on a section (or any selection) of local components:
// check them all, pick the issues, copy a prompt for an agent that fixes
// them, then the report. Pure: the run is a list of audit reports.
//
// run: { name, file, page, date, components: [{ id, name, kind, report }] }
// kind: thin | composite | own (local.mjs wrapperKind).

import { toMarkdown, locationLine } from './markdown.mjs';
import { plural } from './util.mjs';

const ITEM_LIMIT = 20;

export function runCounts(run) {
  const c = { error: 0, warning: 0, info: 0 };
  for (const x of run.components) {
    const s = x.report.counts.bySeverity;
    c.error += s.error; c.warning += s.warning; c.info += s.info;
  }
  return c;
}

// "3 wrappers · 2 built on library components · 7 fully local"
export function kindsLine(run) {
  const n = { thin: 0, composite: 0, own: 0 };
  for (const x of run.components) if (n[x.kind] !== undefined) n[x.kind] += 1;
  const parts = [];
  if (n.thin) parts.push(plural(n.thin, 'wrapper') + ' of a library component');
  if (n.composite) parts.push(n.composite + ' built on library components');
  if (n.own) parts.push(n.own + ' fully local');
  return parts.join(' · ');
}

function severityParts(c) {
  const parts = [];
  if (c.error) parts.push(plural(c.error, 'error'));
  if (c.warning) parts.push(plural(c.warning, 'warning'));
  if (c.info) parts.push(c.info + ' info');
  return parts;
}

// For the summary frame (same shape as summary.mjs setSummary).
export function sectionSummary(run) {
  const c = runCounts(run);
  const parts = severityParts(c);
  return {
    name: 'Audit summary — ' + run.name,
    eyebrow: 'Component Set Audit · Local components',
    headline: 'Checked: ' + run.name + ' · ' + plural(run.components.length, 'component'),
    origin: kindsLine(run),
    result: parts.length ? parts.join(' · ') : 'No issues found',
    tone: c.error ? 'error' : c.warning ? 'warning' : parts.length ? 'neutral' : 'ok',
    footer: run.date + ' · Pick issues in the plugin window',
  };
}

export function sectionMarkdown(run) {
  const out = [];
  out.push('# Local components — ' + run.name + ' — ' + run.date);
  out.push('');
  const parts = severityParts(runCounts(run));
  out.push(plural(run.components.length, 'component') + ' · ' + (parts.length ? parts.join(' · ') : 'no issues'));
  const kinds = kindsLine(run);
  if (kinds) out.push(kinds);
  for (const x of run.components) {
    out.push('');
    out.push(toMarkdown(x.report).replace(/^#/gm, '##').replace(/\s+$/, ''));
  }
  return out.join('\n') + '\n';
}

// Finding ids are unique within one report (f1, f2…); in a run they get the
// component's index in front: "c2:f5".
export function runFindingId(componentIndex, findingId) {
  return 'c' + componentIndex + ':' + findingId;
}

function findingBlock(number, f, report) {
  const lines = [number + ' [' + f.severity + '] ' + f.title];
  const pad = '   ';
  if (f.detail) lines.push(pad + f.detail);
  const where = locationLine(f, report.variantCount);
  if (where) lines.push(pad + 'Where: ' + where);
  const items = f.items.slice(0, ITEM_LIMIT);
  for (const it of items) lines.push(pad + '- ' + it);
  if (f.items.length > items.length) lines.push(pad + '- … and ' + (f.items.length - items.length) + ' more');
  if (f.nodeIds.length) lines.push(pad + 'Node ids: ' + f.nodeIds.join(', '));
  return lines.join('\n');
}

// The prompt for an agent with Figma access (MCP), for the picked findings
// only. Returns '' when nothing is picked.
export function agentPrompt(run, pickedIds) {
  const picked = {};
  for (const id of pickedIds || []) picked[id] = true;
  const blocks = [];
  let total = 0;
  run.components.forEach(function (x, ci) {
    const list = x.report.findings.filter(function (f) { return picked[runFindingId(ci, f.id)]; });
    if (!list.length) return;
    const n = blocks.length + 1;
    const head = ['## ' + n + '. ' + x.name + ' (node ' + x.id + ')'];
    if (x.report.origin) head.push(x.report.origin);
    const body = list.map(function (f, i) { return findingBlock(n + '.' + (i + 1), f, x.report); });
    total += list.length;
    blocks.push(head.join('\n') + '\n\n' + body.join('\n\n'));
  });
  if (!total) return '';
  const where = ['file "' + run.file + '"'];
  if (run.page) where.push('page "' + run.page + '"');
  where.push('"' + run.name + '"');
  const intro = [
    'Fix ' + plural(total, 'issue') + ' in Figma: ' + where.join(', ') + '.',
    'They come from Component Set Audit (Local mode, ' + run.date + '): local components in a product file, checked against the libraries they use.',
    '',
    'How to work:',
    '- Use the Figma MCP tools. Every issue lists the node ids of the layers it is about.',
    '- Change only what is listed. Do not detach, rename or restyle anything else.',
    '- Prefer the library’s (design system’s) variables, styles and components over local ones and hardcoded values.',
    '- If a fix needs a design decision (which variable to use, or a variant the library lacks), ask me instead of guessing.',
    '- When done, list what you changed and what you skipped, and why.',
  ];
  return intro.join('\n') + '\n\n' + blocks.join('\n\n') + '\n';
}
