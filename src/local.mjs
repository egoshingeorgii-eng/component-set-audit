// Local mode: a local component in a product file. Pure: works on the plain
// data localread.mjs reads from Figma.
//
// A local component is not the reference, so this is about how far it is from
// the design system: what library components it is built on, what was changed
// on them by hand, which variables come from this file instead of a library,
// and how much it is used. The Plugin API tells "from another file" (remote),
// not which library, so the texts say "library", never "design system".

import { plural, uniq } from './util.mjs';

export const LOCAL_CHECKS = [
  { id: 'origin', label: 'Library origin' },
  { id: 'variables', label: 'Variable source' },
];

// Fields of instance.overrides that change colour or size. Text content,
// visibility and swaps are normal use of a component and are not reported.
export const COLOUR_FIELDS = ['fills', 'strokes', 'fillStyleId', 'strokeStyleId'];
export const SIZE_FIELDS = [
  'width', 'height', 'fontSize', 'lineHeight', 'letterSpacing',
  'cornerRadius', 'topLeftRadius', 'topRightRadius', 'bottomLeftRadius', 'bottomRightRadius',
  'paddingLeft', 'paddingRight', 'paddingTop', 'paddingBottom', 'itemSpacing', 'counterAxisSpacing',
  'strokeWeight', 'strokeTopWeight', 'strokeRightWeight', 'strokeBottomWeight', 'strokeLeftWeight',
];

function finding(check, severity, title, o) {
  return {
    check: check,
    severity: severity,
    title: title,
    detail: o.detail || '',
    variants: uniq(o.variants || []),
    path: o.path || '',
    items: o.items || [],
    nodeIds: uniq(o.nodeIds || []),
  };
}

// Colour paints that are neither bound to a variable nor covered by a style.
export function hardcodedPaints(paints, styled) {
  if (styled) return [];
  return (paints || []).filter(function (p) {
    return p.visible && !p.bound && (p.type === 'SOLID' || /^GRADIENT/.test(p.type));
  });
}

// The override entries that change colour or size. Resizing the instance
// itself (width/height on its root) is how it fits a layout, so it is left out.
export function classifyOverrides(overrides) {
  const colour = [];
  const size = [];
  for (const o of overrides || []) {
    const c = o.fields.filter(function (f) { return COLOUR_FIELDS.indexOf(f) !== -1; });
    const s = o.fields.filter(function (f) {
      if (SIZE_FIELDS.indexOf(f) === -1) return false;
      return !(o.root && (f === 'width' || f === 'height'));
    });
    if (c.length) {
      let hard = null;
      if (o.paints) {
        hard = hardcodedPaints(o.paints.fills, o.paints.fillStyle).length > 0
          || hardcodedPaints(o.paints.strokes, o.paints.strokeStyle).length > 0;
      }
      colour.push({ layer: o.name || 'layer', fields: c, hardcoded: hard });
    }
    if (s.length) size.push({ layer: o.name || 'layer', fields: s });
  }
  return { colour: colour, size: size };
}

function libraryNames(local) {
  return uniq(local.instances.filter(function (i) { return i.remote; }).map(function (i) { return i.name; }));
}

// thin: only library instances (and layout frames around them);
// composite: library instances plus own layers or local components;
// own: no library components inside.
export function wrapperKind(local) {
  const lib = local.instances.filter(function (i) { return i.remote; }).length;
  const loc = local.instances.length - lib;
  if (!lib) return 'own';
  return loc || local.ownLayers ? 'composite' : 'thin';
}

export function usageText(n) {
  if (typeof n !== 'number') return '';
  if (!n) return 'not used in this file yet';
  return 'used ' + n + (n === 1 ? ' time' : ' times') + ' in this file';
}

function listNames(names) {
  if (names.length <= 3) return names.join(', ');
  return names.slice(0, 3).join(', ') + ' and ' + (names.length - 3) + ' more';
}

// One plain line, in the form designers write by hand:
// "Wraps Button v2 (library) · used 14 times in this file".
export function originLine(local) {
  const kind = wrapperKind(local);
  const names = libraryNames(local);
  let head;
  if (kind === 'thin') head = 'Wraps ' + listNames(names) + ' (library)';
  else if (kind === 'composite') head = 'Built on ' + listNames(names) + ' (library) + own layers';
  else head = 'No library components inside';
  const usage = usageText(local.usage);
  return usage ? head + ' · ' + usage : head;
}

function changeLabel(c) {
  const how = c.hardcoded === true ? ' (hardcoded)' : c.hardcoded === false ? ' (variable or style)' : '';
  return c.layer + ': ' + c.fields.join(', ') + how;
}

function groupBy(list, keyOf) {
  const out = {};
  const order = [];
  for (const x of list) {
    const k = keyOf(x);
    if (!out[k]) { out[k] = []; order.push(k); }
    out[k].push(x);
  }
  return order.map(function (k) { return { key: k, list: out[k] }; });
}

function originFindings(local) {
  const out = [];
  const lib = local.instances.filter(function (i) { return i.remote; });

  const withColour = [];
  const withSize = [];
  for (const inst of lib) {
    const ch = classifyOverrides(inst.overrides);
    if (ch.colour.length) withColour.push({ inst: inst, changes: ch.colour });
    if (ch.size.length) withSize.push({ inst: inst, changes: ch.size });
  }
  for (const g of groupBy(withColour, function (x) { return x.inst.name; })) {
    const hard = g.list.some(function (x) { return x.changes.some(function (c) { return c.hardcoded === true; }); });
    out.push(finding('origin', 'warning', 'Colour changed by hand on ' + g.key, {
      detail: hard
        ? 'A library component got a hardcoded colour here. If the design system lacks this look, it may need a variant.'
        : 'A library component got another colour here. If the design system lacks this look, it may need a variant.',
      variants: g.list.map(function (x) { return x.inst.variant; }),
      items: g.list.reduce(function (acc, x) { return acc.concat(x.changes.map(changeLabel)); }, []),
      nodeIds: g.list.map(function (x) { return x.inst.id; }),
    }));
  }
  for (const g of groupBy(withSize, function (x) { return x.inst.name; })) {
    out.push(finding('origin', 'info', 'Size changed by hand on ' + g.key, {
      detail: 'Font size, radius, padding, gap or stroke of a library component was changed here.',
      variants: g.list.map(function (x) { return x.inst.variant; }),
      items: g.list.reduce(function (acc, x) { return acc.concat(x.changes.map(changeLabel)); }, []),
      nodeIds: g.list.map(function (x) { return x.inst.id; }),
    }));
  }

  // Detached copies: name a library component when the same component is
  // also used here as an instance (detachedInfo gives only its key).
  const byKey = {};
  for (const inst of lib) if (inst.key) byKey[inst.key] = inst.name;
  for (const g of groupBy(local.detached, function (d) {
    return d.type === 'library' ? 'library:' + (byKey[d.componentKey] || '') : 'local:' + (d.componentName || '');
  })) {
    const d0 = g.list[0];
    const name = d0.type === 'library' ? byKey[d0.componentKey] : d0.componentName;
    const title = d0.type === 'library'
      ? (name ? 'Detached from ' + name + ' (library)' : 'Detached from a library component')
      : (name ? 'Detached from ' + name : 'Detached from a local component');
    out.push(finding('origin', d0.type === 'library' ? 'warning' : 'info', title, {
      detail: d0.type === 'library'
        ? 'A detached copy no longer gets library updates. Use an instance, or ask for the missing variant.'
        : 'A detached copy no longer follows its component.',
      variants: g.list.map(function (d) { return d.variant; }),
      items: g.list.map(function (d) { return d.path; }),
      nodeIds: g.list.map(function (d) { return d.id; }),
    }));
  }

  // A thin wrapper that hides the properties of what it wraps.
  if (wrapperKind(local) === 'thin') {
    const hidden = lib.filter(function (i) { return !i.exposed && i.propCount > 0; });
    for (const g of groupBy(hidden, function (i) { return i.name; })) {
      out.push(finding('origin', 'info', 'Properties of ' + g.key + ' are not exposed', {
        detail: 'People who use this component cannot change ' + g.key + '’s ' + plural(g.list[0].propCount, 'property', 'properties')
          + '. If they should, select the instance and turn on "Expose properties from nested instances".',
        variants: g.list.map(function (i) { return i.variant; }),
        nodeIds: g.list.map(function (i) { return i.id; }),
      }));
    }
  }

  if (local.usage === 0) {
    out.push(finding('origin', 'info', 'Not used in this file yet', {
      detail: 'No instances of this component in this file.',
      nodeIds: local.rootIds || [],
    }));
  }
  return out;
}

function variableFindings(local) {
  const out = [];
  const mine = local.variables.filter(function (v) { return !v.remote; })
    .sort(function (a, b) { return b.layers.length - a.layers.length || String(a.name).localeCompare(String(b.name)); });
  for (const v of mine) {
    out.push(finding('variables', 'info', 'Local variable "' + v.name + '"', {
      detail: 'Defined in this file, not in a library. If the design system has this value, use its variable.',
      variants: v.layers.map(function (l) { return l.variant; }),
      items: uniq(v.layers.map(function (l) { return l.path; })),
      nodeIds: v.layers.map(function (l) { return l.id; }),
    }));
  }
  return out;
}

// { checks, findings, origin } added to the audit report in Local mode.
export function localAudit(local) {
  return {
    checks: LOCAL_CHECKS.slice(),
    findings: originFindings(local).concat(variableFindings(local)),
    origin: originLine(local),
  };
}
