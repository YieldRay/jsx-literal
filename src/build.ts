/** Attribute values passed to the factory, including enumerable spread properties. */
export type Props = Record<string, any>;

/** Creates an element from its tag, props (or null), and unflattened children. */
export type Hyperscript<HResult = any> = (
  type: any,
  props: Props | null,
  ...children: any[]
) => HResult;

/** Options snapshotted when creating a template tag. */
export interface JsxLiteralOptions {
  /** Factory tag for shorthand fragments (`<></>`); required when using that syntax. */
  Fragment?: any;
}

/**
 * A rendered root, multiple roots, or undefined for an empty template.
 * Template strings are not statically parsed, so any interpolation may be a root.
 */
export type TemplateResult<HResult, Value = never> =
  HResult | string | Value | undefined | (HResult | string | Value)[];

/** Template tag that preserves factory results and opaque interpolated values. */
export interface TemplateTag<HResult> {
  /** Renders cooked static strings; bare expression values retain their identity. */
  <Values extends readonly unknown[]>(
    strings: readonly string[],
    ...values: Values
  ): TemplateResult<HResult, Values[number]>;
}

/**
 * A value known at compile time, or a zero-based index into render-time fields.
 * In html`<a title=${title}>hello</a>`, "a" and "hello" are static values;
 * ${title} is an interpolated value with index 0.
 * Interpolated values are not captured, so cached templates can be reused.
 */
type TemplateValue =
  | { readonly kind: "static"; readonly value: unknown }
  | { readonly kind: "interpolated"; readonly index: number };

/**
 * One attribute step, executed in source order to preserve overrides and coercion.
 * Set keeps the value as-is; append string-concatenates it; spread copies own
 * enumerable properties.
 * Examples: disabled sets true; title=${title} sets an interpolated value;
 * title="hi ${name}" sets "hi " then appends ${name}; ...${props} spreads props.
 */
type PropOperation =
  | { readonly kind: "spread"; readonly value: TemplateValue }
  | {
      readonly kind: "set" | "append";
      readonly name: string;
      readonly value: TemplateValue;
    };

/**
 * An element such as <a title=${title}>hello<b /></a> or <${Component} />.
 * Stores its tag, ordered attribute operations and child nodes, not rendered output.
 */
interface ElementNode {
  readonly kind: "element";
  readonly tag: TemplateValue;
  readonly props: readonly PropOperation[];
  readonly children: readonly ChildNode[];
  /** True if the tag, props or any descendant depends on render-time fields. */
  readonly dynamic: boolean;
}

/**
 * In <a>hello${value}<b /></a>, the children are static "hello", interpolated
 * ${value}, and an ElementNode for <b />. Interpolated arrays are not flattened.
 */
type ChildNode = TemplateValue | ElementNode;

/**
 * A pair such as <${Component}></${Component}> or <a></${tag}>.
 * Opening and closing values are checked before rendering in development.
 */
interface TagCheck {
  readonly opening: TemplateValue;
  readonly closing: TemplateValue;
  /** One-based location of the closing >, used in mismatch diagnostics. */
  readonly part: number;
  readonly offset: number;
}

/**
 * AST for a JSX-like tagged template, independent of any factory or rendered nodes.
 * html`<a title=${title}>${child}</a>` parses the cooked static parts
 * ["<a title=", ">", "</a>"]; the gaps become interpolation indexes 0 and 1.
 * Interpolated values are never parsed as markup.
 */
export interface TemplateProgram {
  readonly children: readonly ChildNode[];
  readonly checks: readonly TagCheck[];
}

/** Tag-owned render state; static results never overwrite the compiled program. */
export interface RenderState<HResult> {
  readonly h: Hyperscript<HResult>;
  readonly staticNodes: WeakMap<ElementNode, HResult>;
}

const staticValue = (value: unknown): TemplateValue => ({
  kind: "static",
  value,
});

const interpolatedValue = (index: number): TemplateValue => ({
  kind: "interpolated",
  index,
});

const resolve = (value: TemplateValue, fields: readonly unknown[]): unknown =>
  value.kind === "interpolated" ? fields[value.index] : value.value;

const isWhitespace = (char: string | number | undefined): boolean =>
  char === " " || char === "\t" || char === "\n" || char === "\r";

/** Folds JSX text: replace tabs, trim line-edge indentation, join nonempty lines. */
const normalizeText = (text: string): string => {
  const lines = text.split(/\r\n|\n|\r/);
  let result = "";
  let last = lines.length - 1;
  while (last > 0 && /^[ \t]*$/.test(lines[last])) last--;
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i].replace(/\t/g, " ");
    if (i) line = line.replace(/^ +/, "");
    if (i < lines.length - 1) line = line.replace(/ +$/, "");
    if (line) result += line + (i < last ? " " : "");
  }
  return result;
};

const setProp = (props: Props, name: PropertyKey, value: unknown): void => {
  // Match object spread's data-property semantics, bypassing inherited setters.
  Object.defineProperty(props, name, {
    value,
    writable: true,
    enumerable: true,
    configurable: true,
  });
};

/** Renders ordered attribute operations without modifying the compiled tree. */
export const evaluate = <HResult>(
  program: TemplateProgram,
  fields: readonly unknown[],
  state: RenderState<HResult>,
): unknown[] => {
  // Validate every closing pair before factory calls, even for cached roots.
  if (process.env.NODE_ENV !== "production") {
    for (const check of program.checks) {
      if (resolve(check.opening, fields) !== resolve(check.closing, fields)) {
        throw new SyntaxError(
          `jsx-literal: Mismatched closing tag; opening and closing tags must match (template part ${check.part}, offset ${check.offset})`,
        );
      }
    }
  }
  const render = (child: ChildNode): unknown => {
    if (child.kind !== "element") return resolve(child, fields);
    if (!child.dynamic && state.staticNodes.has(child))
      return state.staticNodes.get(child);

    const tag = resolve(child.tag, fields);
    let props: Props | null = null;
    for (const operation of child.props) {
      const value = resolve(operation.value, fields);
      props ||= {};
      if (operation.kind === "spread") {
        if (value != null) {
          const source = Object(value);
          for (const key of Reflect.ownKeys(source)) {
            if (Object.prototype.propertyIsEnumerable.call(source, key))
              setProp(props, key, source[key]);
          }
        }
      } else if (operation.kind === "set")
        setProp(props, operation.name, value);
      else {
        // Coerce the new segment before the existing value; conversion order is observable.
        props[operation.name] += value + "";
      }
    }
    const children = child.children.map(render);
    const h = state.h;
    const result = h(tag, props, ...children);
    if (!child.dynamic) state.staticNodes.set(child, result);
    return result;
  };
  return program.children.map(render);
};

/** Compiles cooked strings; interpolation events contain indexes, never values. */
export function compile(
  statics: readonly string[],
  Fragment?: unknown,
): TemplateProgram {
  let part = 0;
  let offset = 0;
  const checks: TagCheck[] = [];
  const fail = (message: string): never => {
    throw new SyntaxError(
      `jsx-literal: ${message} (template part ${part + 1}, offset ${offset + 1})`,
    );
  };

  if (process.env.NODE_ENV !== "production") {
    if (!statics.length)
      fail("A template must contain at least one static part");
    for (; part < statics.length; part++) {
      if (typeof statics[part] !== "string")
        fail(
          "Template static parts must be strings; check for invalid escape sequences",
        );
    }
    part = 0;
  }

  // A number is an opaque interpolation event between two static parts.
  const peek = (): string | number | undefined => {
    if (offset < statics[part].length) return statics[part][offset];
    return part < statics.length - 1 ? part : undefined;
  };
  const advance = (): void => {
    if (offset < statics[part].length) offset++;
    else if (part < statics.length - 1) {
      part++;
      offset = 0;
    }
  };
  const skipWhitespace = (): void => {
    while (isWhitespace(peek())) advance();
  };

  const parseName = (closing: boolean): TemplateValue | null => {
    skipWhitespace();
    const first = peek();
    if (typeof first === "number") {
      advance();
      if (process.env.NODE_ENV !== "production") {
        const next = peek();
        if (
          next !== undefined &&
          !isWhitespace(next) &&
          next !== "/" &&
          next !== ">"
        )
          fail(
            closing
              ? "Expected > after closing tag"
              : "Dynamic tag names must use a single ${...} expression",
          );
      }
      return interpolatedValue(first);
    }
    let name = "";
    while (
      peek() !== undefined &&
      !isWhitespace(peek()) &&
      peek() !== ">" &&
      peek() !== "/"
    ) {
      const char = peek();
      if (process.env.NODE_ENV !== "production") {
        if (typeof char === "number")
          fail(
            closing
              ? "Expected > after closing tag"
              : "Dynamic tag names must use a single ${...} expression",
          );
        if (char === '"' || char === "'" || char === "<" || char === "=")
          fail(
            closing
              ? "Expected > after closing tag"
              : "Invalid tag name; use <${Component}> for dynamic components",
          );
      }
      name += char;
      advance();
    }
    return name ? staticValue(name) : null;
  };

  const parseComment = (): void => {
    for (const char of "!--") {
      if (peek() !== char) fail("Only <!-- ... --> comments are supported");
      advance();
    }
    let tail = "";
    while (peek() !== undefined) {
      const char = peek();
      advance();
      if (typeof char === "number") continue;
      if (tail === "--" && char === ">") return;
      tail = (tail + char).slice(-2);
    }
    if (process.env.NODE_ENV !== "production")
      fail("Unterminated HTML comment");
  };

  const parseAttributeValue = (props: PropOperation[], name: string): void => {
    skipWhitespace();

    let quote = "";
    let buffer = "";
    let kind: "set" | "append" = "set";
    let started = false;
    while (peek() !== undefined) {
      const char = peek();
      if (typeof char === "number") {
        // Quoted expressions start with an empty string; bare ones retain identity.
        if (buffer || (quote && kind === "set")) {
          props.push({ kind, name, value: staticValue(buffer) });
          kind = "append";
          buffer = "";
        }
        props.push({ kind, name, value: interpolatedValue(char) });
        kind = "append";
        started = true;
        advance();
      } else if (quote) {
        advance();
        if (char === quote) {
          if (buffer || kind === "set")
            props.push({ kind, name, value: staticValue(buffer) });
          return;
        }
        buffer += char;
      } else if (char === '"' || char === "'") {
        quote = char;
        started = true;
        advance();
      } else if (
        isWhitespace(char) ||
        char === ">" ||
        (char === "/" && statics[part][offset + 1] === ">")
      ) {
        break;
      } else {
        if (process.env.NODE_ENV !== "production") {
          if (char === "{" && !started)
            fail(
              "JSX-style attribute value; use ${...} instead of {...}, or quote a literal value",
            );
          if (char === "<")
            fail("Unexpected < in attribute value; quote it or use ${...}");
        }
        buffer += char;
        started = true;
        advance();
      }
    }
    if (process.env.NODE_ENV !== "production") {
      if (quote) fail("Unterminated quoted attribute value");
      if (!started) fail("Expected an attribute value after =");
    }
    if (buffer || kind === "set")
      props.push({ kind, name, value: staticValue(buffer) });
  };

  const parseAttribute = (props: PropOperation[]): void => {
    let name = "";
    const first = peek();
    const quotedName = first === '"' || first === "'";
    if (quotedName) {
      advance();
      while (peek() !== first && peek() !== undefined) {
        if (process.env.NODE_ENV !== "production" && typeof peek() === "number")
          fail("Dynamic attribute names are not supported; use ...${props}");
        name += peek();
        advance();
      }
      if (process.env.NODE_ENV !== "production" && peek() === undefined)
        fail("Unterminated quoted attribute name");
      advance();
    } else {
      while (
        peek() !== undefined &&
        !isWhitespace(peek()) &&
        peek() !== "=" &&
        peek() !== ">" &&
        peek() !== "/" &&
        typeof peek() !== "number"
      ) {
        if (process.env.NODE_ENV !== "production" && peek() === "<")
          fail("Unexpected < inside opening tag");
        name += peek();
        advance();
      }
      const field = peek();
      if (typeof field === "number") {
        if (process.env.NODE_ENV !== "production" && name !== "...")
          fail("Dynamic attribute names are not supported; use ...${props}");
        props.push({ kind: "spread", value: interpolatedValue(field) });
        advance();
        if (process.env.NODE_ENV !== "production") {
          const next = peek();
          if (
            next !== undefined &&
            !isWhitespace(next) &&
            next !== "/" &&
            next !== ">"
          )
            fail("Expected whitespace after ...${props}");
        }
        return;
      }
    }
    skipWhitespace();
    if (
      process.env.NODE_ENV !== "production" &&
      !name &&
      (!quotedName || peek() !== "=")
    )
      fail("Expected an attribute name");
    if (peek() !== "=") {
      props.push({ kind: "set", name, value: staticValue(true) });
      return;
    }
    advance();
    parseAttributeValue(props, name);
  };

  const parseClosingTag = (tag: TemplateValue, fragment: boolean): void => {
    advance(); // The children parser leaves the cursor on the slash in </.
    const closing = parseName(true);
    skipWhitespace();
    if (peek() === "/")
      fail(
        "<//> is not supported; use </> for fragments or a named closing tag",
      );
    if (fragment !== (closing === null))
      fail(
        "Shorthand Fragment tags must close with </>; other tags require a closing name",
      );
    if (process.env.NODE_ENV !== "production") {
      if (peek() !== ">") fail("Expected > after closing tag");
      if (closing !== null) {
        if (tag.kind === "interpolated" || closing.kind === "interpolated") {
          checks.push({
            opening: tag,
            closing,
            part: part + 1,
            offset: offset + 1,
          });
        } else if (tag.value !== closing.value) {
          fail(
            `Mismatched closing tag </${closing.value}>; expected </${tag.value}>`,
          );
        }
      }
    }
    if (peek() !== undefined) advance();
  };

  const parseElement = (): ElementNode => {
    const name = parseName(false);
    const fragment = name === null;
    if (fragment && Fragment === undefined)
      fail(
        "Shorthand fragments require a Fragment option in createJsxLiteral(h, { Fragment })",
      );
    const tag = name ?? staticValue(Fragment);
    const props: PropOperation[] = [];
    skipWhitespace();
    while (peek() !== undefined && peek() !== ">" && peek() !== "/") {
      parseAttribute(props);
      skipWhitespace();
    }
    let children: ChildNode[] = [];
    if (peek() === "/") {
      advance();
      if (process.env.NODE_ENV !== "production") {
        if (peek() === "/" || peek() === "*")
          fail("JS-style comments are not supported inside tags");
        if (peek() !== ">") fail("Expected /> for a self-closing tag");
      }
      if (peek() !== undefined) advance();
    } else {
      if (process.env.NODE_ENV !== "production" && peek() !== ">")
        fail("Unterminated opening tag");
      if (peek() !== undefined) advance();
      children = parseChildren();
      if (peek() === "/") parseClosingTag(tag, fragment);
      else if (process.env.NODE_ENV !== "production")
        fail(
          `Missing closing tag for <${tag.kind === "interpolated" ? "${...}" : fragment ? "" : tag.value}>`,
        );
    }
    return {
      kind: "element",
      tag,
      props,
      children,
      dynamic:
        tag.kind === "interpolated" ||
        props.some((prop) => prop.value.kind === "interpolated") ||
        children.some(
          (child) =>
            child.kind === "interpolated" ||
            (child.kind === "element" && child.dynamic),
        ),
    };
  };

  const parseChildren = (): ChildNode[] => {
    const children: ChildNode[] = [];
    let text = "";
    while (peek() !== undefined) {
      const char = peek();
      if (char === "<" || typeof char === "number") {
        const normalized = normalizeText(text);
        if (normalized) children.push(staticValue(normalized));
        text = "";
        advance();
        if (typeof char === "number") children.push(interpolatedValue(char));
        else {
          skipWhitespace();
          if (peek() === "/") return children;
          if (peek() === "!") parseComment();
          else children.push(parseElement());
        }
      } else {
        text += char;
        advance();
      }
    }
    const normalized = normalizeText(text);
    if (normalized) children.push(staticValue(normalized));
    return children;
  };

  const children = parseChildren();
  if (peek() === "/") {
    advance();
    if (peek() === "/")
      fail(
        "<//> is not supported; use </> for fragments or a named closing tag",
      );
    if (process.env.NODE_ENV !== "production") fail("Unexpected closing tag");
  }
  return { children, checks };
}
