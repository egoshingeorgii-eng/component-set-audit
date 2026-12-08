// Code check: compares a component set with its component in code, using a
// code manifest built by code-manifest/build-manifest.mjs. Pure: no Figma API.
//
// Matching order: a manual link the designer made > a Storybook link (the
// set's node id appears in a Storybook FIGMA const) > the same name
// ("Checkbox v2" = CheckboxV2). Nothing is guessed beyond that.

import { normalizeToken, plural, quote, stripPropertyId } from './util.mjs';

export const MANIFEST_FORMAT = 'component-set-audit/code-manifest@1';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function codeFinding(severity, title, opts) {
  const o = opts || {};
  return {
    check: 'code', severity: severity, title: title, detail: o.detail || '',
    variants: [], path: '', items: o.items || [], nodeIds: [],
  };
}

// Returns null when the text is a usable manifest, otherwise a short reason.
export function manifestProblem(m) {
  if (!m || typeof m !== 'object') return 'This is not a code manifest file.';
  if (m.format !== MANIFEST_FORMAT) return 'This file is not a code manifest (expected format ' + MANIFEST_FORMAT + ').';
  if (!m.source || !m.source.commit || !Array.isArray(m.components)) return 'The manifest is incomplete. Build it again.';
  return null;
}

export function sourceLabel(m) {
  const s = m.source;
  const d = String(s.commitDate || '').slice(0, 10).split('-');
  const date = d.length === 3 ? Number(d[2]) + ' ' + MONTHS[Number(d[1]) - 1] + ' ' + d[0] : '';
  const repo = String(s.repo || '').split('/').pop();
  return (repo ? repo + ' ' : '') + s.ref + ' @ ' + String(s.commit).slice(0, 9) + (date ? ', ' + date : '');
}

function words(s) {
  return String(s).replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/)
    .filter(function (w) { return w && !/^v\d+$/.test(w); });
}

function sharesWord(a, b) {
  const wb = words(b);
  return words(a).some(function (w) { return w.length > 2 && wb.some(function (x) { return x.indexOf(w) !== -1 || w.indexOf(x) !== -1; }); });
}

function byName(manifest, name) {
  for (const c of manifest.components) if (c.name === name) return c;
  return null;
}

// -> { component, via: 'manual'|'storybook'|'name'|null, link, candidates, storybookOnly }
export function matchSet(set, manifest, settings, manualName) {
  const st = settings || {};
  const out = { component: null, via: null, link: null, candidates: [], storybookOnly: null };
  if (manualName) {
    const c = byName(manifest, manualName);
    if (c) { out.component = c; out.via = 'manual'; return out; }
  }
  if (st.useStorybook !== false) {
    const links = (manifest.figmaLinks || []).filter(function (l) { return l.nodeId === set.id; });
    for (const l of links) {
      const named = l.component || l.storybookComponent || (l.candidates && l.candidates[0]) || '';
      // A node id is only unique inside one file: in another file the same id
      // can be an unrelated set, so the names must agree too.
      if (!named || !sharesWord(set.name, named)) continue;
      out.link = l;
      if (l.storybookComponent) out.storybookOnly = l.storybookComponent;
      if (l.component) {
        const c = byName(manifest, l.component);
        if (c) { out.component = c; out.via = 'storybook'; return out; }
      }
      if (l.candidates && l.candidates.length) out.candidates = l.candidates.slice();
    }
  }
  if (st.useName !== false && !out.candidates.length) {
    const want = normalizeToken(set.name);
    const hits = manifest.components.filter(function (c) { return !c.partOf && normalizeToken(c.name) === want; });
    if (hits.length === 1) { out.component = hits[0]; out.via = 'name'; return out; }
    if (hits.length > 1) out.candidates = hits.map(function (c) { return c.name; });
  }
  return out;
}

// --------------------------------------------------------- one-line note
//
// What a designer writes by hand next to a set:
//   "SelectItem ← Radix Select (used in Select, SelectField)"
//   "CheckboxCombobox = Command + Checkbox"
//   "SelectV2 ← Base UI Select (parts: Trigger, Item…)"

// "@radix-ui/react-select" -> "Radix Select", "@base-ui/react/checkbox" -> "Base UI Checkbox", "cmdk" -> "cmdk".
const SCOPES = { '@radix-ui': 'Radix', '@base-ui': 'Base UI', '@base-ui-components': 'Base UI', '@headlessui': 'Headless UI', '@ark-ui': 'Ark UI', '@react-aria': 'React Aria' };

function titleCase(s) {
  return s.split(/[-_]/).filter(Boolean).map(function (w) { return w.charAt(0).toUpperCase() + w.slice(1); }).join(' ');
}

export function libraryLabel(mod) {
  const parts = String(mod).split('/');
  if (parts[0].charAt(0) === '@' && SCOPES[parts[0]]) {
    const rest = parts.slice(1).filter(function (p) { return p !== 'react'; }).join(' ').replace(/^react-/, '');
    return SCOPES[parts[0]] + (rest ? ' ' + titleCase(rest.replace(/ /g, '-')) : '');
  }
  return mod;
}

// Components that render this one (or one of its parts), outside its own family.
export function usedBy(manifest, component) {
  const family = [component.name].concat(component.parts || []);
  const owner = component.partOf || component.name;
  const out = [];
  for (const c of manifest.components) {
    if (c.name === owner || c.partOf === owner || family.indexOf(c.name) !== -1 || c.partOf) continue;
    const uses = c.uses || [];
    if (uses.some(function (u) { return family.indexOf(u) !== -1; })) out.push(c.name);
  }
  return out;
}

// Plumbing a composite renders that says nothing about what it is.
const PLUMBING = /^(Tooltip|Popover|Spinner|Form|Inner|Portal|Slot|VisuallyHidden)/;

// Library components a composite renders; parts are folded into their owner
// (CommandInput, CommandItem… -> Command).
export function renders(manifest, component) {
  const own = [component.name].concat(component.parts || []);
  const out = [];
  for (const u of component.uses || []) {
    if (own.indexOf(u) !== -1 || PLUMBING.test(u)) continue;
    const c = byName(manifest, u);
    const name = c && c.partOf ? c.partOf : u;
    if (own.indexOf(name) === -1 && !PLUMBING.test(name) && out.indexOf(name) === -1) out.push(name);
  }
  return out;
}

// Helpers a component calls, not the primitive it is built on.
const NOT_A_BASE = /\/(use-[\w-]+|merge-props|utils?)$/;

function bases(c) {
  return (c.wraps || []).filter(function (w) { return !NOT_A_BASE.test(w); }).map(libraryLabel);
}

function shortList(names, max) {
  if (names.length <= max) return names.join(', ');
  return names.slice(0, max).join(', ') + ' +' + (names.length - max) + ' more';
}

export function codeNote(manifest, c) {
  const bits = [];
  const base = bases(c);
  const inner = renders(manifest, c);
  let head = c.name;
  if (base.length) head += ' ← ' + base.join(', ');
  else if (inner.length) head += ' = ' + inner.slice(0, 4).join(' + ') + (inner.length > 4 ? ' + …' : '');
  if (c.kind === 'parts' && c.parts && c.parts.length) {
    bits.push('parts: ' + shortList(c.parts.map(function (p) { return p.indexOf(c.name) === 0 ? p.slice(c.name.length) : p; }), 6));
  }
  const users = usedBy(manifest, c);
  if (users.length) bits.push('used in ' + shortList(users, 4));
  return head + (bits.length ? ' (' + bits.join('; ') + ')' : '');
}

// "Select.tsx:114", or '' when the manifest has no file.
export function codeFile(c) {
  return c.file ? c.file + (c.line ? ':' + c.line : '') : '';
}

// ------------------------------------------------------------- properties

const ALIASES = {
  variant: ['variant', 'type', 'style', 'hierarchy', 'kind', 'appearance', 'emphasis'],
  size: ['size'],
  checked: ['checked', 'value', 'selected'],
  orientation: ['orientation', 'direction', 'layout'],
};

const CSS_STATES = ['default', 'rest', 'enabled', 'normal', 'idle', 'hover', 'hovered', 'focus', 'focused', 'focusvisible', 'pressed', 'active'];
const STATE_PROPS = {
  disabled: ['disabled'],
  invalid: ['invalid', 'error', 'aria-invalid', 'hasError'],
  error: ['invalid', 'error', 'aria-invalid', 'hasError'],
  loading: ['loading', 'processing', 'busy', 'pending', 'isLoading'],
  processing: ['loading', 'processing', 'busy', 'pending', 'isLoading'],
  readonly: ['readOnly'],
  selected: ['selected', 'checked', 'active'],
  checked: ['checked', 'selected'],
  open: ['open', 'expanded'],
  opened: ['open', 'expanded'],
  expanded: ['open', 'expanded'],
};
const TRUTHY = ['true', 'yes', 'on'];
const FALSY = ['false', 'no', 'off'];

function isStateProperty(name, values) {
  if (/^(state|states|status|interaction|interactive state)$/i.test(name.trim())) return true;
  const n = values.map(normalizeToken);
  return n.indexOf('hover') !== -1 || n.indexOf('hovered') !== -1 || n.indexOf('focused') !== -1;
}

function findProp(component, figmaName) {
  const want = normalizeToken(figmaName);
  const props = component.props || [];
  for (const p of props) if (normalizeToken(p.name) === want) return p;
  for (const key of Object.keys(ALIASES)) {
    if (ALIASES[key].indexOf(want) === -1) continue;
    for (const alias of ALIASES[key]) {
      for (const p of props) if (normalizeToken(p.name) === alias) return p;
    }
  }
  return null;
}

function propByNames(component, names) {
  const props = component.props || [];
  for (const n of names) {
    for (const p of props) if (normalizeToken(p.name) === normalizeToken(n)) return p;
  }
  return null;
}

function codeValuesText(p) {
  return p.values ? p.values.join(', ') : p.kind;
}

// -------------------------------------------------------------------- run

// model: { order, options } from checks.variantModel.
// -> { findings, summary }
export function checkCode(snapshot, model, code) {
  const manifest = code.manifest;
  const match = matchSet(snapshot.set, manifest, code.settings, code.manualLink);
  const summary = {
    source: sourceLabel(manifest),
    component: match.component ? match.component.name : null,
    via: match.via,
    candidates: match.candidates,
    storybookOnly: match.storybookOnly,
    // Shown as a plain line at the top of the Code check, not as a finding.
    note: match.component ? codeNote(manifest, match.component) : null,
    file: match.component ? codeFile(match.component) : '',
  };
  const out = [];

  if (match.storybookOnly && (!match.component || match.via === 'storybook')) {
    const file = match.link ? match.link.via.split(' ')[0] : '';
    if (match.component) {
      out.push(codeFinding('info', 'Storybook shows this set with its own ' + match.storybookOnly, {
        detail: 'Storybook renders a wrapper defined in ' + file + '. The library also exports ' + match.component.name + ', so the set is compared with the library one.',
      }));
    } else {
      out.push(codeFinding('warning', 'In code this set exists only as a Storybook wrapper: ' + match.storybookOnly, {
        detail: match.storybookOnly + ' is defined in ' + file + ', not in the component library, so there is nothing in the product to compare with yet.',
      }));
    }
  }

  if (!match.component) {
    if (match.candidates.length) {
      out.push(codeFinding('warning', 'Several components in code could match', {
        detail: 'Pick the right one under Code check to compare.',
        items: match.candidates,
      }));
    } else if (!match.storybookOnly) {
      out.push(codeFinding('info', 'No matching component in code', {
        detail: 'No Storybook link and no component named like the set. Link one by hand under Code check, or leave it if the set exists only in Figma.',
      }));
    }
    return { findings: out, summary: summary };
  }

  const c = match.component;
  const usedProps = {};

  if (c.kind === 'parts' && model.order.length) {
    const parts = c.parts || [];
    out.push(codeFinding('info', 'Code builds ' + c.name + ' from parts; Figma has one set with properties', {
      detail: 'Not an error: decide which way is right. Parts in code: ' + parts.slice(0, 8).join(', ') + (parts.length > 8 ? ' +' + (parts.length - 8) + ' more' : '') + '.',
    }));
  }

  for (const raw of model.order) {
    const name = stripPropertyId(raw);
    const values = model.options[raw] || [];
    if (isStateProperty(name, values)) {
      const missing = [];
      const unknown = [];
      for (const v of values) {
        const key = normalizeToken(v);
        if (CSS_STATES.indexOf(key) !== -1) continue;
        const wanted = STATE_PROPS[key];
        if (!wanted) { unknown.push(v); continue; }
        const p = propByNames(c, wanted);
        if (p) usedProps[p.name] = true;
        else missing.push(name + '=' + v + ' (expected a prop like ' + wanted[0] + ')');
      }
      if (missing.length) {
        out.push(codeFinding('warning', plural(missing.length, 'state has', 'states have') + ' no matching prop in ' + c.name, {
          detail: 'Hover, focus and pressed are CSS states; the others need a prop.',
          items: missing,
        }));
      }
      if (unknown.length) {
        out.push(codeFinding('info', name + ': ' + plural(unknown.length, 'value is', 'values are') + ' neither a CSS state nor a known prop', {
          items: unknown.map(function (v) { return name + '=' + v; }),
        }));
      }
      continue;
    }

    const p = findProp(c, name);
    if (!p) {
      // Every value is its own boolean prop (Checked=Indeterminate -> indeterminate)?
      const asProps = values.filter(function (v) { return !propByNames(c, [v]); });
      if (values.length && !asProps.length) {
        values.forEach(function (v) { usedProps[propByNames(c, [v]).name] = true; });
        continue;
      }
      const enums = (c.props || []).filter(function (x) { return x.kind === 'enum' && x.origin !== 'dom'; }).map(function (x) { return x.name + ': ' + codeValuesText(x); });
      out.push(codeFinding('warning', 'Figma property ' + quote(name) + ' has no prop in ' + c.name, {
        detail: enums.length ? 'Props with fixed values in code:' : 'The component has no props with fixed values.',
        items: enums,
      }));
      continue;
    }
    usedProps[p.name] = true;
    if (!p.values) continue;
    const codeNorm = p.values.map(normalizeToken);
    const notInCode = [];
    const matchedCode = {};
    for (const v of values) {
      const n = normalizeToken(v);
      let i = codeNorm.indexOf(n);
      if (i === -1 && p.kind === 'boolean') {
        if (TRUTHY.indexOf(n) !== -1) i = codeNorm.indexOf('true');
        else if (FALSY.indexOf(n) !== -1) i = codeNorm.indexOf('false');
      }
      if (i !== -1) { matchedCode[p.values[i]] = true; continue; }
      const own = propByNames(c, [v]);
      if (own && own.kind === 'boolean') { usedProps[own.name] = true; continue; }
      notInCode.push(name + '=' + v);
    }
    if (notInCode.length) {
      out.push(codeFinding('warning', quote(name) + ': ' + plural(notInCode.length, 'value is', 'values are') + ' not in code', {
        detail: 'Code ' + p.name + ' allows: ' + p.values.join(', ') + '.',
        items: notInCode,
      }));
    }
    if (p.kind === 'enum' && (p.origin === 'own' || p.origin === 'variants')) {
      const extra = p.values.filter(function (v) { return !matchedCode[v]; });
      if (extra.length) {
        out.push(codeFinding('info', 'Code ' + p.name + ' has ' + plural(extra.length, 'value', 'values') + ' Figma does not', {
          items: extra.map(function (v) { return p.name + '=' + v; }),
        }));
      }
    }
  }

  const defs = snapshot.set.definitions || {};
  const missingBooleans = [];
  for (const raw of Object.keys(defs)) {
    if (defs[raw].type !== 'BOOLEAN') continue;
    const name = stripPropertyId(raw);
    const p = findProp(c, name) || findProp(c, name.replace(/^(show|has|with)\s+/i, ''));
    if (p) usedProps[p.name] = true;
    else missingBooleans.push(name);
  }
  if (missingBooleans.length) {
    out.push(codeFinding('info', plural(missingBooleans.length, 'boolean property has', 'boolean properties have') + ' no prop in code', {
      detail: 'Often fine: in code an optional part is shown by passing it (an icon, a description), not by a flag.',
      items: missingBooleans,
    }));
  }

  const codeOnly = (c.props || []).filter(function (p) {
    return !usedProps[p.name] && (p.origin === 'own' || p.origin === 'variants') && (p.kind === 'enum' || p.kind === 'boolean');
  });
  if (codeOnly.length) {
    out.push(codeFinding('info', plural(codeOnly.length, 'prop', 'props') + ' in code ' + (codeOnly.length === 1 ? 'has' : 'have') + ' no Figma property', {
      items: codeOnly.map(function (p) { return p.name + ': ' + codeValuesText(p); }),
    }));
  }

  return { findings: out, summary: summary };
}
