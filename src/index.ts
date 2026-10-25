/**
 * Copyright 2018 Google Inc. All Rights Reserved.
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *     http://www.apache.org/licenses/LICENSE-2.0
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { MINI } from './constants.ts';
import { build, evaluate } from './build.ts';
import type { Htm, Hyperscript, OperationList, TemplateResult } from './build.ts';

export type { Htm, Hyperscript, Props, TemplateResult, TemplateTag } from './build.ts';

const CACHES = new WeakMap<Hyperscript, WeakMap<readonly string[], OperationList>>();

const regular = function<HResult, Values extends readonly unknown[]>(this: Hyperscript<HResult>, statics: readonly string[], ..._values: Values): TemplateResult<HResult, Values[number]> {
	let cache = CACHES.get(this);
	if (!cache) {
		cache = new WeakMap();
		CACHES.set(this, cache);
	}
	let built = cache.get(statics);
	if (!built) {
		// Only the non-MINI entry invokes this compiler path.
		built = (build as (statics: readonly string[]) => OperationList)(statics);
		cache.set(statics, built);
	}
	const result = evaluate(this, built, arguments, []);
	return result.length > 1 ? result : result[0];
};

const htm: Htm = MINI ? build as Htm : regular;

export default htm;
