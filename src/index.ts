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
import type { Hyperscript, OperationList } from './build.ts';

export type { Hyperscript, Props } from './build.ts';

export type TemplateTag<HResult> = (strings: readonly string[], ...values: any[]) => HResult | HResult[];

export interface Htm {
	<HResult>(this: Hyperscript<HResult>, strings: readonly string[], ...values: any[]): HResult | HResult[];
	bind<HResult>(h: Hyperscript<HResult>): TemplateTag<HResult>;
}

const CACHES = new Map<Hyperscript, Map<readonly string[], OperationList>>();

const regular = function<HResult>(this: Hyperscript<HResult>, statics: readonly string[], ..._values: any[]): HResult | HResult[] {
	let cache = CACHES.get(this);
	if (!cache) {
		cache = new Map();
		CACHES.set(this, cache);
	}
	let built = cache.get(statics);
	if (!built) {
		built = build(statics);
		cache.set(statics, built);
	}
	const result = evaluate(this, built, arguments, []);
	return result.length > 1 ? result : result[0];
};

const htm: Htm = MINI ? build as Htm : regular;

export default htm;
