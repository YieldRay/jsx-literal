import { bind, build, evaluate } from "./build.ts";
import type {
  JsxLiteral,
  Hyperscript,
  OperationList,
  RenderContext,
  TemplateResult,
} from "./build.ts";

/** Public factory, binding, props, and template-result types. */
export type {
  JsxLiteral,
  JsxLiteralOptions,
  Hyperscript,
  Props,
  TemplateResult,
  TemplateTag,
} from "./build.ts";

const CACHES = new WeakMap<
  Hyperscript | RenderContext,
  WeakMap<readonly string[], OperationList>
>();

/**
 * JSX-like template tag backed by `h(type, props, ...children)`.
 * Bind a factory with `jsxLiteral.bind(h, { Fragment })`; Fragment is optional unless
 * shorthand fragments (`<></>`) are used. Bare expressions retain their identity;
 * quoted and concatenated attribute segments use string coercion.
 * Returns a single root, an array for multiple roots, or undefined when empty.
 * Templates are cached by binding and static-string identity; static nodes are reused.
 */
const jsxLiteral: JsxLiteral = function <
  HResult,
  Values extends readonly unknown[],
>(
  this: Hyperscript<HResult> | RenderContext,
  statics: readonly string[],
  ..._values: Values
): TemplateResult<HResult, Values[number]> {
  const h = typeof this === "function" ? this : this.h;
  let cache = CACHES.get(this);
  if (!cache) {
    cache = new WeakMap();
    CACHES.set(this, cache);
  }
  let built = cache.get(statics);
  if (!built) {
    built = build.call(typeof this === "function" ? undefined : this, statics);
    cache.set(statics, built);
  }
  const result = evaluate(h, built, arguments, []);
  return result.length > 1 ? result : result[0];
};

jsxLiteral.bind = bind;

/** Default template tag; bind a factory before using it as a tagged template. */
export default jsxLiteral;
