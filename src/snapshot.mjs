// Figma side: find the component set in the selection and read it into a
// plain snapshot the pure checks can work on. Read-only: nothing here writes
// to the document.

const NOT_A_SET = 'This is not a component set. Select a component set, or one of its variants, and run the audit again.';

export function findContainingSet(node) {
  let cur = node;
  while (cur && cur.type !== 'PAGE' && cur.type !== 'DOCUMENT') {
    if (cur.type === 'COMPONENT_SET') return cur;
    cur = cur.parent;
  }
  return null;
}

export function pageOf(node) {
  let cur = node;
  while (cur && cur.type !== 'PAGE') cur = cur.parent;
  return cur;
}

export function resolveSelection(selection) {
  if (!selection.length) {
    return { message: 'Select a component set, or one of its variants, to run the audit.' };
  }
  const sets = [];
  let other = null;
  for (const n of selection) {
    const s = findContainingSet(n);
    if (s) {
      if (!sets.some(function (x) { return x.id === s.id; })) sets.push(s);
    } else if (!other) {
      other = n;
    }
  }
  if (sets.length > 1) return { message: 'Several component sets are selected. Select one at a time.' };
  if (sets.length === 1) return { set: sets[0] };
  if (other.type === 'COMPONENT') {
    return { message: 'This is a single component without variants. Select a component set (a component with variants) instead.' };
  }
  if (other.type === 'INSTANCE') {
    return { message: 'This is an instance. Select its main component set to audit it.' };
  }
  return { message: NOT_A_SET };
}

function hex2(n) {
  const s = Math.round(n * 255).toString(16).toUpperCase();
  return s.length === 1 ? '0' + s : s;
}

export function paintInfo(p) {
  const out = { type: p.type, visible: p.visible !== false, bound: false };
  if (p.type === 'SOLID') {
    const op = typeof p.opacity === 'number' ? p.opacity : 1;
    out.hex = '#' + hex2(p.color.r) + hex2(p.color.g) + hex2(p.color.b) + (op < 1 ? ' ' + Math.round(op * 100) + '%' : '');
    out.bound = !!(p.boundVariables && p.boundVariables.color);
  } else if (/^GRADIENT/.test(p.type)) {
    const stops = p.gradientStops || [];
    out.bound = stops.length > 0 && stops.every(function (s) { return s.boundVariables && s.boundVariables.color; });
  }
  return out;
}

export function safe(fn, fallback) {
  try { return fn(); } catch (e) { return fallback; }
}

function readText(node, out, bv) {
  const segs = safe(function () { return node.getStyledTextSegments(['fills', 'fillStyleId', 'textStyleId']); }, null);
  const typographyVars = !!(bv.fontSize || bv.fontFamily || bv.fontStyle || bv.fontWeight || bv.lineHeight);
  if (segs && segs.length) {
    const loose = segs.filter(function (s) { return !s.fillStyleId; });
    out.fillStyle = loose.length === 0;
    out.fills = [];
    for (const s of loose) for (const p of s.fills) out.fills.push(paintInfo(p));
    const styled = segs.filter(function (s) { return !!s.textStyleId; }).length;
    if (styled === segs.length) out.textStyle = 'style';
    else if (styled > 0) out.textStyle = 'mixed';
    else out.textStyle = typographyVars ? 'variables' : 'none';
    return;
  }
  // Fallback for an empty text layer.
  out.fills = Array.isArray(node.fills) ? node.fills.map(paintInfo) : [];
  out.fillStyle = typeof node.fillStyleId === 'string' ? node.fillStyleId !== '' : true;
  if (typeof node.textStyleId !== 'string') out.textStyle = 'mixed';
  else if (node.textStyleId) out.textStyle = 'style';
  else out.textStyle = typographyVars ? 'variables' : 'none';
}

const PADDING_KEYS = ['paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft'];
const RADIUS_KEYS = ['topLeftRadius', 'topRightRadius', 'bottomRightRadius', 'bottomLeftRadius'];

// Paints, styles, text style, auto-layout spacing and corner radius of one
// non-instance layer, written onto `out`.
export function readStyleProps(node, out) {
  const bv = safe(function () { return node.boundVariables || {}; }, {});
  if (node.type === 'TEXT') {
    readText(node, out, bv);
  } else {
    if ('fills' in node && Array.isArray(node.fills)) out.fills = node.fills.map(paintInfo);
    if ('fillStyleId' in node) out.fillStyle = typeof node.fillStyleId === 'string' ? node.fillStyleId !== '' : true;
  }
  if ('strokes' in node && Array.isArray(node.strokes)) out.strokes = node.strokes.map(paintInfo);
  if ('strokeStyleId' in node) out.strokeStyle = typeof node.strokeStyleId === 'string' ? node.strokeStyleId !== '' : true;
  if ('effects' in node && Array.isArray(node.effects)) {
    out.effects = node.effects.map(function (e) {
      return { type: e.type, visible: e.visible !== false, bound: !!(e.boundVariables && Object.keys(e.boundVariables).length) };
    });
  }
  if ('effectStyleId' in node) out.effectStyle = typeof node.effectStyleId === 'string' ? node.effectStyleId !== '' : true;

  if (out.layoutMode && out.layoutMode !== 'NONE') {
    out.spacing = {};
    for (const k of PADDING_KEYS) out.spacing[k] = { value: node[k], bound: !!bv[k] };
    const kids = 'children' in node ? node.children.length : 0;
    if (kids >= 2 && node.primaryAxisAlignItems !== 'SPACE_BETWEEN') {
      out.spacing.itemSpacing = { value: node.itemSpacing, bound: !!bv.itemSpacing };
    }
    if (node.layoutWrap === 'WRAP' && typeof node.counterAxisSpacing === 'number') {
      out.spacing.counterAxisSpacing = { value: node.counterAxisSpacing, bound: !!bv.counterAxisSpacing };
    }
  }
  if ('topLeftRadius' in node) {
    out.radius = {};
    for (const k of RADIUS_KEYS) out.radius[k] = { value: node[k], bound: !!bv[k] };
  }
}

async function readNode(node) {
  const out = { id: node.id, name: node.name, type: node.type, visible: node.visible !== false };
  const refs = safe(function () { return node.componentPropertyReferences; }, null);
  if (refs && Object.keys(refs).length) out.refs = Object.assign({}, refs);
  if ('layoutMode' in node) out.layoutMode = node.layoutMode;

  if (node.type === 'INSTANCE') {
    // dynamic-page: mainComponent must be read with the async getter.
    let main = null;
    try { main = await node.getMainComponentAsync(); } catch (e) { main = null; }
    if (!main) {
      out.instance = { missing: true };
    } else {
      const parent = main.parent;
      const inSet = !!(parent && parent.type === 'COMPONENT_SET');
      out.instance = {
        mainId: main.id,
        mainName: main.name,
        setId: inSet ? parent.id : null,
        setName: inSet ? parent.name : null,
        remote: !!main.remote,
      };
    }
    return out; // an instance's insides belong to its own component
  }

  readStyleProps(node, out);

  if ('children' in node) {
    out.children = [];
    for (const child of node.children) out.children.push(await readNode(child));
  }
  return out;
}

export async function takeSnapshot(set) {
  let definitions = null;
  let definitionsError = null;
  try {
    const d = set.componentPropertyDefinitions;
    definitions = {};
    for (const k of Object.keys(d)) {
      definitions[k] = { type: d[k].type, defaultValue: d[k].defaultValue };
      if (d[k].variantOptions) definitions[k].variantOptions = d[k].variantOptions.slice();
    }
  } catch (e) {
    definitions = null;
    definitionsError = 'Figma reported: ' + String((e && e.message) || e);
  }

  const variants = [];
  for (const child of set.children) {
    if (child.type !== 'COMPONENT') continue;
    const props = safe(function () { return child.variantProperties; }, null);
    variants.push({
      id: child.id,
      name: child.name,
      props: props ? Object.assign({}, props) : null,
      width: child.width,
      height: child.height,
      root: await readNode(child),
    });
  }

  // Names of components on this page, used to spot frames that look like
  // detached copies of them.
  const componentNames = [];
  const page = pageOf(set);
  if (page) {
    const found = page.findAllWithCriteria({ types: ['COMPONENT_SET', 'COMPONENT'] });
    for (const n of found) {
      if (n.id === set.id) continue;
      if (n.type === 'COMPONENT' && n.parent && n.parent.type === 'COMPONENT_SET') continue;
      if (componentNames.indexOf(n.name) === -1) componentNames.push(n.name);
    }
  }

  const description = safe(function () { return typeof set.description === 'string' ? set.description : ''; }, '');
  const docLinks = safe(function () {
    return (set.documentationLinks || []).map(function (l) { return l && l.uri; }).filter(Boolean);
  }, []);

  return {
    set: { id: set.id, name: set.name, single: !!set.single, description: description, docLinks: docLinks, definitions: definitions, definitionsError: definitionsError },
    variants: variants,
    componentNames: componentNames,
  };
}
