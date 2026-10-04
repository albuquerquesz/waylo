import { describe, expect, it } from "vitest";
import { screenshotExportSize } from "./screenshotExport";

describe("screenshotExportSize", () => {
	it("reduces the complete composition proportionally", () => {
		expect(screenshotExportSize({ width: 2560, height: 1664 }, 1920)).toEqual({
			width: 1920,
			height: 1248,
		});
		expect(screenshotExportSize({ width: 3494, height: 2335 }, 1920)).toEqual({
			width: 1920,
			height: 1283,
		});
	});
	it("preserves original defaults and never enlarges smaller captures", () => {
		const large = { width: 3494, height: 2335 };
		expect(screenshotExportSize(large, undefined)).toBe(large);
		expect(screenshotExportSize(large, null)).toBe(large);
		const small = { width: 500, height: 900 };
		expect(screenshotExportSize(small, 1920)).toBe(small);
	});
});
