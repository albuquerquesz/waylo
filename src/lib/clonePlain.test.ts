import { describe, expect, it } from "vitest";
import { clonePlain } from "./clonePlain";

describe("clonePlain", () => {
	it("produces an independent deep copy of plain data", () => {
		const source = { a: 1, list: [{ x: 1 }, { x: 2 }], nested: { s: "t", n: null as null } };
		const copy = clonePlain(source);
		expect(copy).toEqual(source);
		expect(copy).not.toBe(source);
		expect(copy.list).not.toBe(source.list);
		expect(copy.list[0]).not.toBe(source.list[0]);
		copy.list[0].x = 99;
		copy.nested.s = "changed";
		expect(source.list[0].x).toBe(1);
		expect(source.nested.s).toBe("t");
	});

	it("keeps undefined properties and sparse arrays length", () => {
		const copy = clonePlain({ a: undefined, list: [1, undefined, 3] });
		expect("a" in copy).toBe(true);
		expect(copy.list).toEqual([1, undefined, 3]);
	});

	it("falls back to structuredClone for non plain values", () => {
		const date = new Date(1000);
		const typed = new Float32Array([1, 2]);
		const copy = clonePlain({ date, typed, map: new Map([["k", 1]]) });
		expect(copy.date).not.toBe(date);
		expect(copy.date.getTime()).toBe(1000);
		expect(copy.typed).not.toBe(typed);
		expect(Array.from(copy.typed)).toEqual([1, 2]);
		expect(copy.map.get("k")).toBe(1);
	});

	it("shares big strings by reference", () => {
		const big = "data:image/png;base64,".concat("A".repeat(2_000_000));
		const source = { annotations: [{ imageContent: big }] };
		const copy = clonePlain(source);
		// Same string primitive: no second 2 MB payload per history entry.
		expect(copy.annotations[0].imageContent).toBe(big);
		expect(copy.annotations[0]).not.toBe(source.annotations[0]);
	});
});
