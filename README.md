# Component Set Audit

A Figma plugin that checks components and lists what needs fixing: missing or duplicate variants, inconsistent naming, size outliers, hard-coded values, unused properties, detached copies, leftover default layer names, and for local components how far they drift from the design system. In Local mode it also writes a prompt for an agent with Figma access that fixes the issues you pick.

It never changes what it checks. It writes two kinds of frames: a short **summary frame** after every run (see [Summary frame](#summary-frame)) and the optional full report frame. Both go next to what was checked.

**Design system / Local** at the top of the window says what you are checking. It is remembered on this computer (not per file) and shown in the summary frame.

- **Design system**: a component in the design system file. It is the reference, so it is checked strictly, and it should have a description and a documentation link.
- **Local**: the local components of a product file, usually kept in a section next to the flows. They are checked for how far they are from the libraries they use (see [Local mode](#local-mode)); description and documentation are not required.

A component set and a single component without variants can both be audited; a single component skips the variant matrix. In Design system mode, selecting an instance of a local component audits its component; an instance from a library says to audit it in the design system file.

## What it checks

| Check | What it flags | Severity |
| --- | --- | --- |
| **Variant matrix** | Duplicate property combinations; variant names not in `Property=Value` form; variants without a value for a property; missing combinations. If less than half of the matrix exists, gaps are shown as info because they are probably intentional. | error / warning / info |
| **Naming** | Values that differ only by case or separators (`Disabled` vs `disabled`); likely typos (`Primary` vs `Primay`); mixed capitalisation within a property's values or across property names; leading, trailing or double spaces; on/off properties using different words (`True/False` vs `Yes/No` vs `On/Off`) or different capitalisation; default names like `Property 1`. | error / warning |
| **Sizing and auto layout** | Variants of the same size (a property named like *size*, or one whose values are `sm / md / lg`, `small / large`…) whose height differs from the majority; variants without auto layout. | warning |
| **Tokens and styles** | Fills and strokes not bound to a colour variable or style; effects without an effect style; text layers without a text style (or only partly styled); padding, gap and corner radius not bound to variables. Grouped per variant; identical findings across variants are merged into one. Spacing is info only. | warning / info |
| **Component properties** | Boolean, text and instance-swap properties not connected to any layer; layers shown in some variants and hidden in others with no boolean property and no single variant property explaining it. | warning / info |
| **Nested instances** | Frames that look like detached instances (named like a variant, e.g. `Size=sm, Type=Check`, or named exactly like a component on the page); instances whose main component is missing; instances of local, non-library components. Components whose name starts with `.` or `_` are treated as private parts and skipped. | warning / info |
| **Layer hygiene** | Default layer names: `Frame 12`, `Rectangle 3`, `Group 5` (warning) and bare `Vector`, `Ellipse` (info). | warning / info |
| **Documentation** (Design system only) | No description (warning); no documentation link (info). Both are read from the set or component, as Dev Mode and the Assets panel show them. | warning / info |
| **Library origin** (Local only) | Colour changed by hand on a library instance inside (warning), size changed by hand (info); detached copies of library components (warning) and of local ones (info); a thin wrapper whose library instance's properties are not exposed (info); a component not used in the file (info). | warning / info |
| **Variable source** (Local only) | Variables defined in this file rather than in a library, one row per variable with the layers that use it. | info |

Each finding names the variant(s) and the layer path. **Select** jumps to the affected layers on the canvas.

## Import and run

1. In Figma desktop, open any design file.
2. Menu → **Plugins → Development → Import plugin from manifest…** and pick `manifest.json` in this folder.
3. Run **Plugins → Development → Component Set Audit** and pick **Design system** or **Local** at the top.

**Design system**: select a component set or a component (or any variant or layer inside it). The audit runs on its own and re-runs when you select another one; press **Re-run** after editing it. Use **Copy as Markdown** to paste the report elsewhere, or **Place report on canvas** to drop a report frame next to the set.

**Local** runs only when you ask, in three steps:

1. Select the section that holds your local components (or a frame, or the components themselves) and press **Check N components**.
2. Tick the issues an agent should fix (or **Errors and warnings** / **All**), then **Copy prompt for agent**. The prompt names the file, page and section, lists each issue with its layers' node ids, and tells the agent to change only those, to prefer the design system's variables and components, and to ask when a fix needs a design decision. Paste it to an agent that can edit Figma (for example Claude with the Figma MCP).
3. Then the report: **Place report on canvas** puts one frame with a report per component next to the section; **Copy report as Markdown** copies it.

## Local mode

A local component is not the reference, so Local mode looks at how far it is from the libraries it uses. Each component in the plugin window, the Markdown copy and the report shows one plain line about it, for example:

- `Wraps Button v2 (library) · used 14 times in this file`: only library instances inside (a thin wrapper);
- `Built on Button v2, Icon (library) + own layers · used 3 times in this file`;
- `No library components inside · not used in this file yet`.

"Used" counts instances of the component (all its variants) in the whole file. Changes on a library instance are taken from Figma's `overrides`: colour (fills, strokes and their styles, said to be hardcoded or a variable/style) and size (font size, radius, padding, gap, stroke weight, inner width/height). Text, visibility, swaps and resizing the instance itself are normal use and are not reported.

The Plugin API tells that a component or variable comes from another file (`remote`), not from which library, so the texts say "library", never "design system". It cannot list a library's components either, so Local mode does not look for a local component that duplicates a library one.

## Summary frame

After every run a small frame appears on the canvas with what was checked and the key numbers, for example `Checked: Button · 24 variants` and under it `3 errors · 5 warnings · 2 info`. In Local mode it sits above the checked section: `Checked: Components · 12 components`, `3 wrappers of a library component · 2 built on library components · 7 fully local` and the counts.

It is placed above what was checked, left-aligned with it, stepping up past anything in the way. In a section with no room above, it goes to the right instead and the section grows. Running again on the same set (or section) replaces the old frame instead of adding another; the frame is found by plugin data, so a summary you moved to another section or page stays. It is not the full report: the plugin window, **Copy as Markdown** and **Place report on canvas** have the full list.

## Report on canvas

The frame is titled `Audit — <set name> — <date>` and uses Inter (Roboto, or any available font, as a fallback). It is placed to the right of the set, stepping past anything already there. If the set sits inside a section, the report goes into the same section and the section grows to fit. Each check lists up to 25 findings; the plugin window and the Markdown copy have the full list.

## Check against code (optional)

Switch on **Check against code** at the top of the window to add an eighth check, **Code**. It compares the set with its component in code: Figma properties and values against props and their values, interaction states against props (hover, focus and pressed count as CSS states; disabled, invalid, loading and similar need a prop), and whether code builds the component from parts while Figma has one set with properties (reported as "decide", not as an error).

When the set has a component in code, the Code check opens with one plain line (not a finding, so it adds nothing to the counts) in the form designers write by hand, with the file and line in the repository under it:

- `SelectItem ← Radix Select (used in Select, SelectField)`: the library the component is built on (from `wraps`; helpers such as `use-…` hooks and `merge-props` are left out) and the components that render it (from `uses` in other components);
- `CheckboxCombobox = Command + Checkbox`: what a composite renders, with parts folded into their owner and plumbing (Tooltip, Popover, Portal…) left out;
- `SelectV2 ← Base UI Select (parts: Content, Group, Item…)`: a component built from parts.

The line shows in the plugin window, in the Markdown copy and on the canvas report. The plugin does not write it anywhere in the file: it stays read-only.

The plugin never reads the repository. It reads a **code manifest**, a JSON file built by [`code-manifest/build-manifest.mjs`](code-manifest/README.md) from a fresh `main` or any branch you pick. Press **Load manifest…** once; the plugin keeps up to three manifests on this computer (for example main and a feature branch) and shows which repo, branch and commit you are comparing with. When the code changes, build the manifest again and load the new file.

A set finds its component in this order, and nothing else is guessed:

1. **Linked by hand**: pick a component from the list under *This set*. The link is remembered for that set.
2. **Storybook links** (checkbox): the set's node id appears in a Storybook `FIGMA` const, and the names agree. Node ids are only unique inside one file, so a copy of the set in another file falls through to the next rule.
3. **Same name** (checkbox): *Checkbox v2* matches `CheckboxV2`.

A set with no match says so. A set that Storybook shows only through a wrapper defined in Storybook (not in the library) gets a warning, because there is nothing in the product to compare with yet.

## Privacy and data handling

Everything runs locally, inside Figma and on your machine.

- **No network.** The plugin's manifest sets `networkAccess.allowedDomains` to `none`, and neither `code.js` nor `ui.html` makes requests: no telemetry, no analytics, no external fonts or scripts.
- **What the plugin stores.** In Figma's `clientStorage` on this computer only: the Design system / Local choice, the code manifests you load and links you set by hand. In the file: the report and summary frames it draws, plus a small re-run key on the summary frame (`setPluginData`, visible only to this plugin). It does not edit your components.
- **Code manifest.** `build-manifest.mjs` runs `git fetch` against your own remote, unpacks the chosen commit into a temp folder, reads it with the repository's own TypeScript and deletes the temp folder afterwards, also when it fails. It sends nothing anywhere else. The output (`code-manifest/out/` by default) describes your component library, so it is git-ignored here; keep it out of public repositories.
- **Reports and agent prompts.** The Markdown copy and the Local mode prompt contain component names, properties, layer names and, with *Check against code*, paths and props from your code. The plugin never sends them anywhere; if you paste them into an AI agent or another service, treat them as you would your design files and source code, and check what your project allows.

## Limitations

- Instances are checked as a whole: their inner layers belong to their own component and are not inspected. Overrides on an instance (for example a hard-coded colour on an instance's fill) are not checked.
- "Hard-coded" means not bound to a variable and not using a style. Whether the variable or style is the *right* one is not checked.
- Detached-instance detection is a name-based heuristic: it compares frame names to component names on the current page and to components used inside the set. Renamed detached frames are not caught.
- Height comparison only runs when a size property can be found; it compares each variant's own height, not its children.
- The visibility hint matches layers across variants by their path of layer names, so renamed or reordered layers with the same name may be matched imperfectly.
- If Figma reports the component set as having errors (for example conflicting variant names), property definitions may be unreadable. The audit then parses variant names instead and notes that unused properties were not checked.
- Very large matrices (over 10,000 combinations) are not enumerated for gaps.

## For developers

No dependencies, no install. Node 20 or newer.

```sh
node --test "test/*.test.mjs"   # run the tests
node build.mjs                  # rebuild code.js from src/
node build.mjs --check          # fail if code.js is out of date
```

- `src/checks.mjs`, `src/util.mjs`, `src/markdown.mjs`: pure logic on a plain snapshot, no Figma API.
- `src/snapshot.mjs`: reads the selected set into that snapshot (read-only).
- `src/local.mjs`: Local mode checks and the origin line, pure. `src/localread.mjs`: what to audit in the selection (set, single component, an instance's local component) and the Local reading (library instances and their overrides, detached copies, variables and their source, usage).
- `src/section.mjs`: Local mode over a section: the run's summary and Markdown, and the agent prompt for the picked issues, pure.
- `src/summary.mjs`: the summary frame's lines, its re-run key and placement above, and the Design system / Local switch, pure.
- `src/canvas.mjs`: draws the report frame and the summary frame.
- `src/main.mjs`: plugin entry and UI messages.
- `code.js` is built from `src/` by `build.mjs` and is what Figma loads; do not edit it by hand.
- `ui.html` is the plugin window, self-contained (no network).
- `code-manifest/build-manifest.mjs` builds the code manifest for *Check against code*; see [its README](code-manifest/README.md). It needs TypeScript in the repository it reads, nothing else.
- `test/fixtures.mjs` holds hand-made snapshots; `test/plugin-mock.test.mjs` runs the built `code.js` against a fake `figma` object.
- `test/privacy.test.mjs` scans the project for personal emails, home folder paths, Figma file links and credentials. To also check for your own company or product words, list them in a `.privacy-denylist` file (one per line); it is git-ignored.

## License

[MIT](LICENSE)
