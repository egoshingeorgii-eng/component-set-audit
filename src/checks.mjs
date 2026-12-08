// Pure audit logic. Input: a plain, serialisable snapshot of a component set
// (see snapshot.mjs for how it is read from Figma, and test/fixtures.mjs for
// hand-made examples). Output: a report with findings. No Figma API here.

import { checkCode } from './code.mjs';
import { casingStyle, defaultLayerName, firstLetterCase, hasStraySpaces, isDefaultPropertyName, looksLikeTypo, looksLikeVariantName, normalizeToken, parseVariantName, plural, quote, round, showSpaces, stripPropertyId, uniq } from './util.mjs';
import { localAudit } from './local.mjs';

export const CHECKS = [
  { id: 'matrix', label: 'Variant matrix' },
  { id: 'naming', label: 'Naming' },
  { id: 'sizing', label: 'Sizing and auto layout' },
  { id: 'tokens', label: 'Tokens and styles' },
  { id: 'properties', label: 'Component properties' },
  { id: 'nested', label: 'Nested instances' },
  { id: 'hygiene', label: 'Layer hygiene' },
  { id: 'docs', label: 'Documentation' },
];

export const CODE_CHECK = { id: 'code', label: 'Code' };

export const SEVERITIES = ['error', 'warning', 'info'];

export const LIMITS = {
  matrixSize: 10000,
  missingListed: 30,
  itemsPerFinding: 200,
};

function finding(check, severity, title, opts) {
  const o = opts || {};
  return {
    check: check,
    severity: severity,
    title: title,
    detail: o.detail || '',
    variants: o.variants || [],
    path: o.path || '',
    items: (o.items || []).slice(0, LIMITS.itemsPerFinding),
    nodeIds: uniq(o.nodeIds || []),
  };
}

// ---------------------------------------------------------------------------
// Tree walking

// Calls visit(node, pathSegments) for every layer of a variant, root first.
// Paths are names from the variant root; repeated sibling names get " [2]",
// " [3]"… so the same layer can be matched across variants.
export function walkVariant(variant, visit) {
  function rec(node, path) {
    visit(node, path);
    if (!node.children) return;
    const seen = {};
    for (const child of node.children) {
      seen[child.name] = (seen[child.name] || 0) + 1;
      const seg = seen[child.name] > 1 ? child.name + ' [' + seen[child.name] + ']' : child.name;
      rec(child, path.concat([seg]));
    }
  }
  rec(variant.root, []);
}

export function pathLabel(path) {
  return path.length ? path.join(' / ') : 'Variant root';
}

// ---------------------------------------------------------------------------
// Variant property model

export function readVariantProps(variant) {
  if (variant.props) return variant.props;
  return parseVariantName(variant.name);
}

export function variantModel(snapshot) {
  const defs = snapshot.set.definitions;
  const order = [];
  const options = {};
  if (defs) {
    for (const raw of Object.keys(defs)) {
      const d = defs[raw];
      if (d.type !== 'VARIANT') continue;
      order.push(raw);
      options[raw] = (d.variantOptions || []).slice();
    }
  }
  for (const v of snapshot.variants) {
    const props = readVariantProps(v);
    if (!props) continue;
    for (const k of Object.keys(props)) {
      if (order.indexOf(k) === -1) {
        order.push(k);
        options[k] = [];
      }
      if (options[k].indexOf(props[k]) === -1) options[k].push(props[k]);
    }
  }
  return { order: order, options: options };
}

function comboKey(order, props) {
  return order.map(function (p) { return p + '=' + props[p]; }).join(', ');
}

// ---------------------------------------------------------------------------
// 1. Variant matrix

function checkMatrix(snapshot, model) {
  const out = [];
  const valid = [];
  for (const v of snapshot.variants) {
    const props = readVariantProps(v);
    if (!props) {
      out.push(finding('matrix', 'error', 'Variant name is not in Property=Value form', {
        detail: 'Figma cannot read properties from ' + quote(v.name) + ', so this variant cannot be picked from an instance.',
        variants: [v.name], nodeIds: [v.id],
      }));
      continue;
    }
    const missingProps = model.order.filter(function (p) { return !(p in props); });
    if (missingProps.length) {
      out.push(finding('matrix', 'error', 'Variant has no value for ' + missingProps.join(', '), {
        detail: 'Every variant needs a value for every variant property.',
        variants: [v.name], nodeIds: [v.id],
      }));
      continue;
    }
    valid.push({ v: v, props: props });
  }

  const byKey = new Map();
  for (const x of valid) {
    const key = comboKey(model.order, x.props);
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(x.v);
  }
  for (const entry of byKey) {
    const key = entry[0];
    const list = entry[1];
    if (list.length < 2) continue;
    out.push(finding('matrix', 'error', 'Duplicate combination: ' + key, {
      detail: plural(list.length, 'variant') + ' share these values. Instances can only reach one of them.',
      variants: list.map(function (v) { return v.name; }),
      nodeIds: list.map(function (v) { return v.id; }),
    }));
  }

  if (!model.order.length) return out;
  let total = 1;
  for (const p of model.order) total *= Math.max(1, model.options[p].length);
  if (total > LIMITS.matrixSize) {
    out.push(finding('matrix', 'info', 'Matrix too large to list gaps', {
      detail: 'The properties allow ' + total + ' combinations; gaps are not listed above ' + LIMITS.matrixSize + '.',
    }));
    return out;
  }

  const missing = [];
  function rec(i, acc) {
    if (i === model.order.length) {
      const key = comboKey(model.order, acc);
      if (!byKey.has(key)) missing.push(key);
      return;
    }
    const p = model.order[i];
    for (const val of model.options[p]) {
      acc[p] = val;
      rec(i + 1, acc);
    }
  }
  rec(0, {});
  if (!missing.length) return out;

  const present = byKey.size;
  const coverage = present / total;
  const sparse = coverage < 0.5;
  const severity = sparse ? 'info' : 'warning';
  const detail = sparse
    ? 'Only ' + Math.round(coverage * 100) + '% of combinations exist, so gaps are probably intentional. Worth a quick look.'
    : present + ' of ' + total + ' combinations exist.';
  const shown = missing.slice(0, LIMITS.missingListed);
  for (const key of shown) {
    out.push(finding('matrix', severity, 'Missing combination: ' + key, { detail: detail }));
  }
  if (missing.length > shown.length) {
    out.push(finding('matrix', severity, (missing.length - shown.length) + ' more missing combinations', {
      detail: 'Not listed one by one to keep the report readable.',
      items: missing.slice(shown.length),
    }));
  }
  return out;
}

// ---------------------------------------------------------------------------
// 2. Naming

const BOOLEAN_FAMILIES = [
  { id: 'True / False', words: ['true', 'false'] },
  { id: 'Yes / No', words: ['yes', 'no'] },
  { id: 'On / Off', words: ['on', 'off'] },
];

function propertyNames(snapshot, model) {
  const defs = snapshot.set.definitions;
  const names = [];
  if (defs) {
    for (const raw of Object.keys(defs)) {
      names.push({ raw: raw, name: defs[raw].type === 'VARIANT' ? raw : stripPropertyId(raw), type: defs[raw].type });
    }
  }
  for (const p of model.order) {
    if (!names.some(function (n) { return n.raw === p; })) names.push({ raw: p, name: p, type: 'VARIANT' });
  }
  return names;
}

function variantsWith(snapshot, prop, value) {
  return snapshot.variants.filter(function (v) {
    const props = readVariantProps(v);
    return props && props[prop] === value;
  });
}

function checkNaming(snapshot, model) {
  const out = [];
  const names = propertyNames(snapshot, model);

  // Property names
  for (const n of names) {
    if (hasStraySpaces(n.name)) {
      out.push(finding('naming', 'warning', 'Property name has extra spaces: ' + showSpaces(n.name), {
        detail: 'Leading, trailing or double spaces make the property hard to match in code and in instance overrides.',
      }));
    }
    if (isDefaultPropertyName(n.name)) {
      out.push(finding('naming', 'warning', 'Default property name: ' + quote(n.name.trim()), {
        detail: 'Rename it to say what it controls (for example State or Size).',
      }));
    }
  }
  const byCase = { Capitalised: [], lowercase: [] };
  for (const n of names) {
    const c = firstLetterCase(n.name);
    if (c) byCase[c].push(n.name.trim());
  }
  if (byCase.Capitalised.length && byCase.lowercase.length) {
    out.push(finding('naming', 'warning', 'Property names mix capitalisation', {
      detail: 'Pick one style for every property name.',
      items: ['Capitalised: ' + byCase.Capitalised.join(', '), 'lowercase: ' + byCase.lowercase.join(', ')],
    }));
  }
  const byNorm = {};
  for (const n of names) {
    const k = normalizeToken(n.name);
    (byNorm[k] = byNorm[k] || []).push(n.name);
  }
  for (const k of Object.keys(byNorm)) {
    const list = uniq(byNorm[k]);
    if (list.length > 1) {
      out.push(finding('naming', 'error', 'Properties look like the same name: ' + list.map(showSpaces).join(', '), {
        detail: 'They differ only in capitalisation, spaces or separators.',
      }));
    }
  }

  // Variant values, per property
  const boolUse = [];
  for (const p of model.order) {
    const values = model.options[p];
    for (const val of values) {
      if (hasStraySpaces(val)) {
        const vs = variantsWith(snapshot, p, val);
        out.push(finding('naming', 'warning', p + ' value has extra spaces: ' + showSpaces(val), {
          detail: 'Spaces around a value are easy to miss and break matching with code.',
          variants: vs.map(function (v) { return v.name; }),
          nodeIds: vs.map(function (v) { return v.id; }),
        }));
      }
    }
    const styles = {};
    for (const val of values) {
      const st = casingStyle(val);
      if (st) (styles[st] = styles[st] || []).push(val);
    }
    if (Object.keys(styles).length > 1) {
      out.push(finding('naming', 'warning', 'Values of ' + quote(p) + ' mix capitalisation', {
        detail: 'Use one style for all values of a property.',
        items: Object.keys(styles).map(function (st) { return st + ': ' + styles[st].join(', '); }),
      }));
    }
    for (let i = 0; i < values.length; i++) {
      for (let j = i + 1; j < values.length; j++) {
        const a = values[i];
        const b = values[j];
        const vs = variantsWith(snapshot, p, a).concat(variantsWith(snapshot, p, b));
        const ids = vs.map(function (v) { return v.id; });
        const vnames = vs.map(function (v) { return v.name; });
        if (normalizeToken(a) === normalizeToken(b)) {
          out.push(finding('naming', 'error', quote(a) + ' and ' + quote(b) + ' in ' + quote(p) + ' look like the same value', {
            detail: 'They differ only in capitalisation, spaces or separators, which splits the matrix in two.',
            variants: vnames, nodeIds: ids,
          }));
        } else if (looksLikeTypo(a, b)) {
          out.push(finding('naming', 'warning', 'Possible typo in ' + quote(p) + ': ' + quote(a) + ' vs ' + quote(b), {
            detail: 'The two values are one or two letters apart.',
            variants: vnames, nodeIds: ids,
          }));
        }
      }
    }
    const lower = values.map(function (v) { return v.trim().toLowerCase(); });
    for (const fam of BOOLEAN_FAMILIES) {
      if (lower.length && lower.every(function (v) { return fam.words.indexOf(v) !== -1; })) {
        boolUse.push({ prop: p, family: fam.id, casing: values.map(casingStyle).join('/'), values: values });
      }
    }
  }
  const families = uniq(boolUse.map(function (b) { return b.family; }));
  if (families.length > 1) {
    out.push(finding('naming', 'warning', 'On/off properties use different words', {
      detail: 'Pick one pair (for example True / False) for every on/off property.',
      items: boolUse.map(function (b) { return b.prop + ': ' + b.values.join(' / '); }),
    }));
  }
  for (const fam of families) {
    const same = boolUse.filter(function (b) { return b.family === fam; });
    const casings = uniq(same.map(function (b) { return b.casing; }));
    if (casings.length > 1) {
      out.push(finding('naming', 'warning', 'On/off values use different capitalisation (' + fam + ')', {
        items: same.map(function (b) { return b.prop + ': ' + b.values.join(' / '); }),
      }));
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// 3. Sizing and auto layout

const SIZE_WORDS = ['xxs', '2xs', 'xs', 's', 'sm', 'small', 'm', 'md', 'medium', 'l', 'lg', 'large', 'xl', 'xxl', '2xl', '3xl', '4xl', 'mini', 'tiny', 'compact', 'default', 'regular', 'big', 'huge'];
const STRONG_SIZE_WORDS = ['xxs', '2xs', 'xs', 's', 'sm', 'small', 'm', 'md', 'medium', 'l', 'lg', 'large', 'xl', 'xxl', '2xl', '3xl'];

export function findSizeProperty(model) {
  for (const p of model.order) {
    if (/size/i.test(p)) return p;
  }
  for (const p of model.order) {
    const vals = model.options[p].map(function (v) { return v.trim().toLowerCase(); });
    if (vals.length < 2) continue;
    if (!vals.every(function (v) { return SIZE_WORDS.indexOf(v) !== -1; })) continue;
    if (vals.some(function (v) { return STRONG_SIZE_WORDS.indexOf(v) !== -1; })) return p;
  }
  return null;
}

const SMALL_CONTROL_MAX = 32;

function isSmallTextless(variant) {
  if (variant.width > SMALL_CONTROL_MAX || variant.height > SMALL_CONTROL_MAX) return false;
  let hasText = false;
  walkVariant(variant, function (node) {
    if (node.type === 'TEXT') hasText = true;
  });
  return !hasText;
}

function checkSizing(snapshot, model) {
  const out = [];
  const sizeProp = findSizeProperty(model);
  if (sizeProp) {
    for (const val of model.options[sizeProp]) {
      const group = variantsWith(snapshot, sizeProp, val);
      if (group.length < 2) continue;
      const counts = {};
      for (const v of group) {
        const h = round(v.height);
        counts[h] = (counts[h] || 0) + 1;
      }
      const heights = Object.keys(counts);
      if (heights.length < 2) continue;
      heights.sort(function (a, b) { return counts[b] - counts[a]; });
      const top = heights[0];
      const tie = counts[heights[1]] === counts[top];
      const label = sizeProp + '=' + val;
      if (tie) {
        out.push(finding('sizing', 'warning', label + ' variants have different heights', {
          detail: 'Variants of one size should share a height. There is no clear majority, so check which is right.',
          items: group.map(function (v) { return v.name + ': ' + round(v.height) + ' px'; }),
          variants: group.map(function (v) { return v.name; }),
          nodeIds: group.map(function (v) { return v.id; }),
        }));
        continue;
      }
      const outliers = group.filter(function (v) { return String(round(v.height)) !== top; });
      out.push(finding('sizing', 'warning', label + ': ' + plural(outliers.length, 'variant is', 'variants are') + ' a different height', {
        detail: 'Most ' + label + ' variants are ' + top + ' px tall.',
        items: outliers.map(function (v) { return v.name + ': ' + round(v.height) + ' px'; }),
        variants: outliers.map(function (v) { return v.name; }),
        nodeIds: outliers.map(function (v) { return v.id; }),
      }));
    }
  }

  // A small fixed-size control with no text (checkbox box, radio dot, status
  // dot, icon) has nothing to grow around, so it does not need auto layout.
  const noAuto = snapshot.variants.filter(function (v) {
    if (v.root.layoutMode && v.root.layoutMode !== 'NONE') return false;
    return !isSmallTextless(v);
  });
  if (noAuto.length) {
    out.push(finding('sizing', 'warning', noAuto.length === snapshot.variants.length
      ? 'No variant uses auto layout'
      : plural(noAuto.length, 'variant has', 'variants have') + ' no auto layout', {
      detail: 'Without auto layout, padding and gaps are not defined and the component will not grow with its content.',
      variants: noAuto.map(function (v) { return v.name; }),
      nodeIds: noAuto.map(function (v) { return v.id; }),
    }));
  }
  return out;
}

// ---------------------------------------------------------------------------
// 4. Tokens and styles (grouped per variant)

const SPACING_LABELS = {
  paddingTop: 'padding-top', paddingRight: 'padding-right', paddingBottom: 'padding-bottom', paddingLeft: 'padding-left',
  itemSpacing: 'gap', counterAxisSpacing: 'row gap',
};
const RADIUS_KEYS = ['topLeftRadius', 'topRightRadius', 'bottomRightRadius', 'bottomLeftRadius'];

function describeColor(p) {
  if (p.type === 'SOLID') return p.hex || 'solid colour';
  return 'gradient';
}

function unboundSpacing(node) {
  const parts = [];
  const sp = node.spacing || {};
  const pads = ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'];
  const loose = pads.filter(function (k) { return sp[k] && sp[k].value > 0 && !sp[k].bound; });
  const allFour = loose.length === 4;
  if (allFour && pads.every(function (k) { return sp[k].value === sp.paddingTop.value; })) {
    parts.push('padding ' + sp.paddingTop.value);
  } else {
    for (const k of loose) parts.push(SPACING_LABELS[k] + ' ' + sp[k].value);
  }
  for (const k of ['itemSpacing', 'counterAxisSpacing']) {
    if (sp[k] && sp[k].value > 0 && !sp[k].bound) parts.push(SPACING_LABELS[k] + ' ' + sp[k].value);
  }
  const r = node.radius || {};
  const looseR = RADIUS_KEYS.filter(function (k) { return r[k] && r[k].value > 0 && !r[k].bound; });
  if (looseR.length === 4 && RADIUS_KEYS.every(function (k) { return r[k].value === r.topLeftRadius.value; })) {
    parts.push('radius ' + r.topLeftRadius.value);
  } else {
    for (const k of looseR) parts.push(k.replace('Radius', ' radius') + ' ' + r[k].value);
  }
  return parts;
}

function checkTokens(snapshot) {
  const out = [];
  for (const v of snapshot.variants) {
    const colors = { items: [], ids: [] };
    const effects = { items: [], ids: [] };
    const spacing = { items: [], ids: [] };
    const texts = { items: [], ids: [] };
    const partial = { items: [], ids: [] };
    walkVariant(v, function (node, path) {
      if (node.type === 'INSTANCE') return; // its insides belong to its own component
      const where = pathLabel(path);
      const kinds = [['fills', 'fill', node.fillStyle], ['strokes', 'stroke', node.strokeStyle]];
      for (const k of kinds) {
        if (k[2]) continue;
        const loose = (node[k[0]] || []).filter(function (p) {
          return p.visible !== false && !p.bound && (p.type === 'SOLID' || /^GRADIENT/.test(p.type));
        });
        if (loose.length) {
          colors.items.push(where + ': ' + k[1] + ' ' + uniq(loose.map(describeColor)).join(', '));
          colors.ids.push(node.id);
        }
      }
      if (!node.effectStyle) {
        const loose = (node.effects || []).filter(function (e) { return e.visible !== false && !e.bound; });
        if (loose.length) {
          effects.items.push(where + ': ' + uniq(loose.map(function (e) { return e.type.toLowerCase().replace(/_/g, ' '); })).join(', '));
          effects.ids.push(node.id);
        }
      }
      const sp = unboundSpacing(node);
      if (sp.length) {
        spacing.items.push(where + ': ' + sp.join(', '));
        spacing.ids.push(node.id);
      }
      if (node.type === 'TEXT') {
        if (node.textStyle === 'none') { texts.items.push(where); texts.ids.push(node.id); }
        if (node.textStyle === 'mixed') { partial.items.push(where); partial.ids.push(node.id); }
      }
    });
    const base = { variants: [v.name] };
    if (colors.items.length) {
      out.push(finding('tokens', 'warning', plural(colors.items.length, 'layer uses', 'layers use') + ' hard-coded colours', Object.assign({
        detail: 'Not bound to a colour variable or a colour style.', items: colors.items, nodeIds: colors.ids,
      }, base)));
    }
    if (effects.items.length) {
      out.push(finding('tokens', 'warning', plural(effects.items.length, 'layer has', 'layers have') + ' effects without a style', Object.assign({
        detail: 'Shadows and blurs are not from an effect style or variables.', items: effects.items, nodeIds: effects.ids,
      }, base)));
    }
    if (texts.items.length) {
      out.push(finding('tokens', 'warning', plural(texts.items.length, 'text layer has', 'text layers have') + ' no text style', Object.assign({
        detail: 'Font, size and line height are set by hand.', items: texts.items, nodeIds: texts.ids,
      }, base)));
    }
    if (partial.items.length) {
      out.push(finding('tokens', 'warning', plural(partial.items.length, 'text layer is', 'text layers are') + ' only partly styled', Object.assign({
        detail: 'Some characters use a text style and some do not.', items: partial.items, nodeIds: partial.ids,
      }, base)));
    }
    if (spacing.items.length) {
      out.push(finding('tokens', 'info', plural(spacing.items.length, 'layer has', 'layers have') + ' spacing or radius not bound to variables', Object.assign({
        detail: 'Padding, gap and corner radius are typed in rather than taken from variables.', items: spacing.items, nodeIds: spacing.ids,
      }, base)));
    }
  }
  return mergeIdentical(out);
}

// Variants usually repeat the same layers, so the same issue shows up in
// each of them. Findings with the same title and the same layer list are
// merged into one that names every affected variant.
function mergeIdentical(list) {
  const byKey = new Map();
  for (const f of list) {
    const key = f.title + '\n' + f.items.join('\n');
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, f);
    } else {
      prev.variants = prev.variants.concat(f.variants);
      prev.nodeIds = uniq(prev.nodeIds.concat(f.nodeIds));
    }
  }
  return Array.from(byKey.values());
}

// ---------------------------------------------------------------------------
// 5. Component properties

function collectLayers(snapshot) {
  // [{ variant, node, path, key }]
  const rows = [];
  for (const v of snapshot.variants) {
    walkVariant(v, function (node, path) {
      rows.push({ variant: v, node: node, path: path, key: path.join(' / ') });
    });
  }
  return rows;
}

function checkProperties(snapshot, layers) {
  const out = [];
  const defs = snapshot.set.definitions;
  if (!defs) {
    out.push(finding('properties', 'info', 'Component properties could not be read', {
      detail: snapshot.set.definitionsError || 'Figma did not return property definitions for this set, so unused properties were not checked.',
    }));
  } else {
    const used = {};
    for (const row of layers) {
      const refs = row.node.refs;
      if (!refs) continue;
      for (const k of Object.keys(refs)) used[refs[k]] = true;
    }
    const kindLabel = { BOOLEAN: 'Boolean', TEXT: 'Text', INSTANCE_SWAP: 'Instance swap' };
    for (const raw of Object.keys(defs)) {
      const d = defs[raw];
      if (!kindLabel[d.type]) continue;
      if (used[raw]) continue;
      out.push(finding('properties', 'warning', kindLabel[d.type] + ' property ' + quote(stripPropertyId(raw)) + ' is not connected to any layer', {
        detail: 'Changing it on an instance does nothing. Connect it to a layer or remove it.',
      }));
    }
  }

  // Visibility that changes across variants without a boolean property.
  const model = variantModel(snapshot);
  const byKey = new Map();
  for (const row of layers) {
    if (!row.path.length) continue;
    if (!byKey.has(row.key)) byKey.set(row.key, []);
    byKey.get(row.key).push(row);
  }
  for (const entry of byKey) {
    const rows = entry[1];
    if (rows.length < 2) continue;
    const vis = uniq(rows.map(function (r) { return r.node.visible !== false; }));
    if (vis.length < 2) continue;
    if (rows.some(function (r) { return r.node.refs && r.node.refs.visible; })) continue;
    // Visibility that follows a variant property (e.g. a spinner shown only
    // in State=Loading) is the variant doing its job, not a missing property.
    const explained = model.order.some(function (p) {
      const map = {};
      for (const r of rows) {
        const props = readVariantProps(r.variant);
        if (!props) return false;
        const val = props[p];
        const visible = r.node.visible !== false;
        if (val in map && map[val] !== visible) return false;
        map[val] = visible;
      }
      return true;
    });
    if (explained) continue;
    const hidden = rows.filter(function (r) { return r.node.visible === false; });
    out.push(finding('properties', 'info', 'Layer is shown in some variants and hidden in others', {
      detail: 'Hidden in ' + hidden.length + ' of ' + rows.length + ' variants, with no boolean property and no single variant property explaining it. A boolean property may be clearer.',
      path: entry[0],
      variants: hidden.map(function (r) { return r.variant.name; }),
      nodeIds: rows.map(function (r) { return r.node.id; }),
    }));
  }
  return out;
}

// ---------------------------------------------------------------------------
// 6. Nested instances

function checkNested(snapshot, layers) {
  const out = [];
  const known = {};
  for (const n of snapshot.componentNames || []) known[n.trim().toLowerCase()] = n;
  for (const row of layers) {
    if (row.node.type === 'INSTANCE' && row.node.instance) {
      const i = row.node.instance;
      if (i.setName) known[i.setName.trim().toLowerCase()] = i.setName;
      else if (i.mainName && !looksLikeVariantName(i.mainName)) known[i.mainName.trim().toLowerCase()] = i.mainName;
    }
  }

  const detached = new Map();
  const local = new Map();
  const missing = [];
  for (const row of layers) {
    const n = row.node;
    if (!row.path.length) continue;
    if ((n.type === 'FRAME' || n.type === 'GROUP') && n.children && n.children.length) {
      let reason = null;
      if (looksLikeVariantName(n.name)) {
        reason = 'Named like a variant (' + n.name + ')';
      } else if (known[n.name.trim().toLowerCase()]) {
        const onlyInstance = n.children.length === 1 && n.children[0].type === 'INSTANCE';
        if (!onlyInstance) reason = 'Same name as the component ' + quote(known[n.name.trim().toLowerCase()]);
      }
      if (reason) {
        const key = row.key + '|' + reason;
        if (!detached.has(key)) detached.set(key, { reason: reason, path: row.key, rows: [] });
        detached.get(key).rows.push(row);
      }
    }
    if (n.type === 'INSTANCE') {
      const i = n.instance || {};
      if (i.missing) {
        missing.push(row);
      } else if (i.remote === false) {
        const name = i.setName || i.mainName || n.name;
        if (/^[._]/.test(name)) continue; // ".Part" / "_Part": private building blocks, local on purpose
        const key = i.setId || i.mainId || name;
        if (!local.has(key)) local.set(key, { name: name, rows: [] });
        local.get(key).rows.push(row);
      }
    }
  }
  for (const d of detached.values()) {
    out.push(finding('nested', 'warning', 'Frame looks like a detached instance', {
      detail: d.reason + '. If it was detached, replace it with an instance so it keeps receiving updates.',
      path: d.path,
      variants: d.rows.map(function (r) { return r.variant.name; }),
      nodeIds: d.rows.map(function (r) { return r.node.id; }),
    }));
  }
  if (missing.length) {
    out.push(finding('nested', 'warning', plural(missing.length, 'instance has', 'instances have') + ' no main component', {
      detail: 'The component they came from was deleted or is unavailable.',
      items: missing.map(function (r) { return r.variant.name + ' → ' + pathLabel(r.path); }),
      variants: uniq(missing.map(function (r) { return r.variant.name; })),
      nodeIds: missing.map(function (r) { return r.node.id; }),
    }));
  }
  for (const l of local.values()) {
    out.push(finding('nested', 'info', 'Uses local component ' + quote(l.name), {
      detail: plural(l.rows.length, 'instance') + ' of a component from this file, not from a library. Fine if that is intended.',
      variants: uniq(l.rows.map(function (r) { return r.variant.name; })),
      nodeIds: l.rows.map(function (r) { return r.node.id; }),
    }));
  }
  return out;
}

// ---------------------------------------------------------------------------
// 7. Layer hygiene

function checkHygiene(snapshot, layers) {
  const out = [];
  const groups = new Map();
  for (const row of layers) {
    if (!row.path.length) continue;
    if (row.node.type === 'INSTANCE') continue;
    const kind = defaultLayerName(row.node.name);
    if (!kind) continue;
    if (!groups.has(row.key)) groups.set(row.key, { kind: kind, name: row.node.name, rows: [] });
    groups.get(row.key).rows.push(row);
  }
  for (const entry of groups) {
    const g = entry[1];
    out.push(finding('hygiene', g.kind === 'numbered' ? 'warning' : 'info', 'Default layer name ' + quote(g.name), {
      detail: 'Give it a name that says what it is (for example Label, Icon, Container).',
      path: entry[0],
      variants: g.rows.map(function (r) { return r.variant.name; }),
      nodeIds: g.rows.map(function (r) { return r.node.id; }),
    }));
  }
  return out;
}

// ---------------------------------------------------------------------------
// 8. Documentation (design-system components only)

function checkDocs(snapshot) {
  const out = [];
  const set = snapshot.set;
  const ids = [set.id];
  if (!String(set.description || '').trim()) {
    out.push(finding('docs', 'warning', 'No description', {
      detail: 'Designers and developers read it in the Assets panel and in Dev Mode. Say what the component is for and when to use it.',
      nodeIds: ids,
    }));
  }
  const links = (set.docLinks || []).filter(function (u) { return String(u || '').trim(); });
  if (!links.length) {
    out.push(finding('docs', 'info', 'No documentation link', {
      detail: 'Add a link to the component guidelines or documentation so Dev Mode can show it next to the component.',
      nodeIds: ids,
    }));
  }
  return out;
}

// ---------------------------------------------------------------------------

function pad2(n) { return (n < 10 ? '0' : '') + n; }

export function formatDate(d) {
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
}

export function runAudit(snapshot, options) {
  const opts = options || {};
  const now = opts.now || new Date();
  const model = variantModel(snapshot);
  const layers = collectLayers(snapshot);
  // Documentation is required of design-system components only.
  const isDs = opts.fileKind !== 'local';
  // A single component without variants has no matrix to check.
  const single = !!snapshot.set.single;
  let findings = [].concat(
    single ? [] : checkMatrix(snapshot, model),
    checkNaming(snapshot, model),
    checkSizing(snapshot, model),
    checkTokens(snapshot),
    checkProperties(snapshot, layers),
    checkNested(snapshot, layers),
    checkHygiene(snapshot, layers),
    isDs ? checkDocs(snapshot) : []
  );
  // Code check runs only when it is switched on and a manifest is loaded.
  let checks = CHECKS.filter(function (c) {
    return !(c.id === 'docs' && !isDs) && !(c.id === 'matrix' && single);
  });
  // Local mode: how far a local component is from the libraries it uses.
  let origin = null;
  if (!isDs && opts.local) {
    const loc = localAudit(opts.local);
    findings = findings.concat(loc.findings);
    checks = checks.concat(loc.checks);
    origin = loc.origin;
  }
  let code = null;
  if (opts.code && opts.code.manifest) {
    const res = checkCode(snapshot, model, opts.code);
    findings = findings.concat(res.findings);
    code = res.summary;
    checks = checks.concat([CODE_CHECK]);
  }
  const checkOrder = checks.map(function (c) { return c.id; });
  findings = findings
    .map(function (f, i) { return { f: f, i: i }; })
    .sort(function (a, b) {
      return (checkOrder.indexOf(a.f.check) - checkOrder.indexOf(b.f.check))
        || (SEVERITIES.indexOf(a.f.severity) - SEVERITIES.indexOf(b.f.severity))
        || (a.i - b.i);
    })
    .map(function (x, i) { x.f.id = 'f' + (i + 1); return x.f; });

  const bySeverity = { error: 0, warning: 0, info: 0 };
  const byCheck = {};
  for (const c of checks) byCheck[c.id] = { error: 0, warning: 0, info: 0 };
  for (const f of findings) {
    bySeverity[f.severity]++;
    byCheck[f.check][f.severity]++;
  }
  const defs = snapshot.set.definitions || {};
  return {
    setId: snapshot.set.id,
    setName: snapshot.set.name,
    single: single,
    fileKind: isDs ? 'ds' : 'local',
    origin: origin,
    variantCount: snapshot.variants.length,
    variantPropertyCount: model.order.length,
    otherPropertyCount: Object.keys(defs).filter(function (k) { return defs[k].type !== 'VARIANT'; }).length,
    sizeProperty: findSizeProperty(model),
    date: formatDate(now),
    checks: checks,
    code: code,
    findings: findings,
    counts: { bySeverity: bySeverity, byCheck: byCheck },
  };
}
