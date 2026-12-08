// Component Set Audit: built file. Do not edit; edit src/*.mjs and run `node build.mjs`.
(function () {
'use strict';
var __modules = {};

// ---- src/util.mjs
__modules.util = (function () {
  // Small pure helpers shared by the checks. No Figma API here.
  // Keep to syntax the Figma sandbox runs as-is: no optional chaining (?.),
  // no nullish coalescing (??), no object spread.

  function levenshtein(a, b) {
    if (a === b) return 0;
    if (!a.length) return b.length;
    if (!b.length) return a.length;
    let prev = [];
    for (let j = 0; j <= b.length; j++) prev.push(j);
    for (let i = 1; i <= a.length; i++) {
      const cur = [i];
      for (let j = 1; j <= b.length; j++) {
        const cost = a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1;
        cur.push(Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost));
      }
      prev = cur;
    }
    return prev[b.length];
  }

  // "Show icon#12:3" -> "Show icon". Figma appends "#<id>" to the names of
  // boolean, text and instance-swap properties.
  function stripPropertyId(raw) {
    return String(raw).replace(/#[^#]*$/, '');
  }

  function hasStraySpaces(s) {
    return /^\s|\s$|\s{2,}/.test(s);
  }

  // Lower-case and drop spaces, dashes, underscores and slashes so
  // "Hover / Pressed", "hover-pressed" and "HoverPressed" compare equal.
  function normalizeToken(s) {
    return String(s).toLowerCase().replace(/[\s\-_/.]+/g, '');
  }

  // Casing style of a value, judged by its letters.
  // Returns null for values that have no letters or start with a digit
  // ("2xl", "16"), because those carry no casing intent.
  function casingStyle(s) {
    const t = String(s).trim();
    if (!/[A-Za-z]/.test(t) || /^[0-9]/.test(t)) return null;
    const letters = t.replace(/[^A-Za-z]/g, '');
    if (letters === letters.toUpperCase()) return letters.length > 1 ? 'UPPERCASE' : 'Capitalised';
    if (letters === letters.toLowerCase()) return 'lowercase';
    const first = t.replace(/^[^A-Za-z]+/, '').charAt(0);
    if (first === first.toUpperCase()) return 'Capitalised';
    return 'camelCase';
  }

  function firstLetterCase(s) {
    const m = String(s).match(/[A-Za-z]/);
    if (!m) return null;
    return m[0] === m[0].toUpperCase() ? 'Capitalised' : 'lowercase';
  }

  // True when two strings differ only in their digits ("Size 1" vs "Size 2").
  function differOnlyInDigits(a, b) {
    return a !== b && a.replace(/[0-9]+/g, '#') === b.replace(/[0-9]+/g, '#');
  }

  function looksLikeTypo(a, b) {
    const x = a.trim().toLowerCase();
    const y = b.trim().toLowerCase();
    if (x === y) return false;
    const shortest = Math.min(x.length, y.length);
    if (shortest < 4) return false;
    if (differOnlyInDigits(x, y)) return false;
    const limit = shortest >= 8 ? 2 : 1;
    return levenshtein(x, y) <= limit;
  }

  const DEFAULT_LAYER_NAME = /^(Frame|Group|Rectangle|Ellipse|Line|Vector|Polygon|Star|Image|Union|Subtract|Intersect|Exclude|Slice|Arrow|Component|Instance)(\s+\d+)?$/;

  // Returns 'numbered' ("Frame 12"), 'bare' ("Vector") or null.
  function defaultLayerName(name) {
    const m = String(name).match(DEFAULT_LAYER_NAME);
    if (!m) return null;
    return m[2] ? 'numbered' : 'bare';
  }

  function isDefaultPropertyName(name) {
    return /^Property\s+\d+$/.test(String(name).trim());
  }

  // "Size=md, State=Hover" -> { Size: 'md', State: 'Hover' }, or null when the
  // name is not in Property=Value form.
  function parseVariantName(name) {
    const parts = String(name).split(',');
    const out = {};
    for (const part of parts) {
      const pieces = part.split('=');
      if (pieces.length !== 2) return null;
      const key = pieces[0].trim();
      const value = pieces[1].trim();
      if (!key || !value) return null;
      out[key] = value;
    }
    return out;
  }

  function looksLikeVariantName(name) {
    return /=/.test(name) && parseVariantName(name) !== null;
  }

  function quote(s) {
    return '"' + s + '"';
  }

  // Show leading/trailing/double spaces so they are visible in the report.
  function showSpaces(s) {
    return '"' + String(s).replace(/ /g, '·') + '"';
  }

  function plural(n, one, many) {
    return n + ' ' + (n === 1 ? one : many || one + 's');
  }

  function uniq(list) {
    const out = [];
    for (const x of list) if (out.indexOf(x) === -1) out.push(x);
    return out;
  }

  function round(n) {
    return Math.round(n * 100) / 100;
  }
  return { levenshtein, stripPropertyId, hasStraySpaces, normalizeToken, casingStyle, firstLetterCase, differOnlyInDigits, looksLikeTypo, defaultLayerName, isDefaultPropertyName, parseVariantName, looksLikeVariantName, quote, showSpaces, plural, uniq, round };
})();

// ---- src/code.mjs
__modules.code = (function () {
  // Code check: compares a component set with its component in code, using a
  // code manifest built by code-manifest/build-manifest.mjs. Pure: no Figma API.
  //
  // Matching order: a manual link the designer made > a Storybook link (the
  // set's node id appears in a Storybook FIGMA const) > the same name
  // ("Checkbox v2" = CheckboxV2). Nothing is guessed beyond that.

  const { normalizeToken, plural, quote, stripPropertyId } = __modules.util;

  const MANIFEST_FORMAT = 'component-set-audit/code-manifest@1';

  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function codeFinding(severity, title, opts) {
    const o = opts || {};
    return {
      check: 'code', severity: severity, title: title, detail: o.detail || '',
      variants: [], path: '', items: o.items || [], nodeIds: [],
    };
  }

  // Returns null when the text is a usable manifest, otherwise a short reason.
  function manifestProblem(m) {
    if (!m || typeof m !== 'object') return 'This is not a code manifest file.';
    if (m.format !== MANIFEST_FORMAT) return 'This file is not a code manifest (expected format ' + MANIFEST_FORMAT + ').';
    if (!m.source || !m.source.commit || !Array.isArray(m.components)) return 'The manifest is incomplete. Build it again.';
    return null;
  }

  function sourceLabel(m) {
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
  function matchSet(set, manifest, settings, manualName) {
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

  function libraryLabel(mod) {
    const parts = String(mod).split('/');
    if (parts[0].charAt(0) === '@' && SCOPES[parts[0]]) {
      const rest = parts.slice(1).filter(function (p) { return p !== 'react'; }).join(' ').replace(/^react-/, '');
      return SCOPES[parts[0]] + (rest ? ' ' + titleCase(rest.replace(/ /g, '-')) : '');
    }
    return mod;
  }

  // Components that render this one (or one of its parts), outside its own family.
  function usedBy(manifest, component) {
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
  function renders(manifest, component) {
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

  function codeNote(manifest, c) {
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
  function codeFile(c) {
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
  function checkCode(snapshot, model, code) {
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
  return { MANIFEST_FORMAT, manifestProblem, sourceLabel, matchSet, libraryLabel, usedBy, renders, codeNote, codeFile, checkCode };
})();

// ---- src/local.mjs
__modules.local = (function () {
  // Local mode: a local component in a product file. Pure: works on the plain
  // data localread.mjs reads from Figma.
  //
  // A local component is not the reference, so this is about how far it is from
  // the design system: what library components it is built on, what was changed
  // on them by hand, which variables come from this file instead of a library,
  // and how much it is used. The Plugin API tells "from another file" (remote),
  // not which library, so the texts say "library", never "design system".

  const { plural, uniq } = __modules.util;

  const LOCAL_CHECKS = [
    { id: 'origin', label: 'Library origin' },
    { id: 'variables', label: 'Variable source' },
  ];

  // Fields of instance.overrides that change colour or size. Text content,
  // visibility and swaps are normal use of a component and are not reported.
  const COLOUR_FIELDS = ['fills', 'strokes', 'fillStyleId', 'strokeStyleId'];
  const SIZE_FIELDS = [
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
  function hardcodedPaints(paints, styled) {
    if (styled) return [];
    return (paints || []).filter(function (p) {
      return p.visible && !p.bound && (p.type === 'SOLID' || /^GRADIENT/.test(p.type));
    });
  }

  // The override entries that change colour or size. Resizing the instance
  // itself (width/height on its root) is how it fits a layout, so it is left out.
  function classifyOverrides(overrides) {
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
  function wrapperKind(local) {
    const lib = local.instances.filter(function (i) { return i.remote; }).length;
    const loc = local.instances.length - lib;
    if (!lib) return 'own';
    return loc || local.ownLayers ? 'composite' : 'thin';
  }

  function usageText(n) {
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
  function originLine(local) {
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
  function localAudit(local) {
    return {
      checks: LOCAL_CHECKS.slice(),
      findings: originFindings(local).concat(variableFindings(local)),
      origin: originLine(local),
    };
  }
  return { LOCAL_CHECKS, COLOUR_FIELDS, SIZE_FIELDS, hardcodedPaints, classifyOverrides, wrapperKind, usageText, originLine, localAudit };
})();

// ---- src/checks.mjs
__modules.checks = (function () {
  // Pure audit logic. Input: a plain, serialisable snapshot of a component set
  // (see snapshot.mjs for how it is read from Figma, and test/fixtures.mjs for
  // hand-made examples). Output: a report with findings. No Figma API here.

  const { checkCode } = __modules.code;
  const { casingStyle, defaultLayerName, firstLetterCase, hasStraySpaces, isDefaultPropertyName, looksLikeTypo, looksLikeVariantName, normalizeToken, parseVariantName, plural, quote, round, showSpaces, stripPropertyId, uniq } = __modules.util;
  const { localAudit } = __modules.local;

  const CHECKS = [
    { id: 'matrix', label: 'Variant matrix' },
    { id: 'naming', label: 'Naming' },
    { id: 'sizing', label: 'Sizing and auto layout' },
    { id: 'tokens', label: 'Tokens and styles' },
    { id: 'properties', label: 'Component properties' },
    { id: 'nested', label: 'Nested instances' },
    { id: 'hygiene', label: 'Layer hygiene' },
    { id: 'docs', label: 'Documentation' },
  ];

  const CODE_CHECK = { id: 'code', label: 'Code' };

  const SEVERITIES = ['error', 'warning', 'info'];

  const LIMITS = {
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
  function walkVariant(variant, visit) {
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

  function pathLabel(path) {
    return path.length ? path.join(' / ') : 'Variant root';
  }

  // ---------------------------------------------------------------------------
  // Variant property model

  function readVariantProps(variant) {
    if (variant.props) return variant.props;
    return parseVariantName(variant.name);
  }

  function variantModel(snapshot) {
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

  function findSizeProperty(model) {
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

  function formatDate(d) {
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  function runAudit(snapshot, options) {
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
  return { CHECKS, CODE_CHECK, SEVERITIES, LIMITS, walkVariant, pathLabel, readVariantProps, variantModel, findSizeProperty, formatDate, runAudit };
})();

// ---- src/markdown.mjs
__modules.markdown = (function () {
  // Report -> Markdown. Pure.

  const { plural } = __modules.util;

  const SEVERITY_LABEL = { error: 'Error', warning: 'Warning', info: 'Info' };

  function severityLabel(s) {
    return SEVERITY_LABEL[s] || s;
  }

  function summaryLine(report, sep) {
    const size = report.single
      ? ['Single component, no variants']
      : [plural(report.variantCount, 'variant'), plural(report.variantPropertyCount, 'variant property', 'variant properties')];
    return size.concat(
      [plural(report.otherPropertyCount, 'other property', 'other properties')],
      report.origin ? [report.origin] : [],
      report.code ? [codeLine(report.code)] : []
    ).join(sep || ' \u00B7 ');
  }

  // "Code: app main @ c0ffee42b, 14 Mar 2026 → CheckboxV2 (Storybook link)"
  function codeLine(code) {
    const via = { manual: 'linked by hand', storybook: 'Storybook link', name: 'same name' };
    return 'Code: ' + code.source + ' \u2192 ' + (code.component ? code.component + ' (' + via[code.via] + ')' : 'no match');
  }

  // The one-line note at the top of the Code check, or null when the set has no
  // component in code: { text: 'SelectItem ← Radix Select (used in Select)', file: 'Select.tsx:114' }.
  function codeNoteOf(report) {
    if (!report.code || !report.code.note) return null;
    return { text: report.code.note, file: report.code.file || '' };
  }

  function reportTitle(report) {
    return 'Audit — ' + report.setName + ' — ' + report.date;
  }

  function esc(s) {
    return String(s).replace(/\|/g, '\\|');
  }

  function variantsLine(f, total) {
    if (!f.variants.length) return '';
    if (f.variants.length === total && total > 1) return 'All ' + total + ' variants';
    if (f.variants.length <= 3) return f.variants.join('; ');
    return f.variants.slice(0, 3).join('; ') + ' and ' + (f.variants.length - 3) + ' more';
  }

  function locationLine(f, total) {
    const parts = [];
    const v = variantsLine(f, total);
    if (v) parts.push(v);
    if (f.path) parts.push(f.path);
    return parts.join(' · ');
  }

  function toMarkdown(report) {
    const lines = [];
    const c = report.counts.bySeverity;
    lines.push('# ' + reportTitle(report));
    lines.push('');
    lines.push(summaryLine(report));
    lines.push('');
    lines.push('**' + c.error + ' errors · ' + c.warning + ' warnings · ' + c.info + ' info**');
    lines.push('');
    lines.push('| Check | Errors | Warnings | Info |');
    lines.push('| --- | ---: | ---: | ---: |');
    for (const check of report.checks) {
      const n = report.counts.byCheck[check.id];
      lines.push('| ' + check.label + ' | ' + n.error + ' | ' + n.warning + ' | ' + n.info + ' |');
    }
    if (!report.findings.length) {
      lines.push('');
      lines.push('No issues found.');
    }
    for (const check of report.checks) {
      const list = report.findings.filter(function (f) { return f.check === check.id; });
      const note = check.id === 'code' ? codeNoteOf(report) : null;
      if (!list.length && !note) continue;
      lines.push('');
      lines.push('## ' + check.label);
      lines.push('');
      if (note) {
        lines.push(esc(note.text) + (note.file ? ' \u2014 `' + esc(note.file) + '`' : ''));
        if (list.length) lines.push('');
      }
      for (const f of list) {
        lines.push('- **' + severityLabel(f.severity) + '** ' + esc(f.title));
        const loc = locationLine(f, report.variantCount);
        if (loc) lines.push('  - Where: ' + esc(loc));
        if (f.detail) lines.push('  - ' + esc(f.detail));
        const items = f.items.slice(0, 20);
        for (const it of items) lines.push('    - ' + esc(it));
        if (f.items.length > items.length) lines.push('    - …and ' + (f.items.length - items.length) + ' more');
      }
    }
    lines.push('');
    lines.push('_Generated by Component Set Audit. Read-only: the component set was not changed._');
    return lines.join('\n') + '\n';
  }
  return { severityLabel, summaryLine, codeLine, codeNoteOf, reportTitle, locationLine, toMarkdown };
})();

// ---- src/summary.mjs
__modules.summary = (function () {
  // The short "what was checked" frame that appears on the canvas after every
  // run, and the Design system / Local switch. Pure:
  // canvas.mjs draws what this returns.

  const { plural } = __modules.util;

  // What is being checked: a design system component or a local component in a
  // product file. Only recorded for now: the checks do not differ yet.
  const FILE_KINDS = ['ds', 'local'];
  const FILE_KIND_LABEL = { ds: 'Design system', local: 'Local component' };

  function fileKindOf(value) {
    return FILE_KINDS.indexOf(value) !== -1 ? value : 'ds';
  }

  function fileKindLabel(kind) {
    return FILE_KIND_LABEL[fileKindOf(kind)];
  }

  // Plugin data key on the summary frame. Its value says what was checked, so a
  // re-run replaces the frame for the same set or the same screens.
  const SUMMARY_DATA_KEY = 'csa-summary';

  function summaryKey(kind, ids) {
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
  function setSummary(report, fileKind) {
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
  function unionBox(boxes) {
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
  function findSpotAbove(anchorBox, size, obstacles, gap, minY) {
    const rect = { x: anchorBox.x, y: anchorBox.y - gap - size.height, width: size.width, height: size.height };
    for (let i = 0; i < 200; i++) {
      if (typeof minY === 'number' && rect.y < minY) return null;
      const hit = obstacles.find(function (o) { return overlaps(rect, o); });
      if (!hit) return rect;
      rect.y = hit.y - gap - size.height;
    }
    return null;
  }
  return { FILE_KINDS, fileKindOf, fileKindLabel, SUMMARY_DATA_KEY, summaryKey, setSummary, unionBox, findSpotAbove };
})();

// ---- src/section.mjs
__modules.section = (function () {
  // Local mode works on a section (or any selection) of local components:
  // check them all, pick the issues, copy a prompt for an agent that fixes
  // them, then the report. Pure: the run is a list of audit reports.
  //
  // run: { name, file, page, date, components: [{ id, name, kind, report }] }
  // kind: thin | composite | own (local.mjs wrapperKind).

  const { toMarkdown, locationLine } = __modules.markdown;
  const { plural } = __modules.util;

  const ITEM_LIMIT = 20;

  function runCounts(run) {
    const c = { error: 0, warning: 0, info: 0 };
    for (const x of run.components) {
      const s = x.report.counts.bySeverity;
      c.error += s.error; c.warning += s.warning; c.info += s.info;
    }
    return c;
  }

  // "3 wrappers · 2 built on library components · 7 fully local"
  function kindsLine(run) {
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
  function sectionSummary(run) {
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

  function sectionMarkdown(run) {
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
  function runFindingId(componentIndex, findingId) {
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
  function agentPrompt(run, pickedIds) {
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
  return { runCounts, kindsLine, sectionSummary, sectionMarkdown, runFindingId, agentPrompt };
})();

// ---- src/snapshot.mjs
__modules.snapshot = (function () {
  // Figma side: find the component set in the selection and read it into a
  // plain snapshot the pure checks can work on. Read-only: nothing here writes
  // to the document.

  const NOT_A_SET = 'This is not a component set. Select a component set, or one of its variants, and run the audit again.';

  function findContainingSet(node) {
    let cur = node;
    while (cur && cur.type !== 'PAGE' && cur.type !== 'DOCUMENT') {
      if (cur.type === 'COMPONENT_SET') return cur;
      cur = cur.parent;
    }
    return null;
  }

  function pageOf(node) {
    let cur = node;
    while (cur && cur.type !== 'PAGE') cur = cur.parent;
    return cur;
  }

  function resolveSelection(selection) {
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

  function paintInfo(p) {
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

  function safe(fn, fallback) {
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
  function readStyleProps(node, out) {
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

  async function takeSnapshot(set) {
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
  return { findContainingSet, pageOf, resolveSelection, paintInfo, safe, readStyleProps, takeSnapshot };
})();

// ---- src/localread.mjs
__modules.localread = (function () {
  // Figma side of Local mode, and what to audit in the selection. Read-only.
  //
  // resolveTarget: a component set, or (new) a single component without
  // variants, or the local component behind a selected instance.
  // readLocal: what local.mjs needs about a local component: library instances
  // inside it and what was changed on them, detached copies, the variables it
  // uses and where they come from, and how often it is used in the file.

  const { findContainingSet, readStyleProps, resolveSelection, safe } = __modules.snapshot;
  const { COLOUR_FIELDS, SIZE_FIELDS } = __modules.local;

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
  async function resolveTarget(selection) {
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
  function asSetLike(component) {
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

  function componentsOf(target) {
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

  async function readLocal(target) {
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
  async function resolveLocalTargets(selection) {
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
  return { resolveTarget, asSetLike, componentsOf, readLocal, resolveLocalTargets };
})();

// ---- src/canvas.mjs
__modules.canvas = (function () {
  // Figma side: draw the report as a frame next to the component set, and the
  // short summary frame after every run. These frames are the only writes this
  // plugin makes. What was checked is never touched; if it sits in a section,
  // the frame goes into the same section and the section grows when needed.

  const { codeNoteOf, locationLine, reportTitle, severityLabel, summaryLine } = __modules.markdown;
  const { SUMMARY_DATA_KEY, findSpotAbove, unionBox } = __modules.summary;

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
  async function loadFonts() {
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

  function buildReportFrame(fonts, report) {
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
  function placementContext(set) {
    let anchor = set;
    let container = set.parent;
    while (container && container.type !== 'SECTION' && container.type !== 'PAGE') {
      anchor = container;
      container = container.parent;
    }
    return { container: container, anchor: anchor };
  }

  // Pure placement: start right of the anchor, step right past anything in the way.
  function findSpot(anchorBox, size, obstacles, gap) {
    const rect = { x: anchorBox.x + anchorBox.width + gap, y: anchorBox.y, width: size.width, height: size.height };
    for (let i = 0; i < 200; i++) {
      const hit = obstacles.find(function (o) { return overlaps(rect, o); });
      if (!hit) return rect;
      rect.x = hit.x + hit.width + gap;
    }
    return rect;
  }

  async function placeReport(set, report) {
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

  function buildSummaryFrame(fonts, s) {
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
  async function placeSummary(targets, summary, key) {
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

  async function placeSectionReport(anchorNodes, run) {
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
  return { loadFonts, buildReportFrame, placementContext, findSpot, placeReport, buildSummaryFrame, placeSummary, placeSectionReport };
})();

// ---- src/main.mjs
__modules.main = (function () {
  // Plugin entry: wires the UI, the snapshot, the checks and the canvas report.

  const { runAudit } = __modules.checks;
  const { toMarkdown } = __modules.markdown;
  const { pageOf, takeSnapshot } = __modules.snapshot;
  const { asSetLike, readLocal, resolveLocalTargets, resolveTarget } = __modules.localread;
  const { agentPrompt, sectionMarkdown, sectionSummary } = __modules.section;
  const { wrapperKind } = __modules.local;
  const { formatDate } = __modules.checks;
  const { plural } = __modules.util;
  const { placeReport, placeSectionReport, placeSummary } = __modules.canvas;
  const { fileKindOf, setSummary, summaryKey } = __modules.summary;
  const { manifestProblem, sourceLabel } = __modules.code;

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
  return {  };
})();

})();
