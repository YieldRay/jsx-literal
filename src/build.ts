import { DEBUG, MINI } from './constants.ts';

export type Props = Record<string, any>;
export type Hyperscript<HResult = any> = (type: any, props: Props | null, ...children: any[]) => HResult;

export interface HtmOptions {
	Fragment?: any;
}

export interface RenderContext extends HtmOptions {
	h: Hyperscript;
}

// Template strings are not statically parsed, so any interpolation may be a root.
export type TemplateResult<HResult, Value = never> =
	| HResult | string | Value | undefined
	| (HResult | string | Value)[];

export interface TemplateTag<HResult> {
	<Values extends readonly unknown[]>(strings: readonly string[], ...values: Values): TemplateResult<HResult, Values[number]>;
}

export interface Htm {
	<HResult, Values extends readonly unknown[]>(this: Hyperscript<HResult>, strings: readonly string[], ...values: Values): TemplateResult<HResult, Values[number]>;
	bind<HResult>(h: Hyperscript<HResult>, options?: HtmOptions): TemplateTag<HResult>;
}

export const bind = function<HResult>(this: Htm, h: Hyperscript<HResult>, options?: HtmOptions): TemplateTag<HResult> {
	// Snapshot options and keep each configured binding's static nodes isolated.
	const context = options === undefined ? h : { h, Fragment: options.Fragment };
	return Function.prototype.bind.call(this, context) as TemplateTag<HResult>;
};

export type Build<IsMini extends boolean> = IsMini extends true
	? Htm
	: (this: HtmOptions | void, strings: readonly string[], ...values: unknown[]) => OperationList;

// Packed instructions mix opcodes, field indexes, literal values and nested lists.
export type OperationList = [number, ...any[]];
type BuildFrame = [number | BuildFrame, ...any[]];

export interface TreeNode<Field = unknown> {
	tag: string | Field;
	props: (Field | Record<string, (string | boolean | Field)[]>)[];
	children: (string | Field | TreeNode<Field>)[];
}

const MODE_SLASH = 0;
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

const setProp = (props: Props, name: PropertyKey, value: any): Props => {
	// Keep ordinary props objects without invoking Object.prototype.__proto__.
	if (name === '__proto__') {
		Object.defineProperty(props, name, { value, writable: true, enumerable: true, configurable: true });
	}
	else props[name as keyof Props] = value;
	return props;
};

const assignProps = (props: Props, source: unknown): Props => {
	if (source != null) {
		const object = Object(source);
		for (const key of Reflect.ownKeys(object)) {
			if (Object.prototype.propertyIsEnumerable.call(object, key)) setProp(props, key, object[key]);
		}
	}
	return props;
};

// Turn a result of a build(...) call into a tree that is more
// convenient to analyze and transform (e.g. Babel plugins).
// For example:
// 	treeify(
//		build`<div href="1${a}" ...${b}><${x} /></div>`,
//		[X, Y, Z]
//	)
// returns:
// 	{
// 		tag: 'div',
//		props: [ { href: ["1", X] }, Y ],
// 		children: [ { tag: Z, props: [], children: [] } ]
// 	}
export const treeify = <Field>(built: OperationList, fields: readonly Field[]) => {
	const _treeify = (built: OperationList): TreeNode<Field> => {
		let tag: string | Field = '';
		let currentProps: Record<string, (string | boolean | Field)[]> | null = null;
		const props: TreeNode<Field>['props'] = [];
		const children: TreeNode<Field>['children'] = [];

		for (let i = 1; i < built.length; i++) {
			const type = built[i++];
			const value = built[i] ? fields[built[i++]-1] : built[++i];

			if (type === TAG_SET) {
				tag = value;
			}
			else if (type === PROPS_ASSIGN) {
				props.push(value);
				currentProps = null;
			}
			else if (type === PROP_SET) {
				if (!currentProps) {
					currentProps = Object.create(null) as Record<string, (string | boolean | Field)[]>;
					props.push(currentProps);
				}
				currentProps[built[++i]] = [value];
			}
			else if (type === PROP_APPEND) {
				currentProps![built[++i]].push(value);
			}
			else if (type === CHILD_RECURSE) {
				children.push(_treeify(value));
			}
			else if (type === CHILD_APPEND) {
				children.push(value);
			}
		}

		return { tag, props, children };
	};
	const { children } = _treeify(built);
	return children.length > 1 ? children : children[0];
};

export const evaluate = <HResult>(h: Hyperscript<HResult>, built: OperationList, fields: ArrayLike<any>, args: any[]): any[] => {
	let tmp: HResult;

	// `build()` used the first element of the operation list as
	// temporary workspace. Now that `build()` is done we can use
	// that space to track whether the current element is "dynamic"
	// (i.e. it or any of its descendants depend on dynamic values).
	built[0] = 0;

	for (let i = 1; i < built.length; i++) {
		const type = built[i++];

		// Set `built[0]`'s appropriate bits if this element depends on a dynamic value.
		const value = built[i] ? ((built[0] |= type ? 1 : 2), fields[built[i++]]) : built[++i];

		if (type === TAG_SET) {
			args[0] = value;
		}
		else if (type === PROPS_ASSIGN) {
			args[1] = assignProps(args[1] || {}, value);
		}
		else if (type === PROP_SET) {
			args[1] = setProp(args[1] || {}, built[++i], value);
		}
		else if (type === PROP_APPEND) {
			args[1][built[++i]] += (value + '');
		}
		else if (type) { // type === CHILD_RECURSE
			// Set the operation list (including the staticness bits) as
			// `this` for the `h` call.
			tmp = h.apply(value, evaluate(h, value, fields, ['', null]) as Parameters<Hyperscript<HResult>>);
			args.push(tmp);

			if (value[0]) {
				// Set the 2nd lowest bit it the child element is dynamic.
				built[0] |= 2;
			}
			else {
				// Rewrite the operation list in-place if the child element is static.
				// The currently evaluated piece `CHILD_RECURSE, 0, [...]` becomes
				// `CHILD_APPEND, 0, tmp`.
				// Essentially the operation list gets optimized for potential future
				// re-evaluations.
				built[i-2] = CHILD_APPEND;
				built[i] = tmp;
			}
		}
		else { // type === CHILD_APPEND
			args.push(value);
		}
	}

	return args;
};

const _build = function(this: Hyperscript | HtmOptions | RenderContext | void, statics: readonly string[], ..._values: unknown[]): unknown {
	const fields = arguments;
	const h = typeof this === 'function' ? this : (this as RenderContext | undefined)?.h;
	const Fragment = typeof this === 'object' && this !== null ? this.Fragment : undefined;

	let mode = MODE_TEXT;
	let buffer = '';
	let quote = '';
	let current: BuildFrame = [0];
	let char: string, propName = '';
	let i = 0, j = 0;
	// Diagnostic state augments the parser; MINI never enables these checks.
	const openTags: (string | null)[] | undefined = DEBUG && !MINI ? [] : undefined;
	let boundary = '';
	let closing = false;
	let closingName: string | null = '';
	let expectedName: string | null = null;
	let nameEnded = false;
	let quotedName = false;
	let valueStarted = false;
	let pendingProp: string | null = null;
	let pendingQuotedName = false;
	const fragmentFrames = new WeakSet<BuildFrame>();
	let closingFragment = false;
	let hasClosingName = false;
	const fail = (message: string): never => {
		throw new SyntaxError(`HTM: ${message} (template part ${i + 1}, offset ${j + 1})`);
	};

	if (DEBUG && !MINI) {
		if (!statics.length) fail('A template must contain at least one static part');
		// Invalid escapes in tagged literals produce undefined cooked strings.
		for (; i < statics.length; i++) {
			if (typeof statics[i] !== 'string') fail('Template static parts must be strings; check for invalid escape sequences');
		}
	}

	const commit = (field = 0) => {
		if (mode === MODE_WHITESPACE) {
			if (DEBUG && !MINI && quotedName && !buffer && !field) fail('Expected an attribute name');
			quotedName = false;
		}
		if (mode === MODE_TEXT && (field || (buffer = buffer.replace(/^\s*\n\s*|\s*\n\s*$/g,'')))) {
			if (MINI) {
				current.push(field ? fields[field] : buffer);
			}
			else {
				current.push(CHILD_APPEND, field, buffer);
			}
		}
		else if (mode === MODE_TAGNAME && (field || buffer)) {
			if (DEBUG && !MINI) {
				if (buffer[0] === '!') fail('Only <!-- ... --> comments are supported');
				if (field && buffer) fail('Dynamic tag names must use a single ${...} expression');
				openTags![openTags!.length - 1] = field ? null : buffer;
				if (field) boundary = 'tag';
			}
			if (MINI) {
				current[1] = field ? fields[field] : buffer;
			}
			else {
				current.push(TAG_SET, field, buffer);
			}
			mode = MODE_WHITESPACE;
		}
		else if (mode === MODE_WHITESPACE && buffer === '...' && field) {
			if (DEBUG && !MINI) boundary = 'spread';
			if (MINI) {
				current[2] = assignProps(current[2] || {}, fields[field]);
			}
			else {
				current.push(PROPS_ASSIGN, field, 0);
			}
		}
		else if (mode === MODE_WHITESPACE && buffer && !field) {
			if (MINI) {
				current[2] = setProp(current[2] || {}, buffer, true);
			}
			else {
				current.push(PROP_SET, 0, true, buffer);
			}
		}
		else if (mode >= MODE_PROP_SET) {
			if (MINI) {
				if (mode === MODE_PROP_SET) {
					current[2] = setProp(current[2] || {}, propName, field ? buffer ? (buffer + fields[field]) : fields[field] : buffer);
					mode = MODE_PROP_APPEND;
				}
				else if (field || buffer) {
					current[2][propName] += field ? buffer + fields[field] : buffer;
				}
			}
			else {
				if (buffer || (!field && mode === MODE_PROP_SET)) {
					current.push(mode, 0, buffer, propName);
					mode = MODE_PROP_APPEND;
				}
				if (field) {
					current.push(mode, field, 0, propName);
					mode = MODE_PROP_APPEND;
				}
			}
		}

		buffer = '';
	};

	for (i=0; i<statics.length; i++) {
		j = 0;
		if (i && mode !== MODE_COMMENT) {
			if (pendingProp !== null) {
				buffer = pendingProp;
				quotedName = pendingQuotedName;
				pendingProp = null;
				commit();
			}
			if (mode === MODE_SLASH) hasClosingName = true;
			if (mode >= MODE_PROP_SET) valueStarted = true;
			if (DEBUG && !MINI) {
				if (boundary === 'tag') fail('Dynamic tag names must use a single ${...} expression');
				if (boundary === 'spread') fail('Expected whitespace after ...${props}');
				if (mode === MODE_WHITESPACE && (quote || buffer !== '...')) {
					fail('Dynamic attribute names are not supported; use ...${props}');
				}
				if (mode === MODE_SLASH) {
					if (!closing || nameEnded || closingName !== '') fail('Expected > after closing tag');
					closingName = null;
					boundary = 'closing';
				}
			}
			if (mode === MODE_TEXT) {
				commit();
			}
			commit(i);
		}

		for (j=0; j<statics[i].length;j++) {
			char = statics[i][j];
			// Defer boolean props until whitespace is followed by something other than =.
			if (pendingProp !== null) {
				if (char === ' ' || char === '\t' || char === '\n' || char === '\r') continue;
				buffer = pendingProp;
				quotedName = pendingQuotedName;
				pendingProp = null;
				if (char !== '=') commit();
			}
			if (DEBUG && !MINI && boundary) {
				if (char !== ' ' && char !== '\t' && char !== '\n' && char !== '\r' && char !== '/' && char !== '>') {
					fail(boundary === 'spread' ? 'Expected whitespace after ...${props}'
						: boundary === 'tag' ? 'Dynamic tag names must use a single ${...} expression' : 'Expected > after closing tag');
				}
				boundary = '';
			}

			if (mode === MODE_TEXT) {
				if (char === '<') {
					// commit buffer
					commit();
					if (DEBUG && !MINI) openTags!.push('');
					if (MINI) {
						current = [current, '', null];
					}
					else {
						current = [current];
					}
					mode = MODE_TAGNAME;
				}
				else {
					buffer += char;
				}
			}
			else if (mode === MODE_COMMENT) {
				// Ignore everything until the last three characters are '-', '-' and '>'
				if (buffer === '--' && char === '>') {
					mode = MODE_TEXT;
					buffer = '';
				}
				else {
					buffer = char + buffer[0];
				}
			}
			else if (quote) {
				if (char === quote) {
					quote = '';
				}
				else {
					buffer += char;
				}
			}
			else if (char === '"' || char === "'") {
				if (mode === MODE_WHITESPACE) quotedName = true;
				if (mode >= MODE_PROP_SET) valueStarted = true;
				if (DEBUG && !MINI) {
					if (mode === MODE_TAGNAME) fail('Invalid tag name; use <${Component}> for dynamic components');
					if (mode === MODE_SLASH) fail('Expected > after closing tag');
				}
				quote = char;
			}
			else if (char === '>') {
				if (mode === MODE_TAGNAME && !buffer) {
					if (Fragment === undefined) fail('Shorthand fragments require a Fragment option in htm.bind(h, { Fragment })');
					fragmentFrames.add(current);
					if (MINI) current[1] = Fragment;
					else current.push(TAG_SET, 0, Fragment);
				}
				if (mode === MODE_SLASH && closing) {
					if (closingFragment !== !hasClosingName) fail('Shorthand Fragment tags must close with </>; other tags require a closing name');
				}
				if (DEBUG && !MINI) {
					if (mode >= MODE_PROP_SET && !valueStarted) fail('Expected an attribute value after =');
					if (mode === MODE_SLASH && closing && closingName && expectedName && closingName !== expectedName) {
						fail(`Mismatched closing tag </${closingName}>; expected </${expectedName}>`);
					}
				}
				commit();
				mode = MODE_TEXT;
			}
			else if (!mode) {
				// Ignore everything until the tag ends
				if (char === '/') fail('<//> is not supported; use </> for fragments or a named closing tag');
				if (char !== ' ' && char !== '\t' && char !== '\n' && char !== '\r') hasClosingName = true;
				if (DEBUG && !MINI) {
					if (!closing) fail('Expected /> for a self-closing tag');
					if (char === ' ' || char === '\t' || char === '\n' || char === '\r') nameEnded = hasClosingName;
					else {
						if (nameEnded || closingName === null || char === '/' || char === '<' || char === '=') fail('Expected > after closing tag');
						closingName += char;
					}
				}
			}
			else if (char === '=') {
				if (mode >= MODE_PROP_SET) {
					buffer += char;
					valueStarted = true;
					continue;
				}
				if (DEBUG && !MINI) {
					if (mode === MODE_TAGNAME) fail('Invalid tag name; use <${Component}> for dynamic components');
				}
				quotedName = false;
				valueStarted = false;
				mode = MODE_PROP_SET;
				propName = buffer;
				buffer = '';
			}
			else if (char === '/' && (mode < MODE_PROP_SET || statics[i][j+1] === '>')) {
				closing = mode === MODE_TAGNAME && !buffer;
				if (closing) {
					if (statics[i][j+1] === '/') fail('<//> is not supported; use </> for fragments or a named closing tag');
					closingFragment = fragmentFrames.has(current[0] as BuildFrame);
					hasClosingName = false;
				}
				if (DEBUG && !MINI) {
					if (closing) {
						openTags!.pop(); // Discard the closing tag's provisional frame.
						if (!openTags!.length) fail('Unexpected closing tag');
						expectedName = openTags!.pop()!;
						closingName = '';
						nameEnded = false;
					}
					else {
						if (statics[i][j+1] === '/' || statics[i][j+1] === '*') fail('JS-style comments are not supported inside tags');
						if (statics[i][j+1] !== '>') fail('Expected /> for a self-closing tag');
						if (mode >= MODE_PROP_SET && !valueStarted) fail('Expected an attribute value after =');
					}
				}
				commit();
				if (DEBUG && !MINI && !closing) openTags!.pop();
				if (mode === MODE_TAGNAME) {
					current = current[0] as BuildFrame;
				}
				const element = current;
				if (MINI) {
					(current = current[0] as BuildFrame).push(h!.apply(null, element.slice(1) as Parameters<Hyperscript>));
				}
				else {
					(current = current[0] as BuildFrame).push(CHILD_RECURSE, 0, element);
				}
				mode = MODE_SLASH;
			}
			else if (char === ' ' || char === '\t' || char === '\n' || char === '\r') {
				if (mode === MODE_TAGNAME && !buffer) continue;
				if (mode >= MODE_PROP_SET && !valueStarted) continue;
				if (mode === MODE_WHITESPACE) {
					if (buffer || quotedName) {
						pendingProp = buffer;
						pendingQuotedName = quotedName;
						buffer = '';
						quotedName = false;
					}
					continue;
				}
				// <a disabled>
				commit();
				mode = MODE_WHITESPACE;
			}
			else {
				if (DEBUG && !MINI) {
					if (mode === MODE_TAGNAME && char === '<') fail('Invalid tag name; use <${Component}> for dynamic components');
					if (mode === MODE_TAGNAME && buffer[0] === '!' && buffer + char !== '!-' && buffer + char !== '!--') {
						fail('Only <!-- ... --> comments are supported');
					}
					if (mode === MODE_WHITESPACE && char === '<') fail('Unexpected < inside opening tag');
					if (mode >= MODE_PROP_SET) {
						if (char === '{' && !valueStarted) fail('JSX-style attribute value; use ${...} instead of {...}, or quote a literal value');
						if (char === '<') fail('Unexpected < in attribute value; quote it or use ${...}');
					}
				}
				if (mode >= MODE_PROP_SET) valueStarted = true;
				buffer += char;
			}

			if (mode === MODE_TAGNAME && buffer === '!--') {
				if (DEBUG && !MINI) openTags!.pop();
				mode = MODE_COMMENT;
				current = current[0] as BuildFrame;
			}
		}
	}
	if (DEBUG && !MINI) {
		i = statics.length - 1;
		if (quote) fail(mode === MODE_WHITESPACE ? 'Unterminated quoted attribute name' : 'Unterminated quoted attribute value');
		if (mode === MODE_COMMENT) fail('Unterminated HTML comment');
		if (mode === MODE_SLASH) fail(closing ? 'Expected > after closing tag' : 'Expected /> for a self-closing tag');
		if (mode !== MODE_TEXT) fail('Unterminated opening tag');
		if (openTags!.length) fail(`Missing closing tag for <${openTags![openTags!.length - 1] ?? '${...}'}>`);
	}
	commit();

	if (MINI) {
		return current.length > 2 ? current.slice(1) : current[1];
	}
	return current as OperationList;
};

// The flag selects both the runtime representation and the public signature.
export const build = _build as Build<typeof MINI>;
if (MINI) (build as Htm).bind = bind;
