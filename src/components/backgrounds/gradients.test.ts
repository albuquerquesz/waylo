import { afterEach, describe, expect, it } from "vitest";
import {
	BUILT_IN_GRADIENTS,
	CUSTOM_GRADIENTS_KEY,
	gradientToCss,
	loadCustomGradients,
	normalizeCustomGradients,
	normalizeGradientAngle,
	parseGradient,
	saveCustomGradients,
} from "./gradients";

function stubAppSettings(initialValues: Record<string, unknown> = {}) {
	const store = new Map(Object.entries(initialValues));
	Object.defineProperty(globalThis, "wayloAPI", {
		configurable: true,
		value: {
			getAppSetting: (key: string) => (store.has(key) ? store.get(key) : null),
			setAppSetting: (key: string, value: unknown) => {
				store.set(key, value);
				return true;
			},
		} as Pick<Window["wayloAPI"], "getAppSetting" | "setAppSetting">,
	});
	return store;
}

describe("gradients", () => {
	afterEach(() => {
		Reflect.deleteProperty(globalThis, "wayloAPI");
	});

	it("ships a valid built-in catalog", () => {
		expect(BUILT_IN_GRADIENTS.length).toBeGreaterThan(0);
		expect(normalizeCustomGradients(BUILT_IN_GRADIENTS)).toHaveLength(
			BUILT_IN_GRADIENTS.length,
		);
	});

	it("wraps angles into 0-359", () => {
		expect(normalizeGradientAngle(360)).toBe(0);
		expect(normalizeGradientAngle(-45)).toBe(315);
		expect(normalizeGradientAngle(Number.NaN)).toBe(0);
	});

	it("drops invalid entries, lowercases colors and dedupes by id", () => {
		expect(
			normalizeCustomGradients([
				{ id: "a", from: "#FF0000", to: "#00ff00", angle: 400 },
				{ id: "a", from: "#000000", to: "#ffffff", angle: 0 },
				{ id: "b", from: "red", to: "#00ff00", angle: 0 },
				{ id: "c", from: "#000000", to: "#ffffff" },
				null,
				"nope",
			]),
		).toEqual([{ id: "a", from: "#ff0000", to: "#00ff00", angle: 40 }]);
		expect(normalizeCustomGradients("nope")).toEqual([]);
	});

	it("persists custom gradients through app settings", () => {
		const store = stubAppSettings();
		expect(loadCustomGradients()).toEqual([]);

		saveCustomGradients([{ id: "mine", from: "#111111", to: "#eeeeee", angle: 90 }]);

		expect(store.get(CUSTOM_GRADIENTS_KEY)).toEqual([
			{ id: "mine", from: "#111111", to: "#eeeeee", angle: 90 },
		]);
		expect(loadCustomGradients()).toEqual([
			{ id: "mine", from: "#111111", to: "#eeeeee", angle: 90 },
		]);
	});
});

describe("parseGradient", () => {
	it("reads back what gradientToCss writes", () => {
		for (const { from, to, angle } of BUILT_IN_GRADIENTS) {
			expect(parseGradient(gradientToCss({ from, to, angle }))).toEqual({ from, to, angle });
		}
	});

	it("accepts explicit ends and rejects richer gradients", () => {
		expect(parseGradient("linear-gradient(109.6deg, #F635A6 0%, #36D860 100%)")?.angle).toBe(
			110,
		);
		for (const css of [
			"linear-gradient(90deg, #000000, #111111, #222222)",
			"linear-gradient(90deg, #000000 20%, #111111 100%)",
			"radial-gradient(circle, #000000, #111111)",
			"#123456",
		]) {
			expect(parseGradient(css)).toBeNull();
		}
	});
});
