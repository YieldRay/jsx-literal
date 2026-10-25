# jsx-literal

JSX-like tagged templates backed by `h(type, props, ...children)`, without a JSX
transform. Written in TypeScript and based on [HTM](https://github.com/developit/htm).

## Development

```sh
npm ci
npm run typecheck
npm test
npm run build
```

## Usage

```ts
import jsxLiteral from "jsx-literal";

const h = (
  tag: unknown,
  props: Record<string, unknown> | null,
  ...children: unknown[]
) => ({ tag, props, children });

const html = jsxLiteral.bind(h);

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
const html = jsxLiteral.bind(h, { Fragment });

const view = html`<><my-widget />text</>`;
const explicit = html`<${Fragment}>text</${Fragment}>`;
```

`<></>` calls `h(Fragment, null, ...children)` and requires a configured Fragment.
Explicit Fragment tags do not require options. `</>` only closes shorthand
fragments; other tags must close by name or self-close, as in `<self-close />`.

## React

Bind React's `createElement` and `Fragment` directly. This example requires
`react`, `react-dom`, and a `<div id="app"></div>` mount point.

```js
import { createElement, Fragment } from "react";
import { createRoot } from "react-dom/client";
import jsxLiteral from "jsx-literal";

const html = jsxLiteral.bind(createElement, { Fragment });
const Greeting = ({ name }) => html`<h1 className="greeting">Hello ${name}!</h1>`;

const container = document.getElementById("app");
createRoot(container).render(html`<>
  <${Greeting} name="world" />
  <p>Rendered with React.</p>
</>`);
```

## Preact

Bind Preact's `h` and `Fragment` directly. This example requires `preact` and a
`<div id="app"></div>` mount point.

```js
import { h, Fragment, render } from "preact";
import jsxLiteral from "jsx-literal";

const html = jsxLiteral.bind(h, { Fragment });
const Greeting = ({ name }) => html`<h1 class="greeting">Hello ${name}!</h1>`;

const container = document.getElementById("app");
render(html`<>
  <${Greeting} name="world" />
  <p>Rendered with Preact.</p>
</>`, container);
```

## Diagnostics and Caching

Diagnostics are enabled by default; import `jsx-literal/prod` to disable them.
Syntax errors include template-part and offset information before rendering.

Parsed templates are cached by element factory and template identity, and
static nodes are reused. Dynamic values are evaluated on each call. Bindings
with Fragment options have separate caches.
