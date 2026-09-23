import { afterEach, describe, expect, it } from "vitest";
import {
	BUILT_IN_GRADIENTS,
	loadCustomGradients,
	normalizeCustomGradients,
	normalizeGradientAngle,
	SCREENSHOT_CUSTOM_GRADIENTS_KEY,
	saveCustomGradients,
} from "./screenshotGradients";

function stubAppSettings(initialValues: Record<string, unknown> = {}) {
	const store = new Map(Object.entries(initialValues));
	Object.defineProperty(globalThis, "electronAPI", {
		configurable: true,
		value: {
			getAppSetting: (key: string) => (store.has(key) ? store.get(key) : null),
			setAppSetting: (key: string, value: unknown) => {
				store.set(key, value);
				return true;
			},
		} as Pick<Window["electronAPI"], "getAppSetting" | "setAppSetting">,
	});
	return store;
}

describe("screenshotGradients", () => {
	afterEach(() => {
		Reflect.deleteProperty(globalThis, "electronAPI");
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

		expect(store.get(SCREENSHOT_CUSTOM_GRADIENTS_KEY)).toEqual([
			{ id: "mine", from: "#111111", to: "#eeeeee", angle: 90 },
		]);
		expect(loadCustomGradients()).toEqual([
			{ id: "mine", from: "#111111", to: "#eeeeee", angle: 90 },
		]);
	});
});
