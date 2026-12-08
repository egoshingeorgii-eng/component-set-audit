# Code manifest

Builds the JSON file that the **Component Set Audit** plugin reads for its *Check against code* option (the Code check and its one-line summary of the component). The file lists a React + TypeScript component library:

- every exported component, with its file and line, its props and their allowed values;
- which components are built from parts (`SelectV2` + `SelectV2Trigger`, `SelectV2Item`…);
- what each component is built on (`wraps`: the packages its own code uses, such as `@radix-ui/react-select` or `cmdk`; plumbing like React, clsx, icons and the repo's own packages is left out) and which library components it renders (`uses`);
- optionally, which Figma set each Storybook page links to (from `export const FIGMA = { key: 'node-id' }` consts).

The script reads a **git ref**, by default a freshly fetched `origin/main`, and never your working copy. It unpacks that ref into a temp folder with `git archive`, so the repository, its branch and any uncommitted changes stay as they are. TypeScript is loaded from the repository's own `node_modules`.

## Run

```bash
node build-manifest.mjs --repo ~/code/app --storybook apps/storybook/src
```

| Option | Default | |
| --- | --- | --- |
| `--repo <path>` | current folder | The git repository. |
| `--ref <branch>` | `main` | The branch to read, for example a feature branch that is not merged yet. |
| `--remote <name>` | `origin` | The remote to fetch from. |
| `--no-fetch` | off | Use the last fetched `<remote>/<ref>` as it is. |
| `--components <dir>` | `libs/ui/src` | The folder with the component sources. |
| `--tsconfig <file>` | nearest `tsconfig.lib.json` / `tsconfig.json` | The tsconfig for the components. |
| `--storybook <dir>` | none | The Storybook sources. Leave it out if the project has no Storybook links. |
| `--out <file>` | `out/code-manifest-<ref>.json` | Where to write the file. |

The output says what was read, for example `app main @ c0ffee42b (2026-03-14)`. The plugin shows the same line, so you always know which code you are comparing with.

If the fetch fails (no network, or a sandbox that blocks git), the script uses the last fetched copy and prints the command to refresh it.

## What it reads, and what it leaves out

- **Props**: the props declared by the component itself and by cva variants, plus props from libraries such as Base UI when they take fixed values (`boolean`, `'sm' | 'md'`). From the HTML attributes only `disabled`, `required`, `readOnly`, `checked`, `open`, `multiple` and `aria-invalid` are kept. Event handlers, `className`, `style` and `children` are left out.
- **Long value lists** (more than 50 values, for example translation keys or icon names) are recorded as text, not as a list.
- **Storybook links**: a key like `field` in `Checkbox/_checkbox.tsx` is matched to the component whose name has all the key's words (`CheckboxFieldV2`). Versioned names (`…V2`) win over unversioned ones. When the story renders a wrapper defined in Storybook itself, the link records that (`storybookComponent`), so the plugin can say the set exists only as a Storybook wrapper. Keys such as `section`, `info`, `skeleton` and `examples` are skipped.
- Only React with TypeScript. Vue, Svelte, Swift and other stacks are not supported.
