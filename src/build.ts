import { DEBUG, MINI } from './constants.ts';

export type Props = Record<string, any>;
export type Hyperscript<HResult = any> = (type: any, props: Props | null, ...children: any[]) => HResult;

// Template strings are not statically parsed, so any interpolation may be a root.
export type TemplateResult<HResult, Value = never> =
	| HResult | string | Value | undefined
	| (HResult | string | Value)[];

export interface TemplateTag<HResult> {
	<Values extends readonly unknown[]>(strings: readonly string[], ...values: Values): TemplateResult<HResult, Values[number]>;
}

export interface Htm {
	<HResult, Values extends readonly unknown[]>(this: Hyperscript<HResult>, strings: readonly string[], ...values: Values): TemplateResult<HResult, Values[number]>;
	bind<HResult>(h: Hyperscript<HResult>): TemplateTag<HResult>;
}

export type Build<IsMini extends boolean> = IsMini extends true
	? Htm
	: (this: void, strings: readonly string[], ...values: unknown[]) => OperationList;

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

// Validate before parsing so a bad MINI template cannot invoke h() partially.
const validate = (statics: readonly string[]): void => {
	let part = 0;
	let offset = 0;
	const openTags: (string | null)[] = [];
	const peek = (ahead = 0): string | null | undefined => {
		if (offset + ahead < statics[part].length) return statics[part][offset + ahead];
		return part < statics.length - 1 ? null : undefined;
	};
	const advance = () => {
		if (peek() === null) {
			part++;
			offset = 0;
		}
		else offset++;
	};
	const fail = (message: string): never => {
		throw new SyntaxError(`HTM: ${message} (template part ${part + 1}, offset ${offset + 1})`);
	};
	const whitespace = (char: string | null | undefined) => char === ' ' || char === '\t' || char === '\n' || char === '\r';
	const skipWhitespace = () => { while (whitespace(peek())) advance(); };
	const tagEnd = (char: string | null | undefined) => char === undefined || whitespace(char) || char === '/' || char === '>';
	const readTag = (): string | null => {
		if (peek() === null) {
			advance();
			if (!tagEnd(peek())) fail('Dynamic tag names must use a single ${...} expression');
			return null;
		}
		let name = '';
		while (!tagEnd(peek())) {
			const char = peek();
			if (char === null || char === '<' || char === '=' || char === '"' || char === "'") {
				fail('Invalid tag name; use <${Component}> for dynamic components');
			}
			name += char;
			advance();
		}
		return name;
	};

	if (!statics.length) fail('A template must contain at least one static part');

	while (peek() !== undefined) {
		if (peek() !== '<') {
			advance();
			continue;
		}
		advance();
		if (peek() === '!') {
			advance();
			if (peek() !== '-') fail('Only <!-- ... --> comments are supported');
			advance();
			if (peek() !== '-') fail('Only <!-- ... --> comments are supported');
			advance();
			let tail = '';
			while (!(tail === '--' && peek() === '>')) {
				if (peek() === undefined) fail('Unterminated HTML comment');
				if (peek() !== null) tail = (tail + peek()).slice(-2);
				advance();
			}
			advance();
			continue;
		}

		const closing = peek() === '/';
		if (closing) advance();
		const name = readTag();
		if (closing) {
			// </> and <//> close the last element without naming it.
			if (name === '' && peek() === '/') advance();
			skipWhitespace();
			if (peek() !== '>') fail('Expected > after closing tag');
			if (!openTags.length) fail('Unexpected closing tag');
			const expected = openTags.pop();
			if (name && expected && name !== expected) fail(`Mismatched closing tag </${name}>; expected </${expected}>`);
			advance();
			continue;
		}

		let selfClosing = false;
		while (true) {
			skipWhitespace();
			const char = peek();
			if (char === undefined) fail('Unterminated opening tag');
			if (char === '>') {
				advance();
				break;
			}
			if (char === '/') {
				if (peek(1) === '/' || peek(1) === '*') fail('JS-style comments are not supported inside tags');
				advance();
				if (peek() !== '>') fail('Expected /> for a self-closing tag');
				advance();
				selfClosing = true;
				break;
			}

			let prop = '';
			while (!tagEnd(peek()) && peek() !== '=') {
				if (peek() === null) {
					if (prop !== '...') fail('Dynamic attribute names are not supported; use ...${props}');
					advance();
					if (!tagEnd(peek())) fail('Expected whitespace after ...${props}');
					break;
				}
				if (peek() === '<') fail('Unexpected < inside opening tag');
				if (peek() === '"' || peek() === "'") {
					const quote = peek();
					advance();
					while (peek() !== quote) {
						if (peek() === undefined) fail('Unterminated quoted attribute name');
						if (peek() === null) fail('Dynamic attribute names are not supported; use ...${props}');
						prop += peek();
						advance();
					}
					advance();
					continue;
				}
				prop += peek();
				advance();
			}
			if (!prop && peek() !== '=') fail('Expected an attribute name');
			if (peek() !== '=') continue;
			advance();
			if (peek() === '{') fail('JSX-style attribute value; use ${...} instead of {...}, or quote a literal value');
			if (tagEnd(peek()) && !(peek() === '/' && peek(1) !== '>')) fail('Expected an attribute value after =');
			while (peek() !== undefined && !whitespace(peek()) && peek() !== '>' && !(peek() === '/' && peek(1) === '>')) {
				const quote = peek();
				if (quote === '"' || quote === "'") {
					advance();
					while (peek() !== quote) {
						if (peek() === undefined) fail('Unterminated quoted attribute value');
						advance();
					}
				}
				else if (quote === '<') fail('Unexpected < in attribute value; quote it or use ${...}');
				advance();
			}
		}
		if (!selfClosing) openTags.push(name);
	}
	if (openTags.length) fail(`Missing closing tag for <${openTags[openTags.length - 1] ?? '${...}'}>`);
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

const _build = function(this: Hyperscript | void, statics: readonly string[], ..._values: unknown[]): unknown {
	if (DEBUG) validate(statics);
	const fields = arguments;
	const h = this;

	let mode = MODE_TEXT;
	let buffer = '';
	let quote = '';
	let current: BuildFrame = [0];
	let char: string, propName = '';

	const commit = (field = 0) => {
		if (mode === MODE_TEXT && (field || (buffer = buffer.replace(/^\s*\n\s*|\s*\n\s*$/g,'')))) {
			if (MINI) {
				current.push(field ? fields[field] : buffer);
			}
			else {
				current.push(CHILD_APPEND, field, buffer);
			}
		}
		else if (mode === MODE_TAGNAME && (field || buffer)) {
			if (MINI) {
				current[1] = field ? fields[field] : buffer;
			}
			else {
				current.push(TAG_SET, field, buffer);
			}
			mode = MODE_WHITESPACE;
		}
		else if (mode === MODE_WHITESPACE && buffer === '...' && field) {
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

	for (let i=0; i<statics.length; i++) {
		if (i && mode !== MODE_COMMENT) {
			if (mode === MODE_TEXT) {
				commit();
			}
			commit(i);
		}

		for (let j=0; j<statics[i].length;j++) {
			char = statics[i][j];

			if (mode === MODE_TEXT) {
				if (char === '<') {
					// commit buffer
					commit();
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
				quote = char;
			}
			else if (char === '>') {
				commit();
				mode = MODE_TEXT;
			}
			else if (!mode) {
				// Ignore everything until the tag ends
			}
			else if (char === '=') {
				mode = MODE_PROP_SET;
				propName = buffer;
				buffer = '';
			}
			else if (char === '/' && (mode < MODE_PROP_SET || statics[i][j+1] === '>')) {
				commit();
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
				// <a disabled>
				commit();
				mode = MODE_WHITESPACE;
			}
			else {
				buffer += char;
			}

			if (mode === MODE_TAGNAME && buffer === '!--') {
				mode = MODE_COMMENT;
				current = current[0] as BuildFrame;
			}
		}
	}
	commit();

	if (MINI) {
		return current.length > 2 ? current.slice(1) : current[1];
	}
	return current as OperationList;
};

// The flag selects both the runtime representation and the public signature.
export const build = _build as Build<typeof MINI>;
