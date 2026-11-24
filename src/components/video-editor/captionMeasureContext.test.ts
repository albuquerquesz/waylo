import { beforeEach, describe, expect, it, vi } from "vitest";
import {
	getCaptionMeasureContext,
	resetCaptionMeasureContextForTests,
} from "./captionMeasureContext";

describe("getCaptionMeasureContext", () => {
	beforeEach(() => resetCaptionMeasureContextForTests());

	it("creates the context once and reuses it", () => {
		const context = { font: "", measureText: vi.fn() };
		const create = vi.fn(() => context);

		expect(getCaptionMeasureContext(create)).toBe(context);
		expect(getCaptionMeasureContext(create)).toBe(context);
		expect(create).toHaveBeenCalledTimes(1);
	});

	it("retries when the canvas context was unavailable", () => {
		const context = { font: "", measureText: vi.fn() };
		const create = vi.fn().mockReturnValueOnce(null).mockReturnValueOnce(context);

		expect(getCaptionMeasureContext(create)).toBeNull();
		expect(getCaptionMeasureContext(create)).toBe(context);
		expect(create).toHaveBeenCalledTimes(2);
	});
});
