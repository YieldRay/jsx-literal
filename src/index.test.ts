import { test } from 'node:test';
import assert from 'node:assert/strict';
import htm from './index.ts';
import { build, evaluate, treeify } from './build.ts';
import type { OperationList, Props, TreeNode } from './build.ts';
import { MINI } from './constants.ts';
import { MINI as MINI_VARIANT } from './constants-mini.ts';
import { html as preactHtml } from './integrations/preact/index.ts';
import { html as standaloneHtml, useState } from './integrations/preact/standalone.ts';
import { html as reactHtml } from './integrations/react/index.ts';
import { isValidElement } from 'react';

const h = (tag: unknown, props: Props | null, ...children: unknown[]) => ({ tag, props, children });
const html = htm.bind(h);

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

test('comments, whitespace and slash handling match the parser', () => {
  assert.deepEqual(
    html`<a path=/some/path>\n  before<!-- ${'ignored'} -->${null}\n  </a>`,
    h('a', { path: '/some/path' }, 'before', null),
  );
  assert.deepEqual(html`<a value=hello/>`, h('a', { value: 'hello' }));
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
  assert.ok(node && !Array.isArray(node));
  assert.equal(node.type, 'div');
  assert.deepEqual(node.props, { id: 'preact', children: 'hello' });
  const standaloneNode = standaloneHtml`<span>standalone</span>`;
  assert.ok(standaloneNode && !Array.isArray(standaloneNode));
  assert.equal(standaloneNode.type, 'span');
  assert.equal(typeof useState, 'function');
});

test('React integration produces valid elements', () => {
  const node = reactHtml`<div id=${'react'}>hello</div>`;
  assert.ok(node && !Array.isArray(node));
  assert.ok(isValidElement(node));
  assert.equal(node.type, 'div');
  assert.deepEqual(node.props, { id: 'react', children: 'hello' });
});

test('normal and mini constants are retained', () => {
  assert.equal(MINI, false);
  assert.equal(MINI_VARIANT, true);
});
