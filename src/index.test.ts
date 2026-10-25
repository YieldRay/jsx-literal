import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import htm from './index.ts';
import { build, evaluate, treeify } from './build.ts';
import type { Build, OperationList, Props, TemplateResult, TreeNode } from './build.ts';
import { DEBUG, MINI } from './constants.ts';
import { html as preactHtml } from './integrations/preact/index.ts';
import { html as standaloneHtml, Fragment, useState } from './integrations/preact/standalone.ts';
import { Fragment as PreactFragment } from 'preact';
import { html as reactHtml } from './integrations/react/index.ts';
import { isValidElement } from 'react';

const h = (tag: unknown, props: Props | null, ...children: unknown[]) => ({ tag, props, children });
const html = htm.bind(h);

function expectType<T>(_value: T): void {}

// This function is compile-only: a MINI signature must not expose instructions.
function checkMiniTypes(mini: Build<true>) {
  const tag = mini.bind(h);
  const node = tag`<div />`;
  expectType<TemplateResult<ReturnType<typeof h>>>(node);
  // @ts-expect-error MINI returns rendered roots, not a packed instruction list.
  expectType<OperationList>(node);
  expectType<TemplateResult<ReturnType<typeof h>, null>>(tag`${null}`);
}

test('template types include text, empty roots and inferred interpolation values', () => {
  const staticResult = html`<div />`;
  expectType<TemplateResult<ReturnType<typeof h>>>(staticResult);
  // @ts-expect-error A template can return text, multiple roots or undefined.
  expectType<ReturnType<typeof h>>(staticResult);
  // @ts-expect-error Results must not silently degrade to any or unknown.
  expectType<number>(staticResult);

  const field = { arbitrary: true };
  const fieldResult = html`${field}`;
  expectType<TemplateResult<ReturnType<typeof h>, typeof field>>(fieldResult);
  // @ts-expect-error Arbitrary root objects are not necessarily hyperscript nodes.
  expectType<TemplateResult<ReturnType<typeof h>>>(fieldResult);
  assert.equal(fieldResult, field);

  const mixed = html`${null}${false}${42}${field}`;
  expectType<TemplateResult<ReturnType<typeof h>, null | boolean | number | typeof field>>(mixed);
  assert.deepEqual(mixed, [null, false, 42, field]);
  expectType<OperationList>(build`<div />`);
  assert.equal(typeof checkMiniTypes, 'function');
});

test('empty templates, text and multiple roots', () => {
  assert.equal(html``, undefined);
  assert.equal(html`hello`, 'hello');
  assert.equal(html`${42}`, 42);
  assert.deepEqual(html`before${42}after`, ['before', 42, 'after']);
  assert.deepEqual(html`<a /><b><//>`, [h('a', null), h('b', null)]);
});

test('nested and dynamic tags preserve interpolation values', () => {
  const Component = () => null;
  const children = [1, 2];
  assert.deepEqual(
    html`<div><${Component} value=${children}>${children}<//></div>`,
    h('div', null, h(Component, { value: children }, children)),
  );
});

test('boolean, empty, concatenated and spread props', () => {
  const spread = { id: 'original', value: 3 };
  assert.deepEqual(
    html`<a disabled empty="" ...${spread} id="before${1}${2}after" />`,
    h('a', { disabled: true, empty: '', value: 3, id: 'before12after' }),
  );
  assert.deepEqual(spread, { id: 'original', value: 3 });
});

test('spread __proto__ is an own data property without changing prototypes', () => {
  const source = JSON.parse('{"__proto__":{"injected":true},"safe":1}');
  const node = html`<a ...${source} />` as ReturnType<typeof h>;
  assert.ok(node.props);
  assert.equal(Object.getPrototypeOf(node.props), Object.prototype);
  assert.equal(Object.hasOwn(node.props, '__proto__'), true);
  assert.equal(node.props.__proto__, source.__proto__);
  assert.equal(node.props.injected, undefined);
  assert.deepEqual(Object.getOwnPropertyDescriptor(node.props, '__proto__'), {
    value: source.__proto__, enumerable: true, configurable: true, writable: true,
  });
  assert.equal(Object.hasOwn(Object.prototype, 'injected'), false);
  assert.equal(Object.getPrototypeOf(source), Object.prototype);
});

test('static, dynamic, boolean and concatenated __proto__ props are preserved', () => {
  const payload = { injected: true };
  for (const [node, expected] of [
    [html`<a __proto__ />`, true],
    [html`<a __proto__="literal" />`, 'literal'],
    [html`<a __proto__=${payload} />`, payload],
    [html`<a __proto__="before${1}after" />`, 'before1after'],
    [html`<a ...${JSON.parse('{"__proto__":1}')} __proto__="last" />`, 'last'],
  ] as const) {
    const props = (node as ReturnType<typeof h>).props;
    assert.ok(props);
    assert.equal(Object.getPrototypeOf(props), Object.prototype);
    assert.equal(Object.hasOwn(props, '__proto__'), true);
    assert.equal(props.__proto__, expected);
  }
});

test('safe spreads preserve symbol keys, enumerability, getter reads and override order', () => {
  const symbol = Symbol('prop');
  let reads = 0;
  const source = Object.create({ inherited: true }, {
    hidden: { value: 'hidden', enumerable: false },
    id: { get: () => { reads++; return 'first'; }, enumerable: true },
    [symbol]: { value: 'symbol', enumerable: true },
  });
  const node = html`<a ...${source} ...${null} ...${undefined} ...${{ id: 'second' }} final />` as ReturnType<typeof h>;
  assert.deepEqual(node.props, { id: 'second', [symbol]: 'symbol', final: true });
  assert.equal(reads, 1);
  assert.deepEqual((html`<a ...${'ab'} />` as ReturnType<typeof h>).props, { 0: 'a', 1: 'b' });
});

test('comments, whitespace and slash handling match the parser', () => {
  assert.deepEqual(
    html`<a path=/some/path>\n  before<!-- ${'ignored'} -->${null}\n  </a>`,
    h('a', { path: '/some/path' }, 'before', null),
  );
  assert.deepEqual(html`<a value=hello/>`, h('a', { value: 'hello' }));
});

test('comment terminators spanning interpolation boundaries preserve following roots', () => {
  assert.deepEqual(html`<!-- -${'ignored'}->${'visible'}<b />`, ['visible', h('b', null)]);
  assert.deepEqual(html`<div><!-- -${'-->'}-><span /></div>`, h('div', null, h('span', null)));
  assert.deepEqual(html`<!-- --${null}><a />`, h('a', null));
  assert.deepEqual(html`<!-- ${'-->'} still ignored -->${1}`, 1);
});

test('quoted attribute names use the same boundaries in validation and parsing', () => {
  assert.deepEqual(html`<a "foo bar"="test" 'foo/bar'="value" />`, h('a', { 'foo bar': 'test', 'foo/bar': 'value' }));
  assert.deepEqual(html`<a "x=y" ""="empty" />`, h('a', { 'x=y': true, '': 'empty' }));
  assert.deepEqual(html`<a "<quoted>"="test" />`, h('a', { '<quoted>': 'test' }));
});

test('static children are cached while dynamic values update', () => {
  const render = (value: number) => html`<div><span>static</span>${value}</div>`;
  const first = render(1) as ReturnType<typeof h>;
  const second = render(2) as ReturnType<typeof h>;
  assert.notEqual(first, second);
  assert.equal(first.children[0], second.children[0]);
  assert.deepEqual(first.children.slice(1), [1]);
  assert.deepEqual(second.children.slice(1), [2]);
  const staticRender = () => html`<div>static</div>`;
  assert.equal(staticRender(), staticRender());
});

test('caches are isolated per hyperscript function', () => {
  let tag = htm.bind(() => 1);
  const render = () => tag`<div />`;
  assert.equal(render(), 1);
  tag = htm.bind(() => 2);
  assert.equal(render(), 2);
});

test('ordinary and frozen string arrays retain identity-based caches', () => {
  const strings = Object.freeze(['<a value=', '><span /></a>']);
  const first = html(strings, 1) as ReturnType<typeof h>;
  const second = html(strings, 2) as ReturnType<typeof h>;
  assert.deepEqual(first.props, { value: 1 });
  assert.deepEqual(second.props, { value: 2 });
  assert.equal(first.children[0], second.children[0]);
  const equivalent = html([...strings], 3) as ReturnType<typeof h>;
  assert.notEqual(first.children[0], equivalent.children[0]);
  const staticStrings = ['<a />'];
  assert.equal(html(staticStrings), html(staticStrings));
});

test('cache does not keep discarded hyperscript functions or template arrays alive', () => {
  const result = spawnSync(process.execPath, ['--expose-gc', '--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    import htm from ${JSON.stringify(new URL('./index.ts', import.meta.url).href)};
    const renderers = Array.from({ length: 20 }, () => {
      const h = (tag, props, ...children) => ({ tag, props, children });
      htm.bind(h)\`<div />\`;
      return new WeakRef(h);
    });
    const html = htm.bind((tag, props, ...children) => ({ tag, props, children }));
    const templates = Array.from({ length: 20 }, () => {
      const strings = ['<div />'];
      html(strings);
      return new WeakRef(strings);
    });
    for (let i = 0; i < 12; i++) {
      await new Promise(resolve => setTimeout(resolve, 5));
      global.gc();
    }
    assert.ok(renderers.every(ref => ref.deref() === undefined), 'cache retained discarded renderers');
    assert.ok(templates.every(ref => ref.deref() === undefined), 'cache retained discarded template arrays');
  `], { encoding: 'utf8', timeout: 10000 });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr || result.stdout);
});

test('hyperscript receives and can modify staticness bits', () => {
  const flags = htm.bind(function(this: OperationList) { return this[0]; });
  assert.equal(flags`<div><a /></div>`, 0);
  assert.equal(flags`<div x=${1}><a /></div>`, 1);
  assert.equal(flags`<div><a x=${1} /></div>`, 2);
  assert.equal(flags`<div x=${1}><a x=${1} /></div>`, 3);

  const forcedStatic = htm.bind(function(this: OperationList, tag, props, ...children) {
    this[0] &= ~3;
    return h(tag, props, ...children);
  });
  const render = (value: number) => forcedStatic`<div>${value}</div>`;
  const first = render(1);
  assert.equal(render(2), first);
});

test('treeify preserves property segments, spreads and nested fields', () => {
  const field = { name: 'expression' };
  const spread = { name: 'spread' };
  const dynamicTag = { name: 'tag' };
  const built = build`<div href="1${field}" ...${spread}><${dynamicTag} /></div>`;
  const tree = treeify(built, [field, spread, dynamicTag]) as TreeNode<typeof field>;
  assert.equal(tree.tag, 'div');
  assert.equal(Object.getPrototypeOf(tree.props[0]), null);
  assert.deepEqual({ ...tree.props[0] }, { href: ['1', field] });
  assert.equal(tree.props[1], spread);
  assert.deepEqual(tree.children, [{ tag: dynamicTag, props: [], children: [] }]);
  assert.equal(treeify(build``, []), undefined);
  assert.deepEqual(treeify(build`<a /><b />`, []), [
    { tag: 'a', props: [], children: [] },
    { tag: 'b', props: [], children: [] },
  ]);
});

test('evaluate reuses operation lists without capturing dynamic props', () => {
  const built = build`<div id=${1}><span /></div>`;
  const first = evaluate(h, built, [null, 1], []);
  const second = evaluate(h, built, [null, 2], []);
  assert.deepEqual(first, [h('div', { id: 1 }, h('span', null))]);
  assert.deepEqual(second, [h('div', { id: 2 }, h('span', null))]);
  assert.equal(first[0].children[0], second[0].children[0]);
});

test('Preact and standalone integrations use the local implementation', () => {
  const node = preactHtml`<div id=${'preact'}>hello</div>`;
  assert.ok(node && typeof node === 'object' && !Array.isArray(node));
  assert.equal(node.type, 'div');
  assert.deepEqual(node.props, { id: 'preact', children: 'hello' });
  const standaloneNode = standaloneHtml`<span>standalone</span>`;
  assert.ok(standaloneNode && typeof standaloneNode === 'object' && !Array.isArray(standaloneNode));
  assert.equal(standaloneNode.type, 'span');
  assert.equal(typeof useState, 'function');
});

test('standalone exports the Preact Fragment for explicit fragment templates', () => {
  expectType<typeof PreactFragment>(Fragment);
  assert.equal(Fragment, PreactFragment);
  const node = standaloneHtml`<${Fragment}><div />text<span /><//>`;
  assert.ok(node && typeof node === 'object' && !Array.isArray(node) && 'type' in node && 'props' in node);
  assert.equal(node.type, PreactFragment);
  const children = node.props.children;
  assert.ok(Array.isArray(children));
  assert.equal(children.length, 3);
  assert.equal(children[0].type, 'div');
  assert.equal(children[1], 'text');
  assert.equal(children[2].type, 'span');
  assert.deepEqual(Fragment({ children }), children);
});

test('React integration produces valid elements', () => {
  const node = reactHtml`<div id=${'react'}>hello</div>`;
  assert.ok(node && typeof node === 'object' && !Array.isArray(node));
  assert.ok(isValidElement(node));
  assert.equal(node.type, 'div');
  assert.deepEqual(node.props, { id: 'react', children: 'hello' });
});

test('build flags default to cached rendering with diagnostics', () => {
  assert.equal(MINI, false);
  assert.equal(DEBUG, true);
});

test('diagnostics accept valid syntax without interpreting interpolation values', () => {
  const Component = () => null;
  const props = { id: 'test' };
  assert.deepEqual(
    html`<div ...${props}><${Component} @click=${props} path=/some/path data="before${1}after">${'<b>'}<!-- ${'-->'} -->text<//></div>`,
    h('div', props, h(Component, { '@click': props, path: '/some/path', data: 'before1after' }, '<b>', 'text')),
  );
  assert.deepEqual(html`<a></a><b></><c><//>`, [h('a', null), h('b', null), h('c', null)]);
  assert.deepEqual(html`<${Component}></${Component}>`, h(Component, null));
  assert.deepEqual(html`<a value="{literal}" />`, h('a', { value: '{literal}' }));
  assert.deepEqual(html`<a value="1"${2}"3" />`, h('a', { value: '123' }));
  assert.deepEqual(html`<CustomRendererTag />`, h('CustomRendererTag', null));
  assert.deepEqual(html`<a value="</div> // /* {literal} */" />`, h('a', { value: '</div> // /* {literal} */' }));
  assert.deepEqual(html`<a ...${null} />`, h('a', {}));
});

const invalidTemplates: [string, () => unknown, RegExp][] = [
  ['missing closing tag', () => html`<h1>Hello, world!`, /Missing closing tag/],
  ['extra closing tag', () => html`<div><span /></div></input>`, /Unexpected closing tag/],
  ['mismatched closing tag', () => html`<div><span></div>`, /Mismatched closing tag/],
  ['invalid tag name', () => html`<div<div></div></div>`, /Invalid tag name/],
  ['incomplete opening tag', () => html`<div`, /Unterminated opening tag/],
  ['unterminated quote', () => html`<div value="unfinished`, /Unterminated quoted attribute/],
  ['unterminated attribute name quote', () => html`<a "bad />`, /Unterminated quoted attribute name/],
  ['unterminated single-quoted attribute name', () => html`<a 'bad />`, /Unterminated quoted attribute name/],
  ['dynamic quoted attribute name', () => html`<a "prefix${'field'}" />`, /Dynamic attribute names/],
  ['unterminated comment', () => html`<div><!-- unfinished`, /Unterminated HTML comment/],
  ['JSX attribute expression', () => html`<div value={expression} />`, /use \$\{\.\.\.\} instead/],
  ['line comment inside tag', () => html`<div // comment\n id=foo />`, /JS-style comments/],
  ['block comment inside tag', () => html`<div /* comment */ id=foo />`, /JS-style comments/],
  ['dynamic attribute name', () => html`<div ${'id'}=foo />`, /Dynamic attribute names/],
  ['mixed dynamic tag name', () => html`<${'div'}suffix />`, /single \$\{\.\.\.\} expression/],
  ['slash inside tag name', () => html`<ab/ba />`, /Expected \/>/],
  ['missing attribute value', () => html`<div value= />`, /Expected an attribute value/],
  ['incomplete closing tag', () => html`<div></div`, /Expected > after closing tag/],
  ['missing static parts', () => html([]), /at least one static part/],
];

for (const [name, render, message] of invalidTemplates) {
  test(`diagnostics reject ${name}`, () => {
    for (let attempt = 0; attempt < 2; attempt++) {
      assert.throws(render, error => error instanceof SyntaxError
        && message.test(error.message) && /template part \d+, offset \d+/.test(error.message));
    }
  });
}

test('diagnostics fail before rendering any nodes and do not poison the cache', () => {
  let calls = 0;
  const tag = htm.bind((...args: Parameters<typeof h>) => { calls++; return h(...args); });
  const invalid = () => tag`<div /><span>unfinished`;
  assert.throws(invalid, SyntaxError);
  assert.throws(invalid, SyntaxError);
  assert.equal(calls, 0);
  assert.deepEqual(tag`<div />`, h('div', null));
  assert.equal(calls, 1);
});

test('renderer errors propagate unchanged', () => {
  const rendererError = new Error('renderer failed');
  const tag = htm.bind(() => { throw rendererError; });
  assert.throws(() => tag`<div />`, error => error === rendererError);
});
