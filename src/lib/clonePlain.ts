/**
 * Deep clone for plain JSON like data (objects, arrays, primitives).
 *
 * Unlike `structuredClone`, strings are shared by reference instead of being
 * serialized and copied. Editor state carries large image data URLs inside
 * annotations; with up to 100 undo snapshots, copying them each time multiplies
 * their memory. Strings are immutable, so sharing them is safe.
 *
 * Anything that is not a plain object or array (Date, Map, typed arrays, class
 * instances...) falls back to `structuredClone` for that sub tree.
 */
export function clonePlain<T>(value: T): T {
	return cloneNode(value) as T;
}

function isPlainObject(value: object): boolean {
	const proto = Object.getPrototypeOf(value);
	return proto === Object.prototype || proto === null;
}

function cloneNode(value: unknown): unknown {
	if (value === null || typeof value !== "object") {
		return value;
	}
	if (Array.isArray(value)) {
		const out = new Array(value.length);
		for (let i = 0; i < value.length; i++) {
			out[i] = cloneNode(value[i]);
		}
		return out;
	}
	if (!isPlainObject(value)) {
		return globalThis.structuredClone(value);
	}
	const out: Record<string, unknown> = {};
	for (const key of Object.keys(value)) {
		out[key] = cloneNode((value as Record<string, unknown>)[key]);
	}
	return out;
}
