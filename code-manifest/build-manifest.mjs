#!/usr/bin/env node
// Builds a code manifest for the Component Set Audit plugin: which React
// components a library exports, their props and allowed values, which ones are
// built from parts, and (optionally) which Figma node each one is linked to in
// Storybook.
//
// It reads the code from a git ref (default: a fresh origin/main), never from
// your working copy, and never changes the repository: the ref is unpacked
// into a temp folder with `git archive`.
//
//   node build-manifest.mjs --repo ~/code/app
//   node build-manifest.mjs --repo ~/code/app --ref my-branch
//   node build-manifest.mjs --repo ~/code/app --components libs/ui/src --storybook apps/storybook/src
//
// Options
//   --repo <path>         git repository (default: current folder)
//   --ref <branch>        branch to read (default: main)
//   --remote <name>       remote to fetch from (default: origin)
//   --no-fetch            use the last fetched <remote>/<ref> as it is
//   --components <dir>    folder with the component sources, relative to the repo (default: libs/ui/src)
//   --tsconfig <file>     tsconfig for the components (default: nearest tsconfig.lib.json / tsconfig.json)
//   --storybook <dir>     Storybook sources with `export const FIGMA = { key: 'node-id' }` links (optional)
//   --out <file>          where to write the JSON (default: ./out/code-manifest-<ref>.json)
//
// Requires TypeScript in the repository's node_modules (it is loaded from there).

import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const FORMAT = 'component-set-audit/code-manifest@1';

// --------------------------------------------------------------------- args

function parseArgs(argv) {
  const o = { repo: process.cwd(), ref: 'main', remote: 'origin', fetch: true, components: 'libs/ui/src', tsconfig: null, storybook: null, out: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = function () {
      const v = argv[++i];
      if (v === undefined) throw new Error('Missing value for ' + a);
      return v;
    };
    if (a === '--repo') o.repo = resolve(next());
    else if (a === '--ref') o.ref = next();
    else if (a === '--remote') o.remote = next();
    else if (a === '--no-fetch') o.fetch = false;
    else if (a === '--components') o.components = next();
    else if (a === '--tsconfig') o.tsconfig = next();
    else if (a === '--storybook') o.storybook = next();
    else if (a === '--out') o.out = resolve(next());
    else if (a === '-h' || a === '--help') { o.help = true; }
    else throw new Error('Unknown option ' + a);
  }
  return o;
}

// ---------------------------------------------------------------------- git

function git(repo, args, opts) {
  return execFileSync('git', ['-C', repo].concat(args), Object.assign({ encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }, opts || {})).trim();
}

function pathExistsAt(repo, sha, path) {
  const r = spawnSync('git', ['-C', repo, 'cat-file', '-e', sha + ':' + path]);
  return r.status === 0;
}

// Nearest folder (walking up from `dir`) that has a package.json at `sha`.
function packageRootAt(repo, sha, dir) {
  let d = dir.replace(/\/+$/, '');
  while (d && d !== '.') {
    if (pathExistsAt(repo, sha, d + '/package.json')) return d;
    d = dirname(d);
  }
  return '.';
}

function extract(repo, sha, paths, dest) {
  mkdirSync(dest, { recursive: true });
  const archive = spawnSync('git', ['-C', repo, 'archive', '--format=tar', sha].concat(paths), { maxBuffer: 1024 * 1024 * 1024 });
  if (archive.status !== 0) throw new Error('git archive failed: ' + String(archive.stderr));
  const tar = spawnSync('tar', ['-x', '-C', dest], { input: archive.stdout, maxBuffer: 1024 * 1024 * 1024 });
  if (tar.status !== 0) throw new Error('tar failed: ' + String(tar.stderr));
}

// The unpacked tree has no node_modules; point it at the repository's own so
// TypeScript can resolve React, Base UI and friends.
function linkNodeModules(repo, dest, packageDirs) {
  for (const d of packageDirs) {
    const real = join(repo, d, 'node_modules');
    const link = join(dest, d, 'node_modules');
    if (existsSync(real) && !existsSync(link)) {
      mkdirSync(dirname(link), { recursive: true });
      symlinkSync(real, link, 'dir');
    }
  }
}

// ------------------------------------------------------------------ files

function walk(dir, out) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name.startsWith('.')) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

const SKIP_FILE = /\.(stories|test|spec)\.[jt]sx?$|\.d\.ts$/;

function componentFiles(root) {
  return walk(root, []).filter(function (f) { return /\.tsx$/.test(f) && !SKIP_FILE.test(f); });
}

function findTsconfig(base, componentsDir, explicit) {
  if (explicit) return join(base, explicit);
  let d = join(base, componentsDir);
  while (d.length >= base.length) {
    for (const name of ['tsconfig.lib.json', 'tsconfig.json']) {
      const p = join(d, name);
      if (existsSync(p)) return p;
    }
    if (d === base) break;
    d = dirname(d);
  }
  return null;
}

// ------------------------------------------------------------- TypeScript

const MAX_VALUES = 50;
const DOM_KEEP = ['disabled', 'required', 'readOnly', 'checked', 'open', 'multiple', 'aria-invalid'];

function originOf(fileName, base) {
  const f = fileName.split(sep).join('/');
  if (f.indexOf('/@types/react/') !== -1) return 'dom';
  if (f.indexOf('class-variance-authority') !== -1) return 'variants';
  if (f.indexOf('/node_modules/') !== -1) return 'library';
  if (fileName.indexOf(base) === 0) return 'own';
  return 'library';
}

function describeType(ts, checker, type) {
  const t = checker.getNonNullableType(type);
  if (t.getCallSignatures().length) return null; // handlers, render functions
  const parts = t.isUnion() ? t.types : [t];
  const values = [];
  let finite = true;
  let onlyBoolean = true;
  for (const p of parts) {
    if (p.flags & ts.TypeFlags.BooleanLiteral) {
      values.push(checker.typeToString(p));
    } else if (p.isStringLiteral()) {
      values.push(p.value); onlyBoolean = false;
    } else if (p.isNumberLiteral()) {
      values.push(String(p.value)); onlyBoolean = false;
    } else if (p.flags & ts.TypeFlags.Boolean) {
      values.push('true', 'false');
    } else {
      finite = false; onlyBoolean = false;
    }
  }
  const uniq = values.filter(function (v, i) { return values.indexOf(v) === i; });
  // Huge unions are keys (translations, icon names), not design choices.
  if (finite && uniq.length > MAX_VALUES) return { kind: 'text', valueCount: uniq.length };
  if (finite && uniq.length) {
    if (onlyBoolean) return { kind: 'boolean', values: ['true', 'false'] };
    return { kind: 'enum', values: uniq };
  }
  if (t.flags & ts.TypeFlags.String) return { kind: 'text' };
  const s = checker.typeToString(t);
  if (/ReactNode|ReactElement|JSX\.Element/.test(s)) return { kind: 'slot' };
  return { kind: 'other' };
}

function looksLikeComponentReturn(checker, sig) {
  const s = checker.typeToString(sig.getReturnType());
  return /Element|ReactNode|ReactElement|ReactPortal|null/.test(s);
}

// Packages that are plumbing, not the thing a component is built on.
// The repo's own workspace packages (its npm scope, read from the root package.json) aren't a base either.
let OWN_SCOPE = null;
const NOT_A_BASE = /^(react|react-dom|react\/.*|clsx|class-variance-authority|tailwind-merge|lucide-react|@phosphor-icons\/.*|date-fns.*|ahooks|lodash.*|zod|next(\/.*)?|@tanstack\/react-query|i18next|react-i18next|use-.*)$/;

// local name -> module, for the non-relative imports of a file (type-only ones skipped).
function importMap(ts, sf) {
  const map = {};
  for (const st of sf.statements) {
    if (st.kind !== ts.SyntaxKind.ImportDeclaration || !st.importClause || st.importClause.isTypeOnly) continue;
    const mod = st.moduleSpecifier.text;
    if (/^[.\/]/.test(mod)) continue;
    const c = st.importClause;
    if (c.name) map[c.name.text] = mod;
    const nb = c.namedBindings;
    if (nb && nb.kind === ts.SyntaxKind.NamespaceImport) map[nb.name.text] = mod;
    if (nb && nb.kind === ts.SyntaxKind.NamedImports) {
      for (const el of nb.elements) if (!el.isTypeOnly) map[el.name.text] = mod;
    }
  }
  return map;
}

// What a component's own code touches: packages it is built on (wraps) and
// JSX tags it renders (tags, resolved to library components later).
function bodyFacts(ts, node, imports) {
  const wraps = [];
  const tags = [];
  (function visit(n) {
    if (n.kind === ts.SyntaxKind.Identifier) {
      const mod = imports[n.text];
      if (mod && !NOT_A_BASE.test(mod) && !(OWN_SCOPE && String(mod).startsWith(OWN_SCOPE + '/')) && wraps.indexOf(mod) === -1) wraps.push(mod);
    }
    if (n.kind === ts.SyntaxKind.JsxOpeningElement || n.kind === ts.SyntaxKind.JsxSelfClosingElement) {
      const t = n.tagName.getText();
      if (/^[A-Z]/.test(t) && tags.indexOf(t) === -1) tags.push(t);
    }
    ts.forEachChild(n, visit);
  })(node);
  return { wraps: wraps, tags: tags };
}

function extractComponents(ts, program, checker, files, base) {
  const out = [];
  const warnings = [];
  for (const file of files) {
    const sf = program.getSourceFile(file);
    if (!sf) { warnings.push('Not in the TypeScript program: ' + relative(base, file)); continue; }
    const modSym = checker.getSymbolAtLocation(sf);
    const imports = importMap(ts, sf);
    if (!modSym) continue;
    const inFile = [];
    for (const exp of checker.getExportsOfModule(modSym)) {
      const name = exp.getName();
      if (!/^[A-Z]/.test(name)) continue;
      const sym = (exp.flags & ts.SymbolFlags.Alias) ? checker.getAliasedSymbol(exp) : exp;
      const decl = sym.valueDeclaration || (sym.declarations && sym.declarations[0]);
      if (!decl || decl.getSourceFile() !== sf) continue; // re-exports are listed where they are declared
      const type = checker.getTypeOfSymbolAtLocation(sym, decl);
      const sigs = type.getCallSignatures();
      if (!sigs.length) continue;
      const sig = sigs[0];
      if (sig.getParameters().length > 2 || !looksLikeComponentReturn(checker, sig)) continue;
      const param = sig.getParameters()[0];
      const props = [];
      if (param) {
        const propsType = checker.getTypeOfSymbolAtLocation(param, decl);
        for (const p of propsType.getApparentProperties()) {
          const pname = p.getName();
          if (pname === 'children' || pname === 'className' || pname === 'style' || pname === 'ref' || pname === 'key') continue;
          const pdecl = p.declarations && p.declarations[0];
          const origin = pdecl ? originOf(pdecl.getSourceFile().fileName, base) : 'variants';
          if (origin === 'dom' && DOM_KEEP.indexOf(pname) === -1) continue;
          const d = describeType(ts, checker, checker.getTypeOfSymbolAtLocation(p, decl));
          if (!d) continue;
          if (origin === 'library' && d.kind !== 'enum' && d.kind !== 'boolean') continue;
          if (origin === 'dom' && d.kind !== 'boolean' && d.kind !== 'enum') continue;
          props.push(Object.assign({ name: pname, origin: origin }, d));
        }
      }
      props.sort(function (a, b) { return a.name < b.name ? -1 : a.name > b.name ? 1 : 0; });
      const facts = bodyFacts(ts, decl, imports);
      const line = sf.getLineAndCharacterOfPosition(decl.getStart()).line + 1;
      inFile.push({ name: name, file: relative(base, file).split(sep).join('/'), line: line, kind: 'props', props: props, wraps: facts.wraps, tags: facts.tags });
    }
    // Built from parts: SelectV2 + SelectV2Trigger, SelectV2Item… in one file.
    for (const c of inFile) {
      const parts = inFile.filter(function (o) { return o !== c && o.name.indexOf(c.name) === 0 && /^[A-Z]/.test(o.name.slice(c.name.length)); });
      if (parts.length >= 2) {
        const owner = inFile.find(function (o) { return o !== c && c.name.indexOf(o.name) === 0 && /^[A-Z]/.test(c.name.slice(o.name.length)); });
        if (!owner) { c.kind = 'parts'; c.parts = parts.map(function (p) { return p.name; }); }
      }
    }
    for (const c of inFile) {
      const owner = inFile.find(function (o) { return o.kind === 'parts' && o.parts.indexOf(c.name) !== -1; });
      if (owner) c.partOf = owner.name;
      out.push(c);
    }
  }
  const names = {};
  for (const c of out) names[c.name] = true;
  for (const c of out) {
    c.uses = c.tags.map(function (t) { return t.split('.')[0]; })
      .filter(function (t, i, all) { return names[t] && t !== c.name && all.indexOf(t) === i; });
    delete c.tags;
  }
  out.sort(function (a, b) { return a.name < b.name ? -1 : a.name > b.name ? 1 : 0; });
  return { components: out, warnings: warnings };
}

// -------------------------------------------------------------- Storybook

const NOT_A_SET = ['section', 'info', 'skeleton', 'examples', 'example', 'page', 'overview', 'phone', 'docs'];

function stringObject(ts, node) {
  let n = node;
  while (n && (n.kind === ts.SyntaxKind.AsExpression || n.kind === ts.SyntaxKind.SatisfiesExpression || n.kind === ts.SyntaxKind.ParenthesizedExpression)) n = n.expression;
  if (!n || n.kind !== ts.SyntaxKind.ObjectLiteralExpression) return null;
  const out = {};
  for (const prop of n.properties) {
    if (prop.kind !== ts.SyntaxKind.PropertyAssignment) continue;
    const key = prop.name && (prop.name.text || prop.name.escapedText);
    const v = prop.initializer;
    if (key && v && (v.kind === ts.SyntaxKind.StringLiteral || v.kind === ts.SyntaxKind.NoSubstitutionTemplateLiteral)) out[key] = v.text;
  }
  return out;
}

function words(s) {
  return String(s).replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}

// Picks the component a Storybook FIGMA key points at. Key words must all be in
// the name ("field" -> CheckboxFieldV2); folder words break ties; a versioned
// name (…V2) beats an unversioned one; shorter beats longer. Returns the single
// best name, or null plus the tied candidates.
export function pickComponent(key, folder, pool) {
  const isSet = key.toLowerCase() === 'set';
  const keyWords = isSet ? words(folder) : words(key);
  const folderWords = words(folder);
  const scored = [];
  for (const name of pool) {
    const lower = name.toLowerCase();
    if (!keyWords.every(function (w) { return lower.indexOf(w) !== -1; })) continue;
    let score = 0;
    for (const w of folderWords) if (lower.indexOf(w) !== -1) score += 4;
    if (/V\d+$/.test(name)) score += 2;
    score -= name.length / 100;
    scored.push({ name: name, score: score });
  }
  scored.sort(function (a, b) { return b.score - a.score; });
  if (!scored.length) return { component: null, candidates: [] };
  if (scored.length > 1 && Math.abs(scored[0].score - scored[1].score) < 0.005) {
    return { component: null, candidates: scored.slice(0, 8).map(function (s) { return s.name; }) };
  }
  return { component: scored[0].name, candidates: [] };
}

function localComponents(ts, sf) {
  const out = [];
  for (const st of sf.statements) {
    const exported = st.modifiers && st.modifiers.some(function (m) { return m.kind === ts.SyntaxKind.ExportKeyword; });
    if (!exported) continue;
    if (st.kind === ts.SyntaxKind.FunctionDeclaration && st.name && /^[A-Z]/.test(st.name.text)) out.push(st.name.text);
    if (st.kind === ts.SyntaxKind.VariableStatement) {
      for (const d of st.declarationList.declarations) {
        const init = d.initializer;
        if (d.name && /^[A-Z][a-z]/.test(d.name.text) && init && (init.kind === ts.SyntaxKind.ArrowFunction || init.kind === ts.SyntaxKind.CallExpression)) out.push(d.name.text);
      }
    }
  }
  return out;
}

function storybookLinks(ts, storyRoot, base, componentNames) {
  const links = [];
  let figmaFileKey = null;
  for (const file of walk(storyRoot, [])) {
    if (!/\.tsx?$/.test(file)) continue;
    const text = readFileSync(file, 'utf8');
    if (text.indexOf('FIGMA') === -1) continue;
    const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const idents = {};
    (function visit(n) {
      if (n.kind === ts.SyntaxKind.Identifier) idents[n.text] = true;
      ts.forEachChild(n, visit);
    })(sf);
    for (const st of sf.statements) {
      if (st.kind !== ts.SyntaxKind.VariableStatement) continue;
      for (const d of st.declarationList.declarations) {
        const vname = d.name && d.name.text;
        if (vname === 'FIGMA_FILE_KEY' && d.initializer && d.initializer.kind === ts.SyntaxKind.StringLiteral) figmaFileKey = d.initializer.text;
        if (vname !== 'FIGMA') continue;
        const obj = stringObject(ts, d.initializer);
        if (!obj) continue;
        const folder = basename(dirname(file));
        const local = localComponents(ts, sf);
        const fromLibrary = componentNames.filter(function (n) { return idents[n] && local.indexOf(n) === -1; });
        const mentioned = fromLibrary.concat(local);
        for (const key of Object.keys(obj)) {
          if (NOT_A_SET.indexOf(key.toLowerCase()) !== -1) continue;
          const nodeId = obj[key];
          if (!/^\d+:\d+$/.test(nodeId)) continue;
          let pick = pickComponent(key, folder, mentioned);
          if (!pick.component && !pick.candidates.length) {
            // Not rendered by name in this file: look in the whole library, but
            // only at names that share a word with the folder (Badge/…).
            const fw = words(folder);
            const related = componentNames.filter(function (n) { const l = n.toLowerCase(); return fw.some(function (w) { return l.indexOf(w) !== -1; }); });
            pick = pickComponent(key, folder, related);
          }
          const name = pick.component;
          // The story may render its own wrapper defined right in Storybook.
          const storybookOnly = !!name && local.indexOf(name) !== -1;
          links.push({
            nodeId: nodeId,
            component: name && (!storybookOnly || componentNames.indexOf(name) !== -1) ? name : null,
            storybookComponent: storybookOnly ? name : null,
            candidates: pick.candidates,
            via: relative(base, file).split(sep).join('/') + ' FIGMA.' + key,
          });
        }
      }
    }
  }
  return { links: links, figmaFileKey: figmaFileKey };
}

// ------------------------------------------------------------------- main

export function build(opts) {
  const repo = opts.repo;
  const remoteRef = opts.remote + '/' + opts.ref;
  let fetched = false;
  let fetchError = null;
  if (opts.fetch) {
    try { git(repo, ['fetch', opts.remote, opts.ref + ':refs/remotes/' + remoteRef]); fetched = true; }
    catch (e) { fetchError = String((e.stderr || e.message || e)).trim().split('\n').pop(); }
  }
  // Prefer the remote branch; fall back to a local one that was never pushed.
  let sha;
  let readFrom = remoteRef;
  try { sha = git(repo, ['rev-parse', '--verify', remoteRef + '^{commit}']); }
  catch (e) {
    try { sha = git(repo, ['rev-parse', '--verify', 'refs/heads/' + opts.ref + '^{commit}']); readFrom = opts.ref + ' (local, not pushed)'; fetched = false; fetchError = null; }
    catch (e2) { throw new Error('No branch ' + opts.ref + ' on ' + opts.remote + ' or locally.'); }
  }
  const commitDate = git(repo, ['show', '-s', '--format=%cI', sha]);
  let remoteUrl = '';
  try { remoteUrl = git(repo, ['remote', 'get-url', opts.remote]); } catch (e) { remoteUrl = ''; }
  const repoName = (remoteUrl.match(/[:/]([^/:]+\/[^/]+?)(\.git)?$/) || [])[1] || basename(repo);

  const componentsDir = opts.components.replace(/\/+$/, '');
  if (!pathExistsAt(repo, sha, componentsDir)) throw new Error(componentsDir + ' does not exist on ' + remoteRef);
  const pkgRoot = packageRootAt(repo, sha, componentsDir);
  const rootFiles = git(repo, ['ls-tree', '--name-only', sha]).split('\n').filter(function (n) { return /^tsconfig.*\.json$|^package\.json$/.test(n); });
  const paths = [pkgRoot === '.' ? componentsDir : pkgRoot].concat(rootFiles);
  const storyDir = opts.storybook ? opts.storybook.replace(/\/+$/, '') : null;
  if (storyDir) {
    if (!pathExistsAt(repo, sha, storyDir)) throw new Error(storyDir + ' does not exist on ' + remoteRef);
    paths.push(storyDir);
  }

  const base = join(tmpdir(), 'figma-code-manifest-' + sha.slice(0, 12));
  if (existsSync(base)) rmSync(base, { recursive: true, force: true });
  // The unpacked sources are private: remove them even when reading fails.
  let res = null;
  let sb = null;
  try {
    extract(repo, sha, paths, base);
    linkNodeModules(repo, base, ['.', pkgRoot]);

    const requireFromRepo = createRequire(join(repo, 'package.json'));
    const ts = requireFromRepo('typescript');
    const rootName = requireFromRepo('./package.json').name || '';
    OWN_SCOPE = rootName.startsWith('@') ? rootName.split('/')[0] : null;

    const tsconfigPath = findTsconfig(base, componentsDir, opts.tsconfig);
    let options = { jsx: ts.JsxEmit.ReactJSX, strict: true, moduleResolution: ts.ModuleResolutionKind.Bundler, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, skipLibCheck: true, noEmit: true };
    if (tsconfigPath) {
      const parsed = ts.getParsedCommandLineOfConfigFile(tsconfigPath, {}, Object.assign({}, ts.sys, { onUnRecoverableConfigFileDiagnostic: function () {} }));
      if (parsed) options = Object.assign({}, parsed.options, { noEmit: true, skipLibCheck: true, types: [] });
    }
    const files = componentFiles(join(base, componentsDir));
    const program = ts.createProgram(files, options);
    const checker = program.getTypeChecker();
    res = extractComponents(ts, program, checker, files, base);

    sb = { links: [], figmaFileKey: null };
    if (storyDir) sb = storybookLinks(ts, join(base, storyDir), base, res.components.map(function (c) { return c.name; }));
  } finally {
    rmSync(base, { recursive: true, force: true });
  }

  return {
    format: FORMAT,
    source: {
      repo: repoName,
      ref: opts.ref,
      remote: opts.remote,
      commit: sha,
      commitDate: commitDate,
      readFrom: readFrom,
      fetched: fetched,
      fetchError: fetchError,
      components: componentsDir,
      storybook: storyDir,
      figmaFileKey: sb.figmaFileKey,
      generatedAt: new Date().toISOString(),
    },
    components: res.components,
    figmaLinks: sb.links,
    warnings: res.warnings,
  };
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (isMain) {
  try {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.help) {
      console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').filter(function (l) { return l.indexOf('//') === 0; }).map(function (l) { return l.replace(/^\/\/ ?/, ''); }).join('\n'));
      process.exit(0);
    }
    const manifest = build(opts);
    const here = dirname(fileURLToPath(import.meta.url));
    const out = opts.out || join(here, 'out', 'code-manifest-' + opts.ref.replace(/[^\w.-]+/g, '-') + '.json');
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, JSON.stringify(manifest) + '\n');
    const s = manifest.source;
    const linked = manifest.figmaLinks.filter(function (l) { return l.component; }).length;
    if (!s.fetched && s.readFrom.indexOf('local') === -1) console.warn('Warning: could not fetch ' + s.remote + '/' + s.ref + (s.fetchError ? ' (' + s.fetchError + ')' : '') + '. Used the last fetched copy. To refresh, run: git -C "' + opts.repo + '" fetch ' + s.remote + ' ' + s.ref);
    console.log('Code: ' + s.repo + ' ' + s.readFrom + ' @ ' + s.commit.slice(0, 9) + ' (' + s.commitDate.slice(0, 10) + ')');
    console.log(manifest.components.length + ' components, ' + manifest.components.filter(function (c) { return c.kind === 'parts'; }).length + ' built from parts');
    if (s.storybook) console.log(manifest.figmaLinks.length + ' Storybook links to Figma, ' + linked + ' matched to a component');
    if (manifest.warnings.length) console.log(manifest.warnings.length + ' warnings (see the "warnings" field)');
    console.log('Wrote ' + out);
  } catch (e) {
    console.error('Error: ' + (e && e.message ? e.message : e));
    process.exit(1);
  }
}
