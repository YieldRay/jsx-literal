# jsx-literal

JSX-like tagged templates backed by `h(type, props, ...children)`, without a JSX
transform. Inspired by [HTM](https://github.com/developit/htm).

## Usage

```ts
import createJsxLiteral from "jsx-literal";

const h = (
  tag: unknown,
  props: Record<PropertyKey, unknown> | null,
  ...children: unknown[]
) => ({ tag, props, children });

const html = createJsxLiteral(h);

const name = "world";
const attributes = { id: "greeting" };
const tree = html`<div ...${attributes} class="message">Hello ${name}!</div>`;
// -> { tag: "div", props: { id: "greeting", class: "message" }, children: ["Hello ", "world", "!"] }
```

Register names with `createJsxLiteral(h, { components: { App, "": Fragment } })`,
or pass components directly with `<${App} />`. Static names use an own registry
entry first, otherwise the name itself; `<></>` uses the same rule for `""`.

When used in browser directly, you may use importmap.

```html
<script type="importmap">
{
  "imports": {
    "jsx-literal": "https://esm.yieldray.fun/jsx-literal",
    "jsx-literal/": "https://esm.yieldray.fun/jsx-literal/",
    "react": "https://esm.yieldray.fun/react",
    "react/": "https://esm.yieldray.fun/react/",
    "react-dom": "https://esm.yieldray.fun/react-dom",
    "react-dom/": "https://esm.yieldray.fun/react-dom/"
  }
}
</script>
```

## React

> This targets `React.createElement`, not `react/jsx-runtime`.

```js
import { createElement, Fragment } from "react";
import { createRoot } from "react-dom/client";
import createJsxLiteral from "jsx-literal";

const html = createJsxLiteral(createElement, {
  components: { "": Fragment },
});
const Greeting = ({ name }) => html`<h1 className="greeting">Hello ${name}!</h1>`;

const view = html`<>
  <${Greeting} name="world" />
  <p>Rendered with React.</p>
</>`;

createRoot(document.getElementById("app")).render(view);
```

## Preact

```js
import { h, Fragment, render } from "preact";
import createJsxLiteral from "jsx-literal";

const html = createJsxLiteral(h, {
  components: { "": Fragment },
});
const Greeting = ({ name }) => html`<h1 class="greeting">Hello ${name}!</h1>`;

const view = html`<>
  <${Greeting} name="world" />
  <p>Rendered with Preact.</p>
</>`;

render(view, document.getElementById("app"));
```

## Syntax

### Tags

```ts
html`<div />`;                           // Self-closing element
html`<div><span>text</span></div>`;       // Nested elements
html`<my-widget /><svg:path />`;         // Custom names
html`<App></App>`;                       // Registered name, otherwise "App"
html`<UI.Button />`;                     // Exact registry key, not a property path
html`<${Component} />`;                  // Interpolated factory tag
html`<${Component}>text</${Component}>`;  // Paired interpolated tags
html`<>text<span /></>`;                 // Empty name, using components[""] or ""
```

Names are case-sensitive; dotted names are exact registry keys. Interpolated tags
bypass the registry and must be a single expression. In development, static
closing names match the opening spelling; interpolated pairs compare resolved
tags. All elements, including HTML void elements, need a closing tag or `/>`.

### Attributes

```ts
html`<input disabled />`;                        // true
html`<div title="text" data-note='text' />`;      // Quoted strings
html`<div title="" />`;                          // Empty string
html`<div data-id=42 />`;                        // Unquoted literal is a string
html`<div value=${value} />`;                     // Original value, without coercion
html`<div title="hello ${name}!" />`;             // String concatenation
html`<div title='${name}' />`;                    // Quoted expression is a string
html`<div data-path=/users/${id} />`;             // Unquoted concatenation
html`<div data-pair=${first}${second} />`;        // Adjacent expressions concatenate
html`<div ...${props} id="last" />`;              // Ordered spread and override
html`<div "custom name"=${value} ""="empty" />`;  // Quoted and empty attribute names
```

Whitespace around `=` and adjacent quoted attributes (`x="1"y='2'`) are allowed.
Quoted values preserve spaces, newlines and markup characters. Unquoted values
end at whitespace, `>` or `/>`; other slashes and equals signs remain literal.

Later attributes and spreads override earlier ones. Spreads copy own enumerable
string and symbol properties; nullish spreads are ignored. Use spreads for
computed names. The factory handles `class`, `className`, `key`, `ref` and events.

### Children and Roots

```ts
html`<div>hello ${name}</div>`;              // Text and expression children
html`<div>${items}${null}${false}${0}</div>`; // Values pass through unchanged
html`<div>${html`<span>nested</span>`}</div>`; // Nested template result
html`<div>${"<b>text</b>"}</div>`;           // String child, not parsed markup
html`hello`;                               // String root
html`${value}`;                            // Original value as the root
html`<a /><b />`;                          // Multiple roots return an array
html``;                                    // Empty template returns undefined
```

Children pass through unchanged, including arrays; the factory decides how to
render them. One root returns directly, multiple roots return an array, and an
empty template returns `undefined`.

### Text, Escapes and Comments

```ts
html`<p>
  hello
  world
</p>`;                               // Text becomes "hello world"
html`<p>${" "}</p>`;                  // Explicit whitespace is preserved
html`<p>{literal}</p>`;               // Braces alone are literal text
html`<p>\${literal}</p>`;             // Escaped interpolation is literal text
html`<p>\u0041 &amp;</p>`;            // Text is "A &amp;", not "A &"
html`<div><!-- ignored ${value} --></div>`;
```

Text uses JSX line folding: tabs become spaces, multiline indentation and blank
lines are removed, and nonempty lines join with spaces. Single-line spaces and
quoted attributes are preserved. JavaScript escapes are cooked; HTML entities
stay literal. Comments ignore their contents, including interpolations.

### Not Supported

- JSX expressions such as `value={value}` or `{...props}`: use `${value}` or `...${props}`.
- Computed attribute names or partially interpolated tag names.
- JavaScript-style comments inside tags, declarations such as `<!DOCTYPE>`, or `<//>` closing tags.

## Diagnostics and Caching

Development diagnostics run before rendering and include template-part and offset
locations. Import `jsx-literal/prod` for the production build.

Each template tag caches templates by identity and reuses static nodes. Dynamic
values are evaluated on each call; separate tags have independent caches.

The registry is retained by reference and read at compilation. Changes affect new
templates, not cached ones.

## Development

```sh
npm install
npm run typecheck
npm test
npm run build
```
