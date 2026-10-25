# htm2

A TypeScript port of [HTM](https://github.com/developit/htm): JSX-like tagged
templates backed by `h(type, props, ...children)`, without a JSX transform.

## Development

```sh
npm ci
npm run typecheck
npm test
npm run build
```

## Usage

```ts
import htm from "./src/index.ts";

const h = (
  tag: unknown,
  props: Record<string, unknown> | null,
  ...children: unknown[]
) => ({ tag, props, children });

const html = htm.bind(h);
const name = "world";
const attributes = { id: "greeting" };

const tree = html`<div ...${attributes} class="message">Hello ${name}!</div>`;
```

Templates return a single result, an array for multiple roots, or `undefined`
when empty. Interpolated values pass through without HTML serialization.

Use `<${Component}>...</${Component}>` for components. Static tag names are
unrestricted. Boolean attributes, `...${props}` spreads, interpolated attribute
values and HTML comments are supported. HTML entities remain literal.

For shorthand fragments, provide `Fragment` when binding:

```ts
const Fragment = Symbol("Fragment");
const html = htm.bind(h, { Fragment });

const view = html`<><my-widget />text</>`;
const explicit = html`<${Fragment}>text</${Fragment}>`;
```

`<></>` calls `h(Fragment, null, ...children)` and requires a configured Fragment.
Explicit Fragment tags do not require options. `</>` only closes shorthand
fragments; other tags must close by name or self-close, as in `<self-close />`.

## Diagnostics and Caching

Diagnostics are enabled by default; import `htm2/prod` to disable them.
Syntax errors include template-part and offset information before rendering.

Parsed templates are cached by hyperscript function and template identity, and
static nodes are reused. Dynamic values are evaluated on each call. Bindings
with Fragment options have separate caches.
