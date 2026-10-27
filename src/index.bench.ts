import assert from "node:assert/strict";
import htmImport from "htm";
import type { Props } from "./index.ts";

// Compare the emitted library with HTM's published build, not unbundled sources.
const build = process.env.NODE_ENV === "production" ? "prod" : "dev";
const { default: createJsxLiteral } = (await import(
  new URL(`../dist/${build}/index.js`, import.meta.url).href
)) as { default: typeof import("./index.ts").default };

interface BenchContext {
  start(): void;
  end(operations: number): unknown;
}

// @ts-expect-error @types/node does not yet declare the experimental node:bench API.
const { bench, suite } = (await import("node:bench")) as {
  bench(name: string, fn: (b: BenchContext) => void): Promise<unknown>;
  suite(name: string, fn: () => void): Promise<unknown>;
};

const createFactory =
  () =>
  (tag: unknown, props: Props | null, ...children: any[]) => ({
    tag,
    props,
    children,
  });
const h = createFactory();
type VNode = ReturnType<typeof h>;
type BenchmarkTag = (
  strings: TemplateStringsArray,
  ...values: unknown[]
) => VNode;
// HTM's CommonJS declarations do not describe its ESM default export in NodeNext.
const htm = htmImport as unknown as {
  bind(factory: typeof h): BenchmarkTag;
};
const operations = 10_000;
const indexTotal = (operations * (operations - 1)) / 2;
const libraries = [
  {
    name: "jsx-literal",
    create: (): BenchmarkTag =>
      createJsxLiteral(createFactory()) as BenchmarkTag,
  },
  {
    name: "htm",
    // HTM caches by factory identity, so each tag needs a fresh factory.
    create: (): BenchmarkTag => htm.bind(createFactory()) as BenchmarkTag,
  },
];

// Observe every result inside the loop; keep assertions outside the timed region.
function measure(
  b: BenchContext,
  count: number,
  render: (i: number) => VNode,
  observe: (node: VNode, i: number) => number,
  expected: number,
): void {
  let total = 0;
  b.start();
  for (let i = 0; i < count; i++) total += observe(render(i), i);
  b.end(count);
  assert.equal(total, expected);
}

for (const library of libraries) {
  suite(`${library.name}: cached templates`, () => {
    const html = library.create();
    const renderStatic = () =>
      html`<main class="page"><h1>Title</h1><p>Static content</p></main>`;
    const staticRoot = renderStatic();

    bench(`${library.name}: static tree reuse (no factory calls)`, (b) => {
      measure(
        b,
        operations,
        renderStatic,
        (node) => Number(node === staticRoot),
        operations,
      );
    });

    const renderText = (i: number) => html`<p>Hello ${i}</p>`;
    renderText(0);
    bench(`${library.name}: interpolated text child`, (b) => {
      measure(
        b,
        operations,
        renderText,
        (node) => node.children[0].length + node.children[1],
        operations * 6 + indexTotal,
      );
    });

    const renderAttributes = (i: number) =>
      html`<a id=${i} title="item ${i & 7}">link</a>`;
    renderAttributes(0);
    bench(`${library.name}: dynamic and concatenated attributes`, (b) => {
      measure(
        b,
        operations,
        renderAttributes,
        (node) =>
          node.props!.id + node.props!.title.length + node.children[0].length,
        indexTotal + operations * 10,
      );
    });

    const props = [
      { id: -1, title: "first", disabled: false },
      { id: -1, title: "other", disabled: true },
    ];
    const renderSpread = (i: number) =>
      html`<input ...${props[i & 1]} id=${i} />`;
    renderSpread(0);
    bench(`${library.name}: spread props and ordered override`, (b) => {
      measure(
        b,
        operations,
        renderSpread,
        (node) =>
          node.props!.id +
          node.props!.title.length +
          Number(node.props!.disabled),
        indexTotal + operations * 5 + operations / 2,
      );
    });

    const components = [Symbol("First"), Symbol("Second")];
    const renderComponent = (i: number) => {
      const Component = components[i & 1];
      return html`<${Component}><span>fixed</span>${i}</${Component}>`;
    };
    const staticChild = renderComponent(0).children[0];
    bench(`${library.name}: dynamic paired tags with a cached child`, (b) => {
      measure(
        b,
        operations,
        renderComponent,
        (node, i) =>
          Number(node.tag === components[i & 1]) +
          Number(node.children[0] === staticChild) +
          node.children[1],
        indexTotal + operations * 2,
      );
    });

    const renderNested = (i: number) =>
      html`<main><header>fixed</header><section><p>${i}</p></section></main>`;
    const staticHeader = renderNested(0).children[0];
    bench(`${library.name}: nested dynamic leaf with a cached sibling`, (b) => {
      measure(
        b,
        operations,
        renderNested,
        (node) =>
          Number(node.children[0] === staticHeader) +
          node.children[1].children[0].children[0],
        indexTotal + operations,
      );
    });
  });

  suite(`${library.name}: uncached templates`, () => {
    bench(`${library.name}: first compile and render`, (b) => {
      const count = 1_000;
      const html = library.create();
      // Fresh identities force cache misses; input allocation is not timed.
      const templates = Array.from(
        { length: count },
        (): TemplateStringsArray => {
          const strings = ["<main id=", "><span>fixed</span>", "</main>"];
          return Object.freeze(
            Object.defineProperty(strings, "raw", {
              value: Object.freeze([...strings]),
            }),
          ) as unknown as TemplateStringsArray;
        },
      );
      measure(
        b,
        count,
        (i) => html(templates[i], i, i),
        (node) =>
          node.props!.id +
          node.children[0].children[0].length +
          node.children[1],
        count * (count - 1) + count * 5,
      );
    });
  });
}

bench("direct factory baseline for text child", (b) => {
  measure(
    b,
    operations,
    (i) => h("p", null, "Hello ", i),
    (node) => node.children[0].length + node.children[1],
    operations * 6 + indexTotal,
  );
});
