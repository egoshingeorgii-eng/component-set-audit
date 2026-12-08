// Small pure helpers shared by the checks. No Figma API here.
// Keep to syntax the Figma sandbox runs as-is: no optional chaining (?.),
// no nullish coalescing (??), no object spread.

export function levenshtein(a, b) {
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
export function stripPropertyId(raw) {
  return String(raw).replace(/#[^#]*$/, '');
}

export function hasStraySpaces(s) {
  return /^\s|\s$|\s{2,}/.test(s);
}

// Lower-case and drop spaces, dashes, underscores and slashes so
// "Hover / Pressed", "hover-pressed" and "HoverPressed" compare equal.
export function normalizeToken(s) {
  return String(s).toLowerCase().replace(/[\s\-_/.]+/g, '');
}

// Casing style of a value, judged by its letters.
// Returns null for values that have no letters or start with a digit
// ("2xl", "16"), because those carry no casing intent.
export function casingStyle(s) {
  const t = String(s).trim();
  if (!/[A-Za-z]/.test(t) || /^[0-9]/.test(t)) return null;
  const letters = t.replace(/[^A-Za-z]/g, '');
  if (letters === letters.toUpperCase()) return letters.length > 1 ? 'UPPERCASE' : 'Capitalised';
  if (letters === letters.toLowerCase()) return 'lowercase';
  const first = t.replace(/^[^A-Za-z]+/, '').charAt(0);
  if (first === first.toUpperCase()) return 'Capitalised';
  return 'camelCase';
}

export function firstLetterCase(s) {
  const m = String(s).match(/[A-Za-z]/);
  if (!m) return null;
  return m[0] === m[0].toUpperCase() ? 'Capitalised' : 'lowercase';
}

// True when two strings differ only in their digits ("Size 1" vs "Size 2").
export function differOnlyInDigits(a, b) {
  return a !== b && a.replace(/[0-9]+/g, '#') === b.replace(/[0-9]+/g, '#');
}

export function looksLikeTypo(a, b) {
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
export function defaultLayerName(name) {
  const m = String(name).match(DEFAULT_LAYER_NAME);
  if (!m) return null;
  return m[2] ? 'numbered' : 'bare';
}

export function isDefaultPropertyName(name) {
  return /^Property\s+\d+$/.test(String(name).trim());
}

// "Size=md, State=Hover" -> { Size: 'md', State: 'Hover' }, or null when the
// name is not in Property=Value form.
export function parseVariantName(name) {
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

export function looksLikeVariantName(name) {
  return /=/.test(name) && parseVariantName(name) !== null;
}

export function quote(s) {
  return '"' + s + '"';
}

// Show leading/trailing/double spaces so they are visible in the report.
export function showSpaces(s) {
  return '"' + String(s).replace(/ /g, '·') + '"';
}

export function plural(n, one, many) {
  return n + ' ' + (n === 1 ? one : many || one + 's');
}

export function uniq(list) {
  const out = [];
  for (const x of list) if (out.indexOf(x) === -1) out.push(x);
  return out;
}

export function round(n) {
  return Math.round(n * 100) / 100;
}
