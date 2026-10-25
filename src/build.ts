/** Attribute values passed to the factory, including enumerable spread properties. */
export type Props = Record<string, any>;

/** Creates an element from its tag, props (or null), and unflattened children. */
export type Hyperscript<HResult = any> = (
  type: any,
  props: Props | null,
  ...children: any[]
) => HResult;

/** Options snapshotted when binding a template tag to a factory. */
export interface JsxLiteralOptions {
  /** Factory tag for shorthand fragments (`<></>`); required when using that syntax. */
  Fragment?: any;
}

/** Factory and Fragment configuration used as a configured template tag's context. */
export interface RenderContext extends JsxLiteralOptions {
  /** Factory that receives each rendered element. */
  h: Hyperscript;
}

/**
 * A rendered root, multiple roots, or undefined for an empty template.
 * Template strings are not statically parsed, so any interpolation may be a root.
 */
export type TemplateResult<HResult, Value = never> =
  HResult | string | Value | undefined | (HResult | string | Value)[];

/** Bound template tag that preserves factory results and opaque interpolated values. */
export interface TemplateTag<HResult> {
  /** Renders cooked static strings; bare expression values retain their identity. */
  <Values extends readonly unknown[]>(
    strings: readonly string[],
    ...values: Values
  ): TemplateResult<HResult, Values[number]>;
}

/** Unbound template tag; use `bind(h, options)` or call it with a factory as `this`. */
export interface JsxLiteral {
  /** Renders a template using the factory supplied as `this`. */
  <HResult, Values extends readonly unknown[]>(
    this: Hyperscript<HResult>,
    strings: readonly string[],
    ...values: Values
  ): TemplateResult<HResult, Values[number]>;
  /** Binds a factory and snapshots optional Fragment configuration. */
  bind<HResult>(
    h: Hyperscript<HResult>,
    options?: JsxLiteralOptions,
  ): TemplateTag<HResult>;
}

/**
 * Binds a JSX-like template tag (`this`) to a factory and snapshots its options.
 * Configured bindings have separate template caches, even with the same factory.
 */
export const bind = function <HResult>(
  this: JsxLiteral,
  h: Hyperscript<HResult>,
  options?: JsxLiteralOptions,
): TemplateTag<HResult> {
  // Snapshot options and keep each configured binding's static nodes isolated.
  const context = options === undefined ? h : { h, Fragment: options.Fragment };
  return Function.prototype.bind.call(this, context) as TemplateTag<HResult>;
};

/** Compiler tag signature; instructions refer to interpolation positions, not values. */
export type Build = (
  this: JsxLiteralOptions | void,
  strings: readonly string[],
  ...values: unknown[]
) => OperationList;

/**
 * Packed instructions mixing opcodes, field indexes, literal values and nested lists.
 * The first slot is compiler workspace, then evaluation's mutable staticness bitmask.
 */
export type OperationList = [number, ...any[]];
type BuildFrame = [number | BuildFrame, ...any[]];

/** Unevaluated element tree with ordered spreads, attribute segments and children. */
export interface TreeNode<Field = unknown> {
  /** Literal tag, interpolated field, or configured Fragment stored in instructions. */
  tag: unknown;
  /** Ordered spread fields and groups of attribute value segments. */
  props: (Field | Record<string, (string | boolean | Field)[]>)[];
  /** Text, opaque interpolated fields, and nested element trees in source order. */
  children: (string | Field | TreeNode<Field>)[];
}

const MODE_TAG_END = 0;
const MODE_TEXT = 1;
const MODE_WHITESPACE = 2;
const MODE_TAGNAME = 3;
const MODE_COMMENT = 4;
const MODE_PROP_SET = 5;
const MODE_PROP_APPEND = 6;

const CHILD_APPEND = 0;
const CHILD_RECURSE = 2;
const TAG_SET = 3;
const PROPS_ASSIGN = 4;
const PROP_SET = MODE_PROP_SET;
const PROP_APPEND = MODE_PROP_APPEND;

const isWhitespace = (char: string): boolean =>
  char === " " || char === "\t" || char === "\n" || char === "\r";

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

const setProp = (props: Props, name: PropertyKey, value: any): Props => {
  // Keep ordinary props objects without invoking Object.prototype.__proto__.
  if (name === "__proto__") {
    Object.defineProperty(props, name, {
      value,
      writable: true,
      enumerable: true,
      configurable: true,
    });
  } else props[name as keyof Props] = value;
  return props;
};

const assignProps = (props: Props, source: unknown): Props => {
  if (source != null) {
    const object = Object(source);
    for (const key of Reflect.ownKeys(object)) {
      if (Object.prototype.propertyIsEnumerable.call(object, key))
        setProp(props, key, object[key]);
    }
  }
  return props;
};

/**
 * Converts freshly built instructions to a tree without calling a factory.
 * Preserves spread order and attribute segments for analysis or transformation.
 *
 * @param built Instructions from `build`, before `evaluate` caches static nodes.
 * @param fields Interpolation values or placeholders, starting at index 0.
 * @returns A single root, multiple roots, or undefined for an empty template.
 * @example
 * treeify(build`<div href="1${a}" ...${b}><${x} /></div>`, [X, Y, Z]);
 * // { tag: 'div', props: [{ href: ['1', X] }, Y],
 * //   children: [{ tag: Z, props: [], children: [] }] }
 */
export const treeify = <Field>(
  built: OperationList,
  fields: readonly Field[],
): TemplateResult<TreeNode<Field>, Field> => {
  const _treeify = (built: OperationList): TreeNode<Field> => {
    let tag: unknown = "";
    let currentProps: Record<string, (string | boolean | Field)[]> | null =
      null;
    const props: TreeNode<Field>["props"] = [];
    const children: TreeNode<Field>["children"] = [];

    for (let i = 1; i < built.length; i++) {
      const type = built[i++];
      const value = built[i] ? fields[built[i++] - 1] : built[++i];

      if (type === TAG_SET) {
        tag = value;
      } else if (type === PROPS_ASSIGN) {
        props.push(value);
        currentProps = null;
      } else if (type === PROP_SET) {
        if (!currentProps) {
          currentProps = Object.create(null) as Record<
            string,
            (string | boolean | Field)[]
          >;
          props.push(currentProps);
        }
        currentProps[built[++i]] = [value];
      } else if (type === PROP_APPEND) {
        currentProps![built[++i]].push(value);
      } else if (type === CHILD_RECURSE) {
        children.push(_treeify(value));
      } else if (type === CHILD_APPEND) {
        children.push(value);
      }
    }

    return { tag, props, children };
  };
  const { children } = _treeify(built);
  return children.length > 1 ? children : children[0];
};

/**
 * Renders instructions with a factory and caches static nodes in-place in `built`.
 * The factory receives its element's instruction list as `this`; slot 0 contains
 * staticness bits (1 for dynamic tag/props, 2 for dynamic children).
 * Quoted and concatenated attribute segments use string coercion.
 *
 * @param h Element factory; interpolated children remain opaque and unflattened.
 * @param built Mutable instructions from `build`, reusable with new field values.
 * @param fields Interpolation values starting at index 1; index 0 is unused.
 * @param args Mutable output accumulator; pass an empty array for template roots.
 * @returns The same accumulator, populated with evaluated results.
 */
export const evaluate = <HResult>(
  h: Hyperscript<HResult>,
  built: OperationList,
  fields: ArrayLike<any>,
  args: any[],
): any[] => {
  let tmp: HResult;

  // `build()` used the first element of the operation list as
  // temporary workspace. Now that `build()` is done we can use
  // that space to track whether the current element is "dynamic"
  // (i.e. it or any of its descendants depend on dynamic values).
  built[0] = 0;

  for (let i = 1; i < built.length; i++) {
    const type = built[i++];

    // Set `built[0]`'s appropriate bits if this element depends on a dynamic value.
    const value = built[i]
      ? ((built[0] |= type ? 1 : 2), fields[built[i++]])
      : built[++i];

    if (type === TAG_SET) {
      args[0] = value;
    } else if (type === PROPS_ASSIGN) {
      args[1] = assignProps(args[1] || {}, value);
    } else if (type === PROP_SET) {
      args[1] = setProp(args[1] || {}, built[++i], value);
    } else if (type === PROP_APPEND) {
      args[1][built[++i]] += value + "";
    } else if (type) {
      // type === CHILD_RECURSE
      // Set the operation list (including the staticness bits) as
      // `this` for the `h` call.
      tmp = h.apply(
        value,
        evaluate(h, value, fields, ["", null]) as Parameters<
          Hyperscript<HResult>
        >,
      );
      args.push(tmp);

      if (value[0]) {
        // Set the 2nd lowest bit it the child element is dynamic.
        built[0] |= 2;
      } else {
        // Rewrite the operation list in-place if the child element is static.
        // The currently evaluated piece `CHILD_RECURSE, 0, [...]` becomes
        // `CHILD_APPEND, 0, tmp`.
        // Essentially the operation list gets optimized for potential future
        // re-evaluations.
        built[i - 2] = CHILD_APPEND;
        built[i] = tmp;
      }
    } else {
      // type === CHILD_APPEND
      args.push(value);
    }
  }

  return args;
};

const _build = function (
  this: JsxLiteralOptions | void,
  statics: readonly string[],
): OperationList {
  const Fragment = this?.Fragment;

  let mode = MODE_TEXT;
  let buffer = "";
  let quote = "";
  let current: BuildFrame = [0];
  let propName = "";
  let i = 0,
    j = 0;
  // Diagnostic state augments the parser only in development builds.
  const diagnostic =
    process.env.NODE_ENV !== "production"
      ? {
          openTags: [] as (string | null)[],
          boundary: "" as "" | "tag" | "spread" | "closing",
          closingName: "" as string | null,
          expectedName: null as string | null,
          nameEnded: false,
        }
      : undefined;
  let closing = false;
  let quotedName = false;
  let valueStarted = false;
  let pendingProp: string | null = null;
  let pendingQuotedName = false;
  const fragmentFrames = new WeakSet<BuildFrame>();
  let closingFragment = false;
  let hasClosingName = false;
  const fail = (message: string): never => {
    throw new SyntaxError(
      `jsx-literal: ${message} (template part ${i + 1}, offset ${j + 1})`,
    );
  };

  if (process.env.NODE_ENV !== "production") {
    if (!statics.length)
      fail("A template must contain at least one static part");
    // Invalid escapes in tagged literals produce undefined cooked strings.
    for (; i < statics.length; i++) {
      if (typeof statics[i] !== "string")
        fail(
          "Template static parts must be strings; check for invalid escape sequences",
        );
    }
  }

  // Emit packed instructions without capturing interpolation values.
  const emit = (type: number, field: number, value: any, name?: string) => {
    current.push(type, field, value);
    if (name !== undefined) current.push(name);
  };

  const commitValue = (field: number) => {
    // Keep static and dynamic segments ordered for evaluation.
    if (buffer || (!field && mode === MODE_PROP_SET)) {
      emit(mode, 0, buffer, propName);
      mode = MODE_PROP_APPEND;
    }
    if (field) {
      emit(mode, field, 0, propName);
      mode = MODE_PROP_APPEND;
    }
  };

  const commit = (field = 0) => {
    if (mode === MODE_WHITESPACE) {
      if (
        process.env.NODE_ENV !== "production" &&
        quotedName &&
        !buffer &&
        !field
      )
        fail("Expected an attribute name");
      quotedName = false;
    }
    if (mode === MODE_TEXT && (field || (buffer = normalizeText(buffer)))) {
      emit(CHILD_APPEND, field, buffer);
    } else if (mode === MODE_TAGNAME && (field || buffer)) {
      if (process.env.NODE_ENV !== "production") {
        if (buffer[0] === "!") fail("Only <!-- ... --> comments are supported");
        if (field && buffer)
          fail("Dynamic tag names must use a single ${...} expression");
        diagnostic!.openTags[diagnostic!.openTags.length - 1] = field
          ? null
          : buffer;
        if (field) diagnostic!.boundary = "tag";
      }
      emit(TAG_SET, field, buffer);
      mode = MODE_WHITESPACE;
    } else if (mode === MODE_WHITESPACE && buffer === "..." && field) {
      if (process.env.NODE_ENV !== "production")
        diagnostic!.boundary = "spread";
      emit(PROPS_ASSIGN, field, 0);
    } else if (mode === MODE_WHITESPACE && buffer && !field) {
      emit(PROP_SET, 0, true, buffer);
    } else if (mode >= MODE_PROP_SET) {
      commitValue(field);
    }

    buffer = "";
  };

  const restorePendingProp = () => {
    buffer = pendingProp!;
    quotedName = pendingQuotedName;
    pendingProp = null;
  };

  const commitField = (field: number) => {
    if (pendingProp !== null) {
      restorePendingProp();
      commit();
    }
    if (mode === MODE_TAG_END) hasClosingName = true;
    if (mode >= MODE_PROP_SET) valueStarted = true;
    if (process.env.NODE_ENV !== "production") {
      if (diagnostic!.boundary === "tag")
        fail("Dynamic tag names must use a single ${...} expression");
      if (diagnostic!.boundary === "spread")
        fail("Expected whitespace after ...${props}");
      if (mode === MODE_WHITESPACE && (quote || buffer !== "...")) {
        fail("Dynamic attribute names are not supported; use ...${props}");
      }
      if (mode === MODE_TAG_END) {
        if (!closing || diagnostic!.nameEnded || diagnostic!.closingName !== "")
          fail("Expected > after closing tag");
        diagnostic!.closingName = null;
        diagnostic!.boundary = "closing";
      }
    }
    if (mode === MODE_TEXT) commit();
    // Seed interpolation-only quoted values with an empty string.
    if (quote && mode === MODE_PROP_SET && !buffer) commit();
    commit(field);
  };

  const beginTag = () => {
    commit();
    if (process.env.NODE_ENV !== "production") diagnostic!.openTags.push("");
    current = [current];
    mode = MODE_TAGNAME;
  };

  const endTag = () => {
    if (mode === MODE_TAGNAME && !buffer) {
      if (Fragment === undefined)
        fail(
          "Shorthand fragments require a Fragment option in jsxLiteral.bind(h, { Fragment })",
        );
      fragmentFrames.add(current);
      emit(TAG_SET, 0, Fragment);
    }
    if (
      mode === MODE_TAG_END &&
      closing &&
      closingFragment !== !hasClosingName
    ) {
      fail(
        "Shorthand Fragment tags must close with </>; other tags require a closing name",
      );
    }
    if (process.env.NODE_ENV !== "production") {
      if (mode >= MODE_PROP_SET && !valueStarted)
        fail("Expected an attribute value after =");
      const { closingName, expectedName } = diagnostic!;
      if (
        mode === MODE_TAG_END &&
        closing &&
        closingName &&
        expectedName &&
        closingName !== expectedName
      ) {
        fail(
          `Mismatched closing tag </${closingName}>; expected </${expectedName}>`,
        );
      }
    }
    commit();
    mode = MODE_TEXT;
  };

  const closeTag = (nextChar: string) => {
    closing = mode === MODE_TAGNAME && !buffer;
    if (closing) {
      if (nextChar === "/")
        fail(
          "<//> is not supported; use </> for fragments or a named closing tag",
        );
      closingFragment = fragmentFrames.has(current[0] as BuildFrame);
      hasClosingName = false;
    }
    if (process.env.NODE_ENV !== "production") {
      if (closing) {
        diagnostic!.openTags.pop(); // Discard the closing tag's provisional frame.
        if (!diagnostic!.openTags.length) fail("Unexpected closing tag");
        diagnostic!.expectedName = diagnostic!.openTags.pop()!;
        diagnostic!.closingName = "";
        diagnostic!.nameEnded = false;
      } else {
        if (nextChar === "/" || nextChar === "*")
          fail("JS-style comments are not supported inside tags");
        if (nextChar !== ">") fail("Expected /> for a self-closing tag");
        if (mode >= MODE_PROP_SET && !valueStarted)
          fail("Expected an attribute value after =");
      }
    }
    commit();
    if (process.env.NODE_ENV !== "production" && !closing)
      diagnostic!.openTags.pop();
    // A closing name has a provisional frame, unlike a self-closing tag.
    if (mode === MODE_TAGNAME) current = current[0] as BuildFrame;
    const element = current;
    current = current[0] as BuildFrame;
    emit(CHILD_RECURSE, 0, element);
    mode = MODE_TAG_END;
  };

  for (i = 0; i < statics.length; i++) {
    j = 0;
    if (i && mode !== MODE_COMMENT) commitField(i);

    for (j = 0; j < statics[i].length; j++) {
      const char = statics[i][j];
      // Defer boolean props until whitespace is followed by something other than =.
      if (pendingProp !== null) {
        if (isWhitespace(char)) continue;
        restorePendingProp();
        if (char !== "=") commit();
      }
      if (process.env.NODE_ENV !== "production" && diagnostic!.boundary) {
        if (!isWhitespace(char) && char !== "/" && char !== ">") {
          fail(
            diagnostic!.boundary === "spread"
              ? "Expected whitespace after ...${props}"
              : diagnostic!.boundary === "tag"
                ? "Dynamic tag names must use a single ${...} expression"
                : "Expected > after closing tag",
          );
        }
        diagnostic!.boundary = "";
      }

      if (mode === MODE_TEXT) {
        if (char === "<") beginTag();
        else buffer += char;
      } else if (mode === MODE_COMMENT) {
        // Ignore everything until the last three characters are '-', '-' and '>'
        if (buffer === "--" && char === ">") {
          mode = MODE_TEXT;
          buffer = "";
        } else {
          buffer = char + buffer[0];
        }
      } else if (quote) {
        if (char === quote) {
          quote = "";
          if (mode >= MODE_PROP_SET) {
            commit();
            mode = MODE_WHITESPACE;
          }
        } else {
          buffer += char;
        }
      } else if (char === '"' || char === "'") {
        if (mode === MODE_WHITESPACE) quotedName = true;
        if (mode >= MODE_PROP_SET) valueStarted = true;
        if (process.env.NODE_ENV !== "production") {
          if (mode === MODE_TAGNAME)
            fail("Invalid tag name; use <${Component}> for dynamic components");
          if (mode === MODE_TAG_END) fail("Expected > after closing tag");
        }
        quote = char;
      } else if (char === ">") {
        endTag();
      } else if (mode === MODE_TAG_END) {
        // Closing names affect diagnostics; only their presence affects Fragment syntax.
        if (char === "/")
          fail(
            "<//> is not supported; use </> for fragments or a named closing tag",
          );
        if (!isWhitespace(char)) hasClosingName = true;
        if (process.env.NODE_ENV !== "production") {
          if (isWhitespace(char)) diagnostic!.nameEnded = hasClosingName;
          else {
            if (
              diagnostic!.nameEnded ||
              diagnostic!.closingName === null ||
              char === "/" ||
              char === "<" ||
              char === "="
            )
              fail("Expected > after closing tag");
            diagnostic!.closingName += char;
          }
        }
      } else if (char === "=") {
        if (mode >= MODE_PROP_SET) {
          buffer += char;
          valueStarted = true;
          continue;
        }
        if (process.env.NODE_ENV !== "production") {
          if (mode === MODE_TAGNAME)
            fail("Invalid tag name; use <${Component}> for dynamic components");
          if (!buffer && !quotedName) fail("Expected an attribute name");
        }
        quotedName = false;
        valueStarted = false;
        mode = MODE_PROP_SET;
        propName = buffer;
        buffer = "";
      } else if (
        char === "/" &&
        (mode < MODE_PROP_SET || statics[i][j + 1] === ">")
      ) {
        closeTag(statics[i][j + 1]);
      } else if (isWhitespace(char)) {
        if (mode === MODE_TAGNAME && !buffer) continue;
        if (mode >= MODE_PROP_SET && !valueStarted) continue;
        if (mode === MODE_WHITESPACE) {
          if (buffer || quotedName) {
            pendingProp = buffer;
            pendingQuotedName = quotedName;
            buffer = "";
            quotedName = false;
          }
          continue;
        }
        // <a disabled>
        commit();
        mode = MODE_WHITESPACE;
      } else {
        if (process.env.NODE_ENV !== "production") {
          if (mode === MODE_TAGNAME && char === "<")
            fail("Invalid tag name; use <${Component}> for dynamic components");
          if (
            mode === MODE_TAGNAME &&
            buffer[0] === "!" &&
            buffer + char !== "!-" &&
            buffer + char !== "!--"
          ) {
            fail("Only <!-- ... --> comments are supported");
          }
          if (mode === MODE_WHITESPACE && char === "<")
            fail("Unexpected < inside opening tag");
          if (mode >= MODE_PROP_SET) {
            if (char === "{" && !valueStarted)
              fail(
                "JSX-style attribute value; use ${...} instead of {...}, or quote a literal value",
              );
            if (char === "<")
              fail("Unexpected < in attribute value; quote it or use ${...}");
          }
        }
        if (mode >= MODE_PROP_SET) valueStarted = true;
        buffer += char;
      }

      if (mode === MODE_TAGNAME && buffer === "!--") {
        if (process.env.NODE_ENV !== "production") diagnostic!.openTags.pop();
        mode = MODE_COMMENT;
        current = current[0] as BuildFrame;
      }
    }
  }
  if (process.env.NODE_ENV !== "production") {
    i = statics.length - 1;
    if (quote)
      fail(
        mode === MODE_WHITESPACE
          ? "Unterminated quoted attribute name"
          : "Unterminated quoted attribute value",
      );
    if (mode === MODE_COMMENT) fail("Unterminated HTML comment");
    if (mode === MODE_TAG_END) fail("Expected > after closing tag");
    if (mode !== MODE_TEXT) fail("Unterminated opening tag");
    if (diagnostic!.openTags.length)
      fail(
        `Missing closing tag for <${diagnostic!.openTags[diagnostic!.openTags.length - 1] ?? "${...}"}>`,
      );
  }
  commit();

  return current as OperationList;
};

/**
 * Compiles cooked template strings into reusable instructions without rendering.
 * Interpolation values are not captured; only their positions are recorded.
 * Supply `{ Fragment }` as `this` when using shorthand fragments (`<></>`).
 * Development syntax errors include the template-part number and character offset.
 */
export const build: Build = _build;
