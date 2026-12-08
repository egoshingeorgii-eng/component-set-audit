// Figma side of Local mode, and what to audit in the selection. Read-only.
//
// resolveTarget: a component set, or (new) a single component without
// variants, or the local component behind a selected instance.
// readLocal: what local.mjs needs about a local component: library instances
// inside it and what was changed on them, detached copies, the variables it
// uses and where they come from, and how often it is used in the file.

import { findContainingSet, readStyleProps, resolveSelection, safe } from './snapshot.mjs';
import { COLOUR_FIELDS, SIZE_FIELDS } from './local.mjs';

const LIBRARY_INSTANCE = 'This instance comes from a library. Open the design system file to audit its component.';
const DRAWN_TYPES = ['TEXT', 'RECTANGLE', 'ELLIPSE', 'POLYGON', 'STAR', 'LINE', 'VECTOR', 'BOOLEAN_OPERATION'];

function findContainingComponent(node) {
  let cur = node;
  while (cur && cur.type !== 'PAGE' && cur.type !== 'DOCUMENT') {
    if (cur.type === 'COMPONENT') return cur;
    cur = cur.parent;
  }
  return null;
}

async function mainOf(instance) {
  try { return await instance.getMainComponentAsync(); } catch (e) { return null; }
}

// { target } or { message }.
export async function resolveTarget(selection) {
  const r = resolveSelection(selection);
  if (r.set) return { target: r.set };
  if (selection.length !== 1) return r;
  const n = selection[0];
  if (n.type === 'INSTANCE') {
    const main = await mainOf(n);
    if (!main) return { message: 'The main component of this instance is missing.' };
    if (main.remote) return { message: LIBRARY_INSTANCE };
    const set = findContainingSet(main);
    return { target: set || main };
  }
  const c = findContainingComponent(n);
  if (c && !findContainingSet(c)) return { target: c };
  return r;
}

// A single component, shaped like a set of one variant, for takeSnapshot.
export function asSetLike(component) {
  return {
    id: component.id,
    name: component.name,
    type: 'COMPONENT',
    single: true,
    parent: component.parent,
    children: [component],
    get componentPropertyDefinitions() { return component.componentPropertyDefinitions; },
    get description() { return component.description; },
    get documentationLinks() { return component.documentationLinks; },
  };
}

export function componentsOf(target) {
  if (target.type === 'COMPONENT_SET') return target.children.filter(function (c) { return c.type === 'COMPONENT'; });
  return [target];
}

function aliasIds(value, out) {
  if (!value) return;
  if (Array.isArray(value)) { for (const v of value) aliasIds(v, out); return; }
  if (typeof value !== 'object') return;
  if (value.type === 'VARIABLE_ALIAS' && value.id) { out.push(value.id); return; }
  for (const k of Object.keys(value)) aliasIds(value[k], out);
}

async function readOverrides(node, ctx) {
  const list = safe(function () { return node.overrides; }, null) || [];
  const out = [];
  for (const o of list) {
    const fields = (o.overriddenFields || []).filter(function (f) {
      return COLOUR_FIELDS.indexOf(f) !== -1 || SIZE_FIELDS.indexOf(f) !== -1;
    });
    if (!fields.length) continue;
    const root = o.id === node.id;
    let target = root ? node : null;
    if (!target) { try { target = await figma.getNodeByIdAsync(o.id); } catch (e) { target = null; } }
    const entry = { root: root, fields: fields, name: target ? target.name : null, paints: null };
    if (target && fields.some(function (f) { return COLOUR_FIELDS.indexOf(f) !== -1; })) {
      const p = { type: target.type };
      safe(function () { readStyleProps(target, p); return null; }, null);
      entry.paints = { fills: p.fills || [], fillStyle: !!p.fillStyle, strokes: p.strokes || [], strokeStyle: !!p.strokeStyle };
    }
    out.push(entry);
  }
  return out;
}

function drawsSomething(node) {
  if (DRAWN_TYPES.indexOf(node.type) !== -1) return true;
  const paints = safe(function () { return [].concat(node.fills || [], node.strokes || []); }, []);
  return paints.some(function (p) { return p && p.visible !== false; });
}

async function walk(node, path, variant, ctx, isRoot) {
  const here = isRoot ? 'Variant root' : path.join(' / ');
  const ids = [];
  aliasIds(safe(function () { return node.boundVariables; }, null), ids);
  for (const id of ids) {
    if (!ctx.vars[id]) ctx.vars[id] = [];
    ctx.vars[id].push({ id: node.id, path: here, variant: variant });
  }

  if (node.type === 'INSTANCE') {
    const main = await mainOf(node);
    const parent = main ? main.parent : null;
    const inSet = !!(parent && parent.type === 'COMPONENT_SET');
    ctx.instances.push({
      id: node.id,
      name: main ? (inSet ? parent.name : main.name) : node.name,
      remote: !!(main && main.remote),
      key: main ? safe(function () { return main.key; }, null) : null,
      exposed: !!safe(function () { return node.isExposedInstance; }, false),
      propCount: Object.keys(safe(function () { return node.componentProperties; }, null) || {}).length,
      overrides: await readOverrides(node, ctx),
      variant: variant,
      path: here,
    });
    return; // an instance's insides belong to its own component
  }

  if (!isRoot && drawsSomething(node)) ctx.ownLayers += 1;
  const info = node.type === 'FRAME' ? safe(function () { return node.detachedInfo; }, null) : null;
  if (info) {
    let name = null;
    if (info.type === 'local') {
      let c = null;
      try { c = await figma.getNodeByIdAsync(info.componentId); } catch (e) { c = null; }
      if (c) name = c.parent && c.parent.type === 'COMPONENT_SET' ? c.parent.name : c.name;
    }
    ctx.detached.push({ id: node.id, type: info.type, componentKey: info.componentKey || null, componentName: name, variant: variant, path: here });
  }

  if ('children' in node) {
    for (const child of node.children) await walk(child, path.concat([child.name]), variant, ctx, false);
  }
}

export async function readLocal(target) {
  const ctx = { instances: [], detached: [], vars: {}, ownLayers: 0 };
  const components = componentsOf(target);
  for (const c of components) await walk(c, [], c.name, ctx, true);

  let usage = 0;
  for (const c of components) {
    try {
      const list = await c.getInstancesAsync();
      usage += list.length;
    } catch (e) {
      usage = null;
      break;
    }
  }

  const variables = [];
  for (const id of Object.keys(ctx.vars)) {
    let v = null;
    try { v = await figma.variables.getVariableByIdAsync(id); } catch (e) { v = null; }
    if (!v) continue;
    variables.push({ id: id, name: v.name, remote: !!v.remote, layers: ctx.vars[id] });
  }

  return {
    rootIds: [target.id],
    usage: usage,
    instances: ctx.instances,
    detached: ctx.detached,
    ownLayers: ctx.ownLayers,
    variables: variables,
  };
}

const LOCAL_NOTHING = 'Select the section that holds your local components (or the components themselves), then press Check.';

// Local mode: every component set and single component in the selection. A
// section or frame stands for the components inside it.
export async function resolveLocalTargets(selection) {
  if (!selection.length) return { message: LOCAL_NOTHING };
  const out = [];
  const seen = {};
  function add(n) {
    if (n && !seen[n.id]) { seen[n.id] = true; out.push(n); }
  }
  for (const n of selection) {
    if (n.type === 'COMPONENT_SET') { add(n); continue; }
    if (n.type === 'INSTANCE') {
      const main = await mainOf(n);
      if (main && !main.remote) add(findContainingSet(main) || main);
      continue;
    }
    const owner = findContainingSet(n) || findContainingComponent(n);
    if (owner) { add(owner); continue; }
    if (typeof n.findAllWithCriteria === 'function') {
      for (const x of n.findAllWithCriteria({ types: ['COMPONENT_SET', 'COMPONENT'] })) {
        if (x.type === 'COMPONENT' && x.parent && x.parent.type === 'COMPONENT_SET') continue;
        add(x);
      }
    }
  }
  if (!out.length) return { message: 'No local components in the selection. ' + LOCAL_NOTHING };
  return { targets: out };
}
