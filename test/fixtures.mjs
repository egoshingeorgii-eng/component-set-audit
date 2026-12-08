// Hand-made snapshots in the same shape snapshot.mjs reads from Figma.
// Builders default to "clean" (everything bound, styled, auto layout); each
// broken fixture switches on exactly the problems it is meant to show.

let counter = 0;
function nextId() {
  counter += 1;
  return '10:' + counter;
}

const BOUND_FILL = { type: 'SOLID', visible: true, bound: true, hex: '#2563EB' };

function boundBox(n) {
  return { value: n, bound: true };
}

export function text(name, opts) {
  const o = opts || {};
  return {
    id: nextId(), name: name, type: 'TEXT', visible: o.visible !== false,
    refs: o.refs,
    fills: o.fills || [BOUND_FILL], fillStyle: false,
    strokes: [], strokeStyle: false,
    effects: [], effectStyle: false,
    textStyle: o.textStyle || 'style',
  };
}

export function vector(name, opts) {
  const o = opts || {};
  return {
    id: nextId(), name: name, type: 'VECTOR', visible: o.visible !== false,
    fills: o.fills || [], fillStyle: false,
    strokes: o.strokes || [BOUND_FILL], strokeStyle: false,
    effects: [], effectStyle: false,
  };
}

export function instance(name, opts) {
  const o = opts || {};
  const inst = o.missing
    ? { missing: true }
    : { mainId: o.mainId || 'lib:' + name, mainName: o.mainName || name, setId: o.setId || null, setName: o.setName || null, remote: o.remote !== false };
  return { id: nextId(), name: name, type: 'INSTANCE', visible: o.visible !== false, refs: o.refs, instance: inst };
}

function spacing(o) {
  const s = {
    paddingTop: boundBox(8), paddingRight: boundBox(12), paddingBottom: boundBox(8), paddingLeft: boundBox(12),
    itemSpacing: boundBox(8),
  };
  if (o.looseSpacing) {
    s.paddingTop = { value: 8, bound: false };
    s.paddingBottom = { value: 8, bound: false };
    s.itemSpacing = { value: 6, bound: false };
  }
  return s;
}

function radius(o) {
  const v = o.looseRadius ? { value: 6, bound: false } : boundBox(6);
  return { topLeftRadius: v, topRightRadius: v, bottomRightRadius: v, bottomLeftRadius: v };
}

export function frame(name, children, opts) {
  const o = opts || {};
  const auto = o.autoLayout !== false;
  return {
    id: nextId(), name: name, type: o.type || 'FRAME', visible: o.visible !== false,
    refs: o.refs,
    layoutMode: o.type === 'GROUP' ? undefined : (auto ? 'HORIZONTAL' : 'NONE'),
    fills: o.fills || [], fillStyle: false,
    strokes: o.strokes || [], strokeStyle: false,
    effects: o.effects || [], effectStyle: false,
    spacing: auto && o.type !== 'GROUP' ? spacing(o) : undefined,
    radius: o.type === 'GROUP' ? undefined : radius(o),
    children: children,
  };
}

export function variant(props, children, opts) {
  const o = opts || {};
  const name = o.name || Object.keys(props).map(function (k) { return k + '=' + props[k]; }).join(', ');
  const root = frame(name, children, Object.assign({ fills: [BOUND_FILL] }, o));
  root.type = 'COMPONENT';
  return {
    id: root.id,
    name: name,
    props: o.name && o.unparsable ? null : props,
    width: o.width || 120,
    height: o.height || 40,
    root: root,
  };
}

export function snapshot(name, variants, definitions, extra) {
  const e = extra || {};
  return {
    set: { id: nextId(), name: name, description: e.description === undefined ? 'A button that triggers an action.' : e.description, docLinks: e.docLinks === undefined ? ['https://example.com/docs/button'] : e.docLinks, definitions: definitions === undefined ? null : definitions, definitionsError: e.definitionsError || null },
    variants: variants,
    componentNames: e.componentNames || [],
  };
}

// A well-built button. Expected to produce no findings at all.
export function cleanButton() {
  const sizes = { sm: 32, md: 40 };
  const states = ['Default', 'Hover', 'Disabled'];
  const variants = [];
  for (const size of Object.keys(sizes)) {
    for (const state of states) {
      variants.push(variant({ Size: size, State: state }, [
        instance('Icon', { setName: 'Icon', mainName: 'Name=Plus', setId: 'lib:icon', refs: { visible: 'Show icon#1:0', mainComponent: 'Icon#1:2' } }),
        text('Label', { refs: { characters: 'Label#1:1' } }),
      ], { height: sizes[size] }));
    }
  }
  return snapshot('Button', variants, {
    Size: { type: 'VARIANT', defaultValue: 'md', variantOptions: ['sm', 'md'] },
    State: { type: 'VARIANT', defaultValue: 'Default', variantOptions: states },
    'Show icon#1:0': { type: 'BOOLEAN', defaultValue: true },
    'Label#1:1': { type: 'TEXT', defaultValue: 'Button' },
    'Icon#1:2': { type: 'INSTANCE_SWAP', defaultValue: 'lib:plus' },
  }, { componentNames: ['Card', 'Avatar'] });
}
