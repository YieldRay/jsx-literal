import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import createJsxLiteral from "./index.ts";
import type {
  JsxLiteralOptions,
  Props,
  TemplateResult,
  TemplateTag,
} from "./index.ts";

const h = (tag: unknown, props: Props | null, ...children: unknown[]) => ({
  tag,
  props,
  children,
});
type Node = ReturnType<typeof h>;
const Fragment = Symbol("Fragment");
const html = createJsxLiteral(h, { components: { "": Fragment } });
const Component = () => null;
const jsx = h;

function node(value: unknown): Node {
  assert.ok(
    value &&
      typeof value === "object" &&
      "tag" in value &&
      "props" in value &&
      "children" in value,
  );
  return value as Node;
}

function syntaxError(run: () => unknown, message?: RegExp): void {
  assert.throws(
    run,
    (error) =>
      error instanceof SyntaxError &&
      /^jsx-literal: /.test(error.message) &&
      /template part \d+, offset \d+/.test(error.message) &&
      (!message || message.test(error.message)),
  );
}

function expectType<T>(_value: T): void {}

function withEnvironment(environment: string, run: () => void): void {
  const original = process.env.NODE_ENV;
  try {
    process.env.NODE_ENV = environment;
    run();
  } finally {
    if (original === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = original;
  }
}

// Expected trees are the calls a classic JSX transform makes to its factory.
// Library extensions are isolated below rather than mistaken for JSX syntax.
describe("JSX contract: element names and nesting", () => {
  for (const name of [
    "div",
    "disabled",
    "my-widget",
    "CustomRendererTag",
    "svg:path",
    "UI.Button",
  ]) {
    test(`static tag ${name} reaches the factory without a whitelist`, () => {
      assert.deepEqual(html([`<${name} />`]), jsx(name, null));
      assert.deepEqual(html([`<${name}></${name}>`]), jsx(name, null));
    });
  }

  for (const space of [" ", "\t", "\n  ", "\r\n"]) {
    test(`leading tag whitespace ${JSON.stringify(space)} is ignored`, () => {
      assert.deepEqual(
        html([`<${space}disabled></${space}disabled>`]),
        jsx("disabled", null),
      );
      assert.deepEqual(
        html([`<${space}`, `></${space}`, ">"], Component, Component),
        jsx(Component, null),
      );
    });
  }

  test("nested and sibling elements retain their order", () => {
    assert.deepEqual(
      html`<main>
        <a /><b><c /></b>tail
      </main>`,
      jsx("main", null, jsx("a", null), jsx("b", null, jsx("c", null)), "tail"),
    );
  });

  test("function and class components preserve their identities", () => {
    class ClassComponent {}
    assert.deepEqual(
      html`<${Component}><${ClassComponent} /></${Component}>`,
      jsx(Component, null, jsx(ClassComponent, null)),
    );
  });

  test("dynamic tags update when a cached template is reused", () => {
    const Other = () => null;
    const render = (type: unknown) => html`<${type}><span /></${type}>`;
    assert.equal(node(render(Component)).tag, Component);
    assert.equal(node(render(Other)).tag, Other);
  });

  test("multiline component paths do not interpret interpolated markup", () => {
    const render = (id: unknown) => html`<${Component}
      href="/path/${id}"
    ></${Component}>`;
    for (const id of [
      0,
      42,
      "",
      false,
      null,
      undefined,
      "a/b?x=y",
      '"/><injected>',
    ]) {
      assert.deepEqual(render(id), jsx(Component, { href: `/path/${id}` }));
    }
  });
});

describe("JSX contract: registered components and empty tags", () => {
  test("registered names take precedence over string tags", () => {
    const App = () => null;
    const components = { App, div: Component, "UI.Button": Fragment };
    const tag = createJsxLiteral(h, { components });
    assert.deepEqual(
      tag`<App><div /><UI.Button /><my-widget /></App>`,
      jsx(
        App,
        null,
        jsx(Component, null),
        jsx(Fragment, null),
        jsx("my-widget", null),
      ),
    );
    assert.deepEqual(tag`<App />`, jsx(App, null));
  });

  test("component lookup only uses own properties, including non-enumerable names", () => {
    const components = Object.create({ App: Component }) as Record<
      string,
      unknown
    >;
    Object.defineProperty(components, "Hidden", { value: Fragment });
    const tag = createJsxLiteral(h, { components });
    assert.deepEqual(
      tag`<App /><constructor /><toString /><__proto__ /><Hidden />`,
      [
        jsx("App", null),
        jsx("constructor", null),
        jsx("toString", null),
        jsx("__proto__", null),
        jsx(Fragment, null),
      ],
    );
    Object.defineProperty(components, "__proto__", { value: Component });
    assert.deepEqual(tag(["<__proto__ />"]), jsx(Component, null));
  });

  test("registered falsy values are not mistaken for missing entries", () => {
    for (const value of [undefined, null, false, 0, ""]) {
      const tag = createJsxLiteral(h, {
        components: { App: value, "": value },
      });
      assert.deepEqual(tag`<App></App>`, jsx(value, null));
      assert.deepEqual(tag`<></>`, jsx(value, null));
    }
  });

  test("interpolated tags bypass registration; mixed closing names resolve registered tags", () => {
    withEnvironment("development", () => {
      const tag = createJsxLiteral(h, {
        components: { App: Component, "": Fragment },
      });
      assert.deepEqual(tag`<${"App"}></${"App"}>`, jsx("App", null));
      assert.deepEqual(tag`<App></${Component}>`, jsx(Component, null));
      assert.deepEqual(tag`<${Component}></App>`, jsx(Component, null));
      assert.deepEqual(tag`<></${Fragment}>`, jsx(Fragment, null));
      assert.deepEqual(tag`<${Fragment}></>`, jsx(Fragment, null));
      syntaxError(() => tag`<App></${"App"}>`, /Mismatched closing tag/);
      syntaxError(() => tag`<${"App"}></App>`, /Mismatched closing tag/);
    });
  });

  test("static closing names match syntax even if names map to the same component", () => {
    withEnvironment("development", () => {
      const tag = createJsxLiteral(h, {
        components: { A: Component, B: Component },
      });
      syntaxError(() => tag`<A></B>`, /Mismatched closing tag.*expected <\/A>/);
      syntaxError(() => tag`<a></>`, /Mismatched closing tag/);
      syntaxError(() => tag`<></a>`, /Mismatched closing tag/);
      syntaxError(() => tag`<><a></></>`, /Mismatched closing tag/);
      syntaxError(() => tag`<App>`, /Missing closing tag for <App>/);
      syntaxError(() => tag`<>`, /Missing closing tag for <>/);
    });
  });

  test("production has no special empty-name closing rules", () => {
    withEnvironment("production", () => {
      const tag = createJsxLiteral(h);
      assert.deepEqual(tag`<a></>`, jsx("a", null));
      assert.deepEqual(tag`<></a>`, jsx("", null));
    });
  });

  test("empty shorthand fragment invokes the configured factory type", () => {
    assert.deepEqual(html`<></>`, jsx(Fragment, null));
  });

  test("nested fragments retain their boundaries, children and ordering", () => {
    assert.deepEqual(
      html`<><a /><>text${42}</></>`,
      jsx(Fragment, null, jsx("a", null), jsx(Fragment, null, "text", 42)),
    );
  });

  test("fragment children may be arrays, falsy values or arbitrary objects", () => {
    const array = [jsx("a", null)];
    const value = { opaque: true };
    assert.deepEqual(
      html`<>${array}${null}${false}${0}${value}</>`,
      jsx(Fragment, null, array, null, false, 0, value),
    );
  });

  test("explicit interpolated Fragment works without configuration", () => {
    assert.deepEqual(
      createJsxLiteral(h)`<${Fragment}>text</${Fragment}>`,
      jsx(Fragment, null, "text"),
    );
  });

  test("an explicit Fragment can carry key props like JSX", () => {
    assert.deepEqual(
      html`<${Fragment} key=${42}><a /></${Fragment}>`,
      jsx(Fragment, { key: 42 }, jsx("a", null)),
    );
  });

  test("whitespace around fragment delimiters does not create an empty tag", () => {
    assert.deepEqual(html`< ><a /></ >`, jsx(Fragment, null, jsx("a", null)));
  });

  test("unregistered empty tags reach the factory as empty strings", () => {
    for (const environment of ["development", "production"]) {
      withEnvironment(environment, () => {
        const tag = createJsxLiteral(h);
        assert.deepEqual(tag`<></>`, jsx("", null));
        assert.deepEqual(tag`< ><a /></ >`, jsx("", null, jsx("a", null)));
        assert.deepEqual(
          tag`<${""} key=${42}>text</${""}>`,
          jsx("", { key: 42 }, "text"),
        );
      });
    }
  });

  test("components are retained by reference and resolved when templates compile", () => {
    const OtherFragment = Symbol("OtherFragment");
    const components: Record<string, unknown> = { "": Fragment, App: Component };
    const tag = createJsxLiteral(h, { components });
    const cached = ["<><App /></>"];
    const first = node(tag(cached));
    components[""] = OtherFragment;
    components.App = OtherFragment;
    assert.equal(tag(cached), first);
    assert.equal(first.tag, Fragment);
    assert.equal(node(first.children[0]).tag, Component);
    assert.deepEqual(
      tag([...cached]),
      jsx(OtherFragment, null, jsx(OtherFragment, null)),
    );
    delete components.App;
    assert.deepEqual(tag(["<App />"]), jsx("App", null));
    assert.equal(Object.isFrozen(components), false);
  });

  test("different tags keep static caches separate when sharing a components map", () => {
    const components = { "": Fragment };
    const first = createJsxLiteral(h, { components });
    const other = createJsxLiteral(h, { components });
    const render = (tag: TemplateTag<Node>, value: number) =>
      node(tag`<><span />${value}</>`);
    const a = render(first, 1);
    const b = render(first, 2);
    const c = render(other, 3);
    assert.equal(a.tag, Fragment);
    assert.equal(c.tag, Fragment);
    assert.equal(a.children[0], b.children[0]);
    assert.notEqual(a.children[0], c.children[0]);
    assert.deepEqual(b.children.slice(1), [2]);
  });

  for (const [name, strings, values] of [
    ["legacy anonymous close", ["<a><//>"], []],
    ["legacy standalone close", ["<//>"], []],
    ["legacy fragment close", ["<><//>"], []],
    ["slash after closing-name whitespace", ["<a></a />"], []],
  ] as const) {
    test(`${name} is rejected in either environment`, () => {
      syntaxError(() => html(strings, ...values));
    });
  }
});

describe("JSX contract: attributes and expressions", () => {
  test("boolean and quoted attributes have JSX factory values", () => {
    assert.deepEqual(
      html`<input disabled checked empty="" title="text" className="box" />`,
      jsx("input", {
        disabled: true,
        checked: true,
        empty: "",
        title: "text",
        className: "box",
      }),
    );
  });

  test("adjacent quoted attributes remain separate, even without whitespace", () => {
    assert.deepEqual(
      html`<a x="1"y='2'suffix/>`,
      jsx("a", { x: "1", y: "2", suffix: true }),
    );
    assert.deepEqual(
      html`<a x="${42}"y="${false}"/>`,
      jsx("a", { x: "42", y: "false" }),
    );
  });

  test("duplicate attributes and spreads follow source-order overrides", () => {
    assert.deepEqual(
      html`<a x="first" ...${{ x: "spread", y: 1 }} x="last" y=${2} />`,
      jsx("a", { x: "last", y: 2 }),
    );
  });

  test("expression values retain identity rather than being serialized", () => {
    const object = { a: 1 };
    const array = [1, 2];
    const symbol = Symbol("value");
    const handler = () => null;
    assert.deepEqual(
      html`<a
        object=${object}
        array=${array}
        symbol=${symbol}
        onClick=${handler}
      />`,
      jsx("a", { object, array, symbol, onClick: handler }),
    );
  });

  test("quoted objects use string coercion and do not become expression props", () => {
    const value = { toString: () => "object-value" };
    assert.deepEqual(
      html`<a quoted="${value}" direct=${value} />`,
      jsx("a", { quoted: "object-value", direct: value }),
    );
  });

  test("string coercion errors propagate without replacing the error", () => {
    const error = new Error("coercion failed");
    const value = {
      toString(): never {
        throw error;
      },
    };
    assert.throws(
      () => html`<a quoted="${value}" />`,
      (caught) => caught === error,
    );
  });

  test("attribute concatenation converts buffered text before the next expression", () => {
    for (const quoted of [false, true]) {
      let version = 0;
      const conversions: string[] = [];
      const first = {
        [Symbol.toPrimitive](hint: string) {
          conversions.push(`first:${hint}`);
          return `v${version}`;
        },
      };
      const second = {
        [Symbol.toPrimitive](hint: string) {
          conversions.push(`second:${hint}`);
          version++;
          return "tail";
        },
      };
      const strings = quoted
        ? ['<a value="', "s", '" />']
        : ["<a value=", "s", " />"];
      for (let i = 0; i < 2; i++) {
        version = 0;
        conversions.length = 0;
        assert.deepEqual(
          html(strings, first, second),
          jsx("a", { value: "v0stail" }),
        );
        assert.deepEqual(conversions, ["first:default", "second:default"]);
      }
    }
  });

  test("buffered concatenation propagates the first coercion error before later expressions", () => {
    const error = new Error("first coercion failed");
    let laterCalls = 0;
    const first = {
      [Symbol.toPrimitive](): never {
        throw error;
      },
    };
    const second = {
      [Symbol.toPrimitive]() {
        laterCalls++;
        return "later";
      },
    };
    assert.throws(
      () => html`<a value=${first}s${second} />`,
      (caught) => caught === error,
    );
    assert.equal(laterCalls, 0);
  });

  test("adjacent expressions preserve concatenation coercion order", () => {
    const conversions: string[] = [];
    const value = (name: string) => ({
      [Symbol.toPrimitive](hint: string) {
        conversions.push(`${name}:${hint}`);
        return name;
      },
    });
    assert.deepEqual(
      html`<a value=${value("first")}${value("second")} />`,
      jsx("a", { value: "firstsecond" }),
    );
    assert.deepEqual(conversions, ["second:default", "first:default"]);
  });

  for (const value of [undefined, null, false, true, 0, 42, "", "text"]) {
    test(`expression prop preserves ${String(value)} while quoted interpolation is a string`, () => {
      assert.deepEqual(
        html`<a direct=${value} quoted="${value}" />`,
        jsx("a", { direct: value, quoted: `${value}` }),
      );
    });
  }

  test("quoted concatenation includes all static and dynamic segments", () => {
    assert.deepEqual(
      html`<a href="/path/${42}?x=${0}" data="${1}${2}" />`,
      jsx("a", { href: "/path/42?x=0", data: "12" }),
    );
  });

  test("quoted delimiters and multiline values are literal data", () => {
    assert.deepEqual(
      html`<a title="<//> = / {literal} 'single'" data='"double"' />`,
      jsx("a", { title: "<//> = / {literal} 'single'", data: '"double"' }),
    );
    assert.deepEqual(
      html`<a
        title="first
second"
      />`,
      jsx("a", { title: "first\nsecond" }),
    );
  });

  test("reserved-looking props are passed unchanged to the factory", () => {
    const ref = { current: null };
    assert.deepEqual(
      html`<a key=${1} ref=${ref} children=${"prop"}>${"child"}</a>`,
      jsx("a", { key: 1, ref, children: "prop" }, "child"),
    );
  });

  test("every combination of assignment whitespace retains the same props", () => {
    const whitespace = ["", " ", "\t", "\n  ", "\r\n"];
    for (const before of whitespace)
      for (const after of whitespace) {
        for (const value of [
          "",
          0,
          false,
          null,
          undefined,
          "a/b?x=y",
          '"/><injected>',
        ]) {
          const strings = [
            "<",
            "\n disabled href" + before + "=" + after + '"/path/',
            '" value' + before + "=" + after,
            "\n></",
            ">",
          ];
          assert.deepEqual(
            html(strings, Component, value, value, Component),
            jsx(Component, {
              disabled: true,
              href: "/path/" + value,
              value,
            }),
            JSON.stringify({ before, after, value }),
          );
        }
      }
  });
});

describe("JSX contract: spread props and prototype safety", () => {
  test("multiple spreads copy own enumerable string and symbol keys only", () => {
    const symbol = Symbol("prop");
    const source = Object.create(
      { inherited: true },
      {
        hidden: { value: "hidden", enumerable: false },
        own: { value: "own", enumerable: true },
        [symbol]: { value: 42, enumerable: true },
      },
    );
    assert.deepEqual(
      html`<a before ...${source} ...${{ own: "last" }} after />`,
      jsx("a", { before: true, own: "last", [symbol]: 42, after: true }),
    );
  });

  test("getters are read in source order on each dynamic render", () => {
    const reads: string[] = [];
    const source = {
      get first() {
        reads.push("first");
        return 1;
      },
      get second() {
        reads.push("second");
        return 2;
      },
    };
    const render = () => html`<a ...${source} />`;
    assert.deepEqual(render(), jsx("a", { first: 1, second: 2 }));
    render();
    assert.deepEqual(reads, ["first", "second", "first", "second"]);
  });

  test("nullish, string and primitive spreads match object spread semantics", () => {
    assert.deepEqual(
      html`<a ...${null} ...${undefined} ...${false} ...${42} ...${"ab"} />`,
      jsx("a", { 0: "a", 1: "b" }),
    );
  });

  test("spread enumerability is checked before each property read", () => {
    const source = {
      get first() {
        Object.defineProperty(source, "later", { enumerable: false });
        return 1;
      },
      later: 2,
    };
    assert.deepEqual(html`<a ...${source} />`, jsx("a", { first: 1 }));
  });

  test("spreading does not mutate even frozen source objects", () => {
    const source = Object.freeze({ first: 1 });
    assert.deepEqual(
      html`<a ...${source} first=${2} last />`,
      jsx("a", { first: 2, last: true }),
    );
    assert.deepEqual(source, { first: 1 });
  });

  test("props create own data properties without invoking inherited setters", () => {
    const symbol = Symbol("inherited setter");
    let calls = 0;
    for (const key of ["jsxLiteralSetter", symbol]) {
      Object.defineProperty(Object.prototype, key, {
        configurable: true,
        set() {
          calls++;
        },
      });
    }
    try {
      for (const environment of ["development", "production"]) {
        withEnvironment(environment, () => {
          const tag = createJsxLiteral(h);
          const source = { jsxLiteralSetter: "spread", [symbol]: 42 };
          const render = (value: number) =>
            tag`<a ...${source} jsxLiteralSetter="${value}tail" />`;
          for (const value of [1, 2]) {
            const props = node(render(value)).props;
            assert.ok(props);
            assert.equal(Object.getPrototypeOf(props), Object.prototype);
            for (const [key, expected] of [
              ["jsxLiteralSetter", `${value}tail`],
              [symbol, 42],
            ] as const) {
              assert.deepEqual(Object.getOwnPropertyDescriptor(props, key), {
                value: expected,
                writable: true,
                enumerable: true,
                configurable: true,
              });
            }
          }
          assert.deepEqual(
            tag`<a jsxLiteralSetter=${42} />`,
            jsx("a", { jsxLiteralSetter: 42 }),
          );
          assert.deepEqual(
            tag`<a jsxLiteralSetter />`,
            jsx("a", { jsxLiteralSetter: true }),
          );
        });
      }
      assert.equal(calls, 0);
    } finally {
      delete (Object.prototype as Props).jsxLiteralSetter;
      Reflect.deleteProperty(Object.prototype, symbol);
    }
  });

  test("props can shadow built-ins when Object.prototype is frozen", () => {
    const result = spawnSync(process.execPath, ["--input-type=module"], {
      input: `
        import assert from "node:assert/strict";
        import createJsxLiteral from ${JSON.stringify(new URL("./index.ts", import.meta.url).href)};
        Object.freeze(Object.prototype);
        for (const environment of ["development", "production"]) {
          process.env.NODE_ENV = environment;
          const tag = createJsxLiteral((tag, props) => props);
          const source = { toString: "spread", constructor: "own" };
          assert.deepEqual(tag(["<a ...", " />"], source), { ...source });
          assert.deepEqual(tag(['<a toString="literal" constructor=', ' />'], 42), {
            toString: "literal", constructor: 42,
          });
        }
      `,
      encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr);
  });

  test("__proto__ from a spread remains an own data property", () => {
    const source = JSON.parse('{"__proto__":{"injected":true},"safe":1}');
    const props = node(html`<a ...${source} />`).props;
    assert.ok(props);
    assert.equal(Object.getPrototypeOf(props), Object.prototype);
    assert.equal(props.injected, undefined);
    assert.equal(Object.hasOwn(Object.prototype, "injected"), false);
    assert.deepEqual(Object.getOwnPropertyDescriptor(props, "__proto__"), {
      value: source.__proto__,
      enumerable: true,
      configurable: true,
      writable: true,
    });
    assert.equal(Object.getPrototypeOf(source), Object.prototype);
  });

  for (const [name, render, expected] of [
    ["boolean", () => html`<a __proto__ />`, true],
    ["literal", () => html`<a __proto__="literal" />`, "literal"],
    ["expression", () => html`<a __proto__=${42} />`, 42],
    ["concatenation", () => html`<a __proto__="${1}after" />`, "1after"],
    [
      "override",
      () => html`<a ...${JSON.parse('{"__proto__":1}')} __proto__="last" />`,
      "last",
    ],
  ] as const) {
    test(`__proto__ ${name} does not change the target prototype`, () => {
      const props = node(render()).props;
      assert.ok(props);
      assert.equal(Object.getPrototypeOf(props), Object.prototype);
      assert.equal(Object.hasOwn(props, "__proto__"), true);
      assert.equal(props.__proto__, expected);
    });
  }

  test("getter errors propagate unchanged", () => {
    const error = new Error("getter failed");
    const source = {
      get value(): never {
        throw error;
      },
    };
    assert.throws(
      () => html`<a ...${source} />`,
      (caught) => caught === error,
    );
  });
});

describe("JSX contract: children and whitespace", () => {
  test("single-line text preserves significant spaces", () => {
    assert.deepEqual(
      html`<a>  hello  world  </a>`,
      jsx("a", null, "  hello  world  "),
    );
  });

  for (const [source, expected] of [
    ["<a>\n  hello\n    world\n</a>", "hello world"],
    ["<a>hello\n  world</a>", "hello world"],
    ["<a>hello\n\n  world</a>", "hello world"],
    ["<a>\r\n\thello\r\n\tworld\r\n</a>", "hello world"],
    ["<a>\thello\tworld</a>", " hello world"],
    ["<a>\n  hello\nworld  </a>", "hello world  "],
    ["<a>one\n\u00a0</a>", "one \u00a0"],
  ] as const) {
    test(`JSX text folding: ${JSON.stringify(source)}`, () => {
      assert.deepEqual(html([source]), jsx("a", null, expected));
    });
  }

  test("indentation-only lines do not become child nodes", () => {
    assert.deepEqual(
      html`<a>
        <b />
        <c />
      </a>`,
      jsx("a", null, jsx("b", null), jsx("c", null)),
    );
  });

  test("explicit spaces survive between expression and element children", () => {
    assert.deepEqual(
      html`<a>${"hello"} ${"world"}<b /> tail</a>`,
      jsx("a", null, "hello", " ", "world", jsx("b", null), " tail"),
    );
  });

  test("interpolation values are opaque and arrays are not flattened", () => {
    const array = [1, 2];
    const object = { raw: true };
    assert.deepEqual(
      html`<a>${array}${object}${null}${undefined}${false}${0}</a>`,
      jsx("a", null, array, object, null, undefined, false, 0),
    );
  });

  test("interpolated markup remains a child, never template source", () => {
    assert.deepEqual(
      html`<a>${"<b /> &amp;"}${"</a><injected />"}</a>`,
      jsx("a", null, "<b /> &amp;", "</a><injected />"),
    );
  });

  test("literal braces and NUL characters do not represent expressions", () => {
    assert.deepEqual(
      html`<a>{literal}\0${"text"}</a>`,
      jsx("a", null, "{literal}\0", "text"),
    );
  });
});

describe("Template extensions: roots, unquoted values and comments", () => {
  test("empty, text-only and multiple-root templates retain their API shape", () => {
    assert.equal(html``, undefined);
    assert.equal(html`hello`, "hello");
    assert.equal(html`${42}`, 42);
    assert.deepEqual(html`before${42}after`, ["before", 42, "after"]);
    assert.deepEqual(html`<a /><b />`, [jsx("a", null), jsx("b", null)]);
  });

  test("adjacent expression values concatenate only within an attribute", () => {
    assert.deepEqual(html`<a value=${1}${2} />`, jsx("a", { value: "12" }));
    assert.deepEqual(html`${1}${2}`, [1, 2]);
  });

  test("unquoted values preserve equals and non-terminal slashes", () => {
    assert.deepEqual(
      html`<a href=/path/${42}?q=a=b&empty= other=value/>`,
      jsx("a", {
        href: "/path/42?q=a=b&empty=",
        other: "value",
      }),
    );
    assert.deepEqual(
      html`<a value=/some/path/ ></a>`,
      jsx("a", { value: "/some/path/" }),
    );
  });

  test("quoted attribute names retain the documented generic factory extension", () => {
    assert.deepEqual(
      html`<a "foo bar"='value' 'foo/bar'="other" "" = "empty" "x=y" />`,
      jsx("a", {
        "foo bar": "value",
        "foo/bar": "other",
        "": "empty",
        "x=y": true,
      }),
    );
  });

  test("explicit empty attribute names remain valid with literals and expressions", () => {
    for (const name of ['""', "''"])
      for (const space of ["", " ", "\n\t"]) {
        assert.deepEqual(
          html([`<a ${name}${space}=${space}"value" />`]),
          jsx("a", { "": "value" }),
        );
        const value = { opaque: true };
        assert.deepEqual(
          html([`<a ${name}${space}=${space}`, " />"], value),
          jsx("a", { "": value }),
        );
      }
  });

  test("HTML comments ignore interpolation content without coercing it", () => {
    const value = {
      toString(): never {
        throw new Error("must not coerce comment");
      },
    };
    assert.deepEqual(
      html`<a><!-- ${value} --><b /></a>`,
      jsx("a", null, jsx("b", null)),
    );
  });

  test("comment terminators may span an interpolation boundary", () => {
    assert.deepEqual(html`<!-- -${"ignored"}->${"visible"}<b />`, [
      "visible",
      jsx("b", null),
    ]);
    assert.deepEqual(
      html`<a><!-- -${"-->"}-><b /></a>`,
      jsx("a", null, jsx("b", null)),
    );
    assert.deepEqual(html`<!-- --${null}><a />`, jsx("a", null));
    assert.deepEqual(html`<!-- ${"-->"} still ignored -->${1}`, 1);
  });

  test("template escapes are cooked by JavaScript, not the parser", () => {
    assert.equal(html`\\unicode`, "\\unicode");
    assert.equal(html`\u{1F600}`, "\u{1F600}");
    assert.deepEqual(html`<a value="\0" />`, jsx("a", { value: "\0" }));
  });

  test("entities stay literal; use JavaScript characters instead of JSX entities", () => {
    assert.deepEqual(
      html`<a title="&amp;">&lt;&#65;</a>`,
      jsx("a", { title: "&amp;" }, "&lt;&#65;"),
    );
    assert.deepEqual(
      html`<a title=${"&"}>${"<A"}</a>`,
      jsx("a", { title: "&" }, "<A"),
    );
  });
});

describe("Development diagnostics: malformed syntax", () => {
  const invalid: [string, () => unknown, RegExp][] = [
    ["missing close", () => html`<a>unfinished`, /Missing closing tag/],
    ["extra close", () => html`<a /></a>`, /Unexpected closing tag/],
    ["mismatched close", () => html`<a><b /></b>`, /Mismatched closing tag/],
    ["nested mismatch", () => html`<a><b></a>`, /Mismatched closing tag/],
    ["unterminated opening tag", () => html`<a`, /Unterminated opening tag/],
    [
      "unterminated dynamic element",
      () => html`<${Component}>`,
      /Missing closing tag for <\$\{\.\.\.\}>/,
    ],
    [
      "unterminated closing tag",
      () => html`<a></a`,
      /Expected > after closing tag/,
    ],
    ["unterminated self close", () => html`<a /`, /Expected \/>/],
    [
      "unterminated self close after whitespace",
      () => html`<a / `,
      /Expected \/>/,
    ],
    [
      "content after self close slash",
      () => html`<a / invalid>`,
      /Expected \/>/,
    ],
    ["interpolation in self close", () => html`<a /${1}>`, /Expected \/>/],
    ["tag with equals", () => html`<a=b />`, /Invalid tag name/],
    ["tag with quotes", () => html`<"a" />`, /Invalid tag name/],
    ["tag with less than", () => html`<a<b />`, /Invalid tag name/],
    ["slash in tag", () => html`<a/b />`, /Expected \/>/],
    ["opening tag in attrs", () => html`<a <b />`, /Unexpected </],
    [
      "dynamic name",
      () => html`<a ${"name"}=value />`,
      /Dynamic attribute names/,
    ],
    [
      "dynamic name after boolean prop",
      () => html`<a disabled ${"name"}=value />`,
      /Dynamic attribute names/,
    ],
    [
      "dynamic quoted name",
      () => html`<a "prefix${"name"}" />`,
      /Dynamic attribute names/,
    ],
    [
      "dynamic tag prefix",
      () => html`<prefix${Component} />`,
      /single \$\{\.\.\.\} expression/,
    ],
    [
      "dynamic tag suffix",
      () => html`<${Component}suffix />`,
      /single \$\{\.\.\.\} expression/,
    ],
    [
      "consecutive tag fields",
      () => html`<${Component}${Component} />`,
      /single \$\{\.\.\.\} expression/,
    ],
    [
      "spread suffix",
      () => html`<a ...${{}}suffix />`,
      /Expected whitespace after/,
    ],
    [
      "consecutive spread fields",
      () => html`<a ...${{}}${{}} />`,
      /Expected whitespace after/,
    ],
    [
      "closing props",
      () => html`<a></a disabled>`,
      /Expected > after closing tag/,
    ],
    [
      "quoted closing name",
      () => html`<a></"a">`,
      /Expected > after closing tag/,
    ],
    [
      "slash after closing name",
      () => html`<a></a/>`,
      /<\/\/> is not supported/,
    ],
    [
      "closing dynamic prefix",
      () => html`<a></prefix${"a"}>`,
      /Expected > after closing tag/,
    ],
    [
      "closing dynamic suffix",
      () => html`<a></${"a"}suffix>`,
      /Expected > after closing tag/,
    ],
    [
      "consecutive closing fields",
      () => html`<a></${"a"}${"a"}>`,
      /Expected > after closing tag/,
    ],
    ["line comment", () => html`<a // comment\n />`, /JS-style comments/],
    ["block comment", () => html`<a /* comment */ />`, /JS-style comments/],
    [
      "JSX expression syntax",
      () => html`<a value={expression} />`,
      /use \$\{\.\.\.\} instead/,
    ],
    ["missing value", () => html`<a value= />`, /Expected an attribute value/],
    [
      "missing attribute name",
      () => html`<a ="value" />`,
      /Expected an attribute name/,
    ],
    [
      "missing name after quoted prop",
      () => html`<a x="1"="2" />`,
      /Expected an attribute name/,
    ],
    [
      "missing name after prop whitespace",
      () => html`<a x="1" \n ="2" />`,
      /Expected an attribute name/,
    ],
    [
      "missing name with expression",
      () => html`<a =${42} />`,
      /Expected an attribute name/,
    ],
    [
      "missing name after spread",
      () => html`<a ...${{ id: 1 }} ="value" />`,
      /Expected an attribute name/,
    ],
    [
      "missing multiline value",
      () => html`<a value = \n >`,
      /Expected an attribute value/,
    ],
    ["unquoted nested tag", () => html`<a value=<b />`, /Unexpected </],
    [
      "unterminated value quote",
      () => html`<a value = \n "unfinished`,
      /Unterminated quoted attribute value/,
    ],
    [
      "unterminated name quote",
      () => html`<a "unfinished />`,
      /Unterminated quoted attribute name/,
    ],
    [
      "unterminated single name quote",
      () => html`<a 'unfinished />`,
      /Unterminated quoted attribute name/,
    ],
    ["empty boolean name", () => html`<a "" />`, /Expected an attribute name/],
    [
      "unterminated comment",
      () => html`<a><!-- unfinished`,
      /Unterminated HTML comment/,
    ],
    ["declaration", () => html`<!DOCTYPE html>`, /Only <!--/],
    ["incomplete comment prefix", () => html`<!->`, /Only <!--/],
    ["empty static array", () => html([]), /at least one static part/],
    [
      "non-string static",
      () => Reflect.apply(html, null, [[42]]),
      /static parts must be strings/,
    ],
    [
      "holey static array",
      () => html(new Array<string>(1)),
      /static parts must be strings/,
    ],
    ["invalid numeric escape", () => html`\8`, /invalid escape sequences/],
    [
      "invalid unicode escape",
      () => html`\unicode`,
      /invalid escape sequences/,
    ],
    [
      "empty unicode escape",
      () => html`<a />${1}\u{}`,
      /template part 2, offset 1/,
    ],
    [
      "out of range unicode",
      () => html`\u{110000}`,
      /invalid escape sequences/,
    ],
  ];
  for (const [name, render, message] of invalid) {
    test(name, () => {
      withEnvironment("development", () => {
        syntaxError(render, message);
        syntaxError(render, message);
      });
    });
  }

  test("failure happens before factory calls and does not poison a reused template array", () => {
    withEnvironment("development", () => {
      let calls = 0;
      const tag = createJsxLiteral(
        (...args: Parameters<typeof h>) => {
          calls++;
          return h(...args);
        },
        { components: { "": Fragment } },
      );
      const strings = ["<a /><b>unfinished"];
      syntaxError(() => tag(strings));
      syntaxError(() => tag(strings));
      assert.equal(calls, 0);
      strings[0] = "<a /><b />";
      assert.deepEqual(tag(strings), [jsx("a", null), jsx("b", null)]);
      assert.equal(calls, 2);
    });
  });

  test("invalid cooked strings fail before any partially built node renders", () => {
    withEnvironment("development", () => {
      let calls = 0;
      const tag = createJsxLiteral((...args: Parameters<typeof h>) => {
        calls++;
        return h(...args);
      });
      syntaxError(() => tag`<a />${1}\xZZ`, /template part 2, offset 1/);
      assert.equal(calls, 0);
    });
  });
});

describe("Environment and cache contract", () => {
  test("dynamic closing names are validated on every development render before factory calls", () => {
    withEnvironment("development", () => {
      let calls = 0;
      const tag = createJsxLiteral((...args: Parameters<typeof h>) => {
        calls++;
        return h(...args);
      });
      const Other = () => null;
      const render = (opening: unknown, closing: unknown) =>
        tag`<static /><${opening}><child /></${closing}>`;
      syntaxError(
        () => render(Component, Other),
        /Mismatched closing tag.*template part 3, offset 1/,
      );
      assert.equal(calls, 0);
      assert.deepEqual(render(Component, Component), [
        jsx("static", null),
        jsx(Component, null, jsx("child", null)),
      ]);
      const previousCalls = calls;
      syntaxError(() => render(Component, Other), /Mismatched closing tag/);
      assert.equal(calls, previousCalls);
      assert.deepEqual(render(Other, Other), [
        jsx("static", null),
        jsx(Other, null, jsx("child", null)),
      ]);
    });
  });

  test("mixed static and dynamic closing names preserve static caches and do not coerce tags", () => {
    withEnvironment("development", () => {
      const tag = createJsxLiteral(h);
      const staticOpening = (closing: unknown) => tag`<a></${closing}>`;
      const dynamicOpening = (opening: unknown) => tag`<${opening}></a>`;
      syntaxError(() => staticOpening("b"), /Mismatched closing tag/);
      const first = staticOpening("a");
      assert.equal(staticOpening("a"), first);
      syntaxError(() => staticOpening("b"), /Mismatched closing tag/);
      assert.equal(staticOpening("a"), first);
      assert.deepEqual(dynamicOpening("a"), jsx("a", null));
      syntaxError(() => dynamicOpening("b"), /Mismatched closing tag/);
      const opaque = {
        [Symbol.toPrimitive](): never {
          throw new Error("must not coerce a tag");
        },
      };
      const paired = (opening: unknown, closing: unknown) =>
        tag`<${opening}></${closing}>`;
      for (const value of [opaque, Fragment, Component, null, undefined, 42]) {
        assert.deepEqual(paired(value, value), jsx(value, null));
      }
      syntaxError(() => paired(opaque, {}), /Mismatched closing tag/);
    });
  });

  test("nested dynamic closing names match their own opening tags", () => {
    withEnvironment("development", () => {
      const render = (outer: unknown, inner: unknown) =>
        html`<${outer}><${inner}></${outer}></${inner}>`;
      syntaxError(() => render("a", "b"), /Mismatched closing tag/);
      assert.deepEqual(render("a", "a"), jsx("a", null, jsx("a", null)));
    });
  });

  test("production rendering ignores dynamic closing-name mismatches", () => {
    withEnvironment("production", () => {
      const tag = createJsxLiteral(h);
      assert.deepEqual(tag`<a></${"b"}>`, jsx("a", null));
      assert.deepEqual(tag`<${"a"}></b>`, jsx("a", null));
      assert.deepEqual(tag`<${"a"}></${"b"}>`, jsx("a", null));
    });
  });

  test("NODE_ENV controls syntax diagnostics without changing rendering", () => {
    for (const environment of ["development", "production"]) {
      withEnvironment(environment, () => {
        const tag = createJsxLiteral(h, { components: { "": Fragment } });
        assert.deepEqual(
          tag`<><a value=${42} /></>`,
          jsx(Fragment, null, jsx("a", { value: 42 })),
        );
        if (environment === "development")
          syntaxError(() => tag`<a></b>`, /Mismatched closing tag/);
        else assert.deepEqual(tag`<a></b>`, jsx("a", null));
      });
    }
  });

  test("static nodes are reused across calls", () => {
    const render = () => html`<a><b /></a>`;
    assert.equal(render(), render());
  });

  test("dynamic parents update while static descendants retain identity", () => {
    const render = (value: number) =>
      node(html`<a value=${value}><b />${value}</a>`);
    const first = render(1);
    const second = render(2);
    assert.notEqual(first, second);
    assert.equal(first.children[0], second.children[0]);
    assert.deepEqual(second.props, { value: 2 });
    assert.deepEqual(second.children.slice(1), [2]);
  });

  test("ordinary and frozen arrays are accepted and keyed by identity", () => {
    for (const strings of [["<a><b /></a>"], Object.freeze(["<a><b /></a>"])]) {
      const a = node(html(strings));
      const b = node(html(strings));
      const c = node(html([...strings]));
      assert.equal(a, b);
      assert.notEqual(a.children[0], c.children[0]);
    }
  });

  test("cache keys include the factory identity", () => {
    const first = createJsxLiteral(() => 1);
    const second = createJsxLiteral(() => 2);
    const render = (tag: typeof first) => tag`<a />`;
    assert.equal(render(first), 1);
    assert.equal(render(second), 2);
  });

  test("tags own independent caches even when using the same factory", () => {
    const strings = Object.freeze(["<a><b /></a>"]);
    const first = createJsxLiteral(h);
    const second = createJsxLiteral(h);
    const a = node(first(strings));
    const b = node(second(strings));
    assert.notEqual(a, b);
    assert.notEqual(a.children[0], b.children[0]);
    assert.equal(first(strings), a);
    assert.equal(second(strings), b);
  });

  test("configured tags isolate static nodes even with identical Fragment options", () => {
    const strings = Object.freeze(["<><a /></>"]);
    const first = createJsxLiteral(h, { components: { "": Fragment } });
    const second = createJsxLiteral(h, { components: { "": Fragment } });
    const a = node(first(strings));
    const b = node(second(strings));
    assert.notEqual(a, b);
    assert.notEqual(a.children[0], b.children[0]);
    assert.equal(first(strings), a);
    assert.equal(second(strings), b);
  });

  test("dynamic spread changes do not mutate earlier results", () => {
    const render = (props: Props) => node(html`<a ...${props} />`);
    const first = render({ id: 1 });
    const second = render({ id: 2 });
    assert.deepEqual(first.props, { id: 1 });
    assert.deepEqual(second.props, { id: 2 });
  });

  test("renderer errors propagate by identity", () => {
    const error = new Error("renderer failed");
    const tag = createJsxLiteral(() => {
      throw error;
    });
    assert.throws(
      () => tag`<a />`,
      (caught) => caught === error,
    );
  });

  test("ordinary calls and tagged templates preserve factory behavior", () => {
    const tag = createJsxLiteral(h);
    assert.deepEqual(tag(["<a value=", " />"], 42), jsx("a", { value: 42 }));
    assert.deepEqual(tag`<a />`, jsx("a", null));
  });

  test("factory calls have no receiver and never expose parser state", () => {
    const receivers: unknown[] = [];
    const tag = createJsxLiteral(function (
      this: unknown,
      ...args: Parameters<typeof h>
    ) {
      receivers.push(this);
      return h(...args);
    });
    const render = (value: number) => tag`<a x=${value}><b /></a>`;
    render(1);
    render(2);
    assert.deepEqual(receivers, [undefined, undefined, undefined]);
  });

  test("static falsy factory results are cached, including undefined", () => {
    for (const result of [undefined, null, false, 0, ""]) {
      let calls = 0;
      const tag = createJsxLiteral(() => {
        calls++;
        return result;
      });
      const render = () => tag`<a />`;
      assert.equal(render(), result);
      assert.equal(render(), result);
      assert.equal(calls, 1);
    }
  });

  test("failed factory calls are retried while successful static children stay cached", () => {
    const error = new Error("first render failed");
    const calls: unknown[] = [];
    let fail = true;
    const tag = createJsxLiteral((tag, props, ...children) => {
      calls.push(tag);
      if (tag === "a" && fail) {
        fail = false;
        throw error;
      }
      return h(tag, props, ...children);
    });
    const render = () => tag`<a><b /></a>`;
    assert.throws(render, (caught) => caught === error);
    const result = render();
    assert.deepEqual(result, jsx("a", null, jsx("b", null)));
    assert.equal(render(), result);
    assert.deepEqual(calls, ["b", "a", "a"]);
  });

  test("compilation does not freeze interpolated values or configured fragments", () => {
    const Fragment = { fragment: true };
    const value = { opaque: true };
    const tag = createJsxLiteral(h, { components: { "": Fragment } });
    const render = () => node(tag`<>${value}</>`);
    assert.equal(render().tag, Fragment);
    assert.equal(render().children[0], value);
    assert.equal(Object.isFrozen(Fragment), false);
    assert.equal(Object.isFrozen(value), false);
    value.opaque = false;
    assert.equal(render().children[0], value);
  });
});

describe("TypeScript public API", () => {
  test("root unions retain inferred factory and interpolation types", () => {
    const result = html`<a />`;
    expectType<TemplateResult<Node>>(result);
    // @ts-expect-error A template may also return text, multiple roots or undefined.
    expectType<Node>(result);
    // @ts-expect-error Results must not silently degrade to any.
    expectType<number>(result);
    const value = { opaque: true };
    const field = html`${value}`;
    expectType<TemplateResult<Node, typeof value>>(field);
    // @ts-expect-error Arbitrary fields are not necessarily factory results.
    expectType<TemplateResult<Node>>(field);
    expectType<TemplateResult<Node, null | boolean | number | typeof value>>(
      html`${null}${false}${42}${value}`,
    );
    assert.equal(field, value);
  });

  test("factory options preserve inferred result types", () => {
    const options: JsxLiteralOptions = { components: { "": Fragment } };
    expectType<TemplateTag<Node>>(createJsxLiteral(h, options));
  });
});

describe("Memory", () => {
  test("discarded factory, template and Fragment tags can be collected", async () => {
    const gc = global.gc;
    assert.ok(gc, "Run tests with --expose-gc");
    const factories = Array.from({ length: 20 }, () => {
      const factory = (
        tag: unknown,
        props: Props | null,
        ...children: unknown[]
      ) => ({ tag, props, children });
      createJsxLiteral(factory)(["<a />"]);
      return new WeakRef(factory);
    });
    const html = createJsxLiteral(h);
    const templates = Array.from({ length: 20 }, () => {
      const strings = ["<a></", ">"];
      html(strings, "a");
      return new WeakRef(strings);
    });
    const fragments = Array.from({ length: 20 }, () => {
      const Fragment = () => null;
      createJsxLiteral(h, { components: { "": Fragment } })(["<></>"]);
      return new WeakRef(Fragment);
    });
    const renderValue = (value: unknown) => html`<a>${value}</a>`;
    const values = Array.from({ length: 20 }, () => {
      const value = { opaque: true };
      renderValue(value);
      return new WeakRef(value);
    });
    const staticTemplates = Array.from({ length: 20 }, () => {
      const strings = ["<a />"];
      html(strings);
      return new WeakRef(strings);
    });
    for (let i = 0; i < 12; i++) {
      await new Promise((resolve) => setTimeout(resolve, 5));
      gc();
    }
    assert.ok(
      factories.every((ref) => ref.deref() === undefined),
      "retained factories",
    );
    assert.ok(
      templates.every((ref) => ref.deref() === undefined),
      "retained templates",
    );
    assert.ok(
      fragments.every((ref) => ref.deref() === undefined),
      "retained Fragment tags",
    );
    assert.ok(
      values.every((ref) => ref.deref() === undefined),
      "retained fields",
    );
    assert.ok(
      staticTemplates.every((ref) => ref.deref() === undefined),
      "retained static templates",
    );
  });
});
