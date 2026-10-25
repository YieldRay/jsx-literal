# htm2

A TypeScript port of the [HTM](https://github.com/developit/htm) source in
`../htm/src`. HTM turns tagged templates into calls to a supplied hyperscript
function, so HTML-like syntax can create virtual DOM nodes without a JSX transform.

The core has no runtime dependencies. React and Preact integrations require their
respective optional peer dependencies. This project uses ESM; there is no
CommonJS entry or browser-global export.

## Development

Use Node.js 22.18.0 or newer to run TypeScript directly with built-in type stripping.
The compiler configuration enables strict checking and `erasableSyntaxOnly`.

```sh
npm ci
npm run typecheck
npm test
npm run build
```

The build writes ESM JavaScript, declaration files and source maps to `dist/`.
Relative `.ts` imports are rewritten to `.js` in the JavaScript output. Tests use
Node's built-in test runner.

## Usage

Run this example from the project root, or adjust the imports for your file:

```ts
import htm from './src/index.ts';

const h = (
  tag: unknown,
  props: Record<string, unknown> | null,
  ...children: unknown[]
) => ({ tag, props, children });

const html = htm.bind(h);
const name = 'world';
const attributes = { id: 'greeting' };

const tree = html`<div ...${attributes} class="message">Hello ${name}!</div>`;
```

Bind HTM to a function with the signature `h(type, props, ...children)`. The return
type of that function is inferred by `htm.bind(h)`. Templates can produce a single
result, an array for multiple roots, or `undefined` for an empty template.
Text-only templates and interpolated root values are also supported.

Supported syntax includes dynamic tags (`<${Component} />`), boolean attributes,
object spreads (`...${props}`), interpolated attribute values, nested elements,
HTML comments and shorthand closing tags (`<//>`). Interpolated objects,
functions and child values are passed through rather than serialized as HTML.

For compiled code, import from `./dist/index.js` instead.

## Integrations

Preact:

```ts
import { html, render } from './src/integrations/preact/index.ts';

render(html`<div>Hello Preact!</div>`, document.body);
```

The Preact entry also exports `h` and `Component`. The
`src/integrations/preact/standalone.ts` entry additionally re-exports `Fragment`,
context, ref and hook helpers; the current `tsc` build does not bundle Preact into it.

React:

```ts
import { html } from './src/integrations/react/index.ts';

const view = html`<div>Hello React!</div>`;
```

These adapters bind to the local HTM implementation, not a separately installed
`htm` package. Browser rendering requires a DOM environment.

## Caching and MINI

`src/constants.ts` exports `MINI = false`, selecting the default cached
implementation. Parsed templates are cached by hyperscript function and template
identity. Static subtrees can reuse the same node object across calls, while
dynamic values are evaluated again.

All MINI branches remain in `src/build.ts` and `src/index.ts`. With `MINI = true`,
templates are parsed on every call and invoke `h()` directly, without caching
parsed instructions or static nodes. This permits a smaller bundled
implementation at the cost of repeated parsing.

`src/constants.ts` is the single source of build flags. Set `MINI = true` to
select MINI; the current `tsc` build does not produce a separate MINI entry.
Future build tooling can replace these flags for each build variant.

`DEBUG = true` enables syntax diagnostics by default. Set it to `false` in
production builds to skip validation. Diagnostics reject missing, extra or mismatched closing tags, incomplete
tags, unterminated quotes or comments, and unsupported JS-style comments or
dynamic attribute names. JSX-style unquoted `{...}` attribute values produce a
hint to use `${...}` instead; quote literal values that start with `{`.
Errors are `SyntaxError` instances with a template-part number and offset.
Validation runs before parsing, including in MINI, so invalid templates do not
partially invoke the renderer. It does not interpret interpolation values or
require uppercase tag names to be components. It is not a full HTML validator.

The main test suite targets the default cached implementation; cache-specific
tests do not apply to MINI. Diagnostic tests import the source directly using
the default flags (`MINI = false`, `DEBUG = true`), without creating projects or
copying source files.

## Source Layout

- `src/index.ts`: tagged-template entry, generic types and template cache.
- `src/build.ts`: parser, instruction evaluation and the `treeify` helper.
- `src/constants.ts`: MINI and DEBUG build flags.
- `src/integrations/`: React and Preact adapters.
- `src/index.test.ts`: parser, cache, helper and integration tests.

The copied source retains the upstream copyright and Apache-2.0 license notices.
