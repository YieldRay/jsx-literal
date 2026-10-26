import { compile, evaluate } from "./build.ts";
import type {
  Hyperscript,
  JsxLiteralOptions,
  RenderState,
  TemplateProgram,
  TemplateResult,
  TemplateTag,
} from "./build.ts";

/** Public factory, options, props, and template-result types. */
export type {
  JsxLiteralOptions,
  Hyperscript,
  Props,
  TemplateResult,
  TemplateTag,
} from "./build.ts";

/**
 * Creates a JSX-like template tag backed by `h(type, props, ...children)`.
 * Static tag names first use an own entry in options.components, otherwise the
 * name itself. This also applies to the empty name in <></>.
 * Bare expressions retain their identity; quoted and concatenated attribute
 * segments use string coercion. Each tag owns its configuration and caches.
 * Returns a single root, an array for multiple roots, or undefined when empty.
 * Templates are cached by static-string identity; static nodes are reused.
 */
export default function createJsxLiteral<HResult>(
  h: Hyperscript<HResult>,
  options?: JsxLiteralOptions,
): TemplateTag<HResult> {
  const components = options?.components;
  const templates = new WeakMap<readonly string[], TemplateProgram>();
  const state: RenderState<HResult> = { h, staticNodes: new WeakMap() };

  return <Values extends readonly unknown[]>(
    statics: readonly string[],
    ...values: Values
  ): TemplateResult<HResult, Values[number]> => {
    let program = templates.get(statics);
    if (!program) {
      program = compile(statics, components);
      templates.set(statics, program);
    }
    const result = evaluate(program, values, state);
    return (result.length > 1 ? result : result[0]) as TemplateResult<
      HResult,
      Values[number]
    >;
  };
}
