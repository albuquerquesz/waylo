import { describe, expect, it } from "vitest";
import { getCursorHoverScale, getCursorViewportScale } from "./cursorScale";

describe("cursor preview/export scale", () => {
	it("preserves the same cursor-to-video ratio at preview and export sizes", () => {
		const baseCursorHeight = 28 * 2.5;
		const previewWidth = 720;
		const exportWidth = 2940;
		const previewCursorHeight = baseCursorHeight * getCursorViewportScale(previewWidth);
		const exportCursorHeight = baseCursorHeight * getCursorViewportScale(exportWidth);

		expect(previewCursorHeight / previewWidth).toBeCloseTo(exportCursorHeight / exportWidth, 8);
	});
});

it("grows only for pointer telemetry and restores base size on exit", () => {
	expect(["arrow", "pointer", "arrow", "text", undefined].map(getCursorHoverScale)).toEqual([
		1, 1.35, 1, 1, 1,
	]);
});
