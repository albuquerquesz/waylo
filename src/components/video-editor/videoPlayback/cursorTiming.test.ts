import { describe, expect, it } from "vitest";
import {
	CURSOR_RENDER_LOOKBACK_MS,
	clampCursorSpringValue,
	getCursorRenderTimeMs,
} from "./cursorTiming";

describe("cursor render timing", () => {
	it("uses a small safety margin without making the cursor visibly late", () => {
		expect(CURSOR_RENDER_LOOKBACK_MS).toBe(4);
		expect(getCursorRenderTimeMs(1_000)).toBe(996);
	});

	it("does not produce a negative time at the start of the video", () => {
		expect(getCursorRenderTimeMs(0)).toBe(0);
		expect(getCursorRenderTimeMs(3)).toBe(0);
	});

	it("normalizes non-finite times to the start of the video", () => {
		expect(getCursorRenderTimeMs(Number.NaN)).toBe(0);
		expect(getCursorRenderTimeMs(Number.POSITIVE_INFINITY)).toBe(0);
	});
});

describe("cursor spring bounds", () => {
	it("prevents a spring from passing a forward target", () => {
		expect(clampCursorSpringValue(0.9, 0.4, 0.8)).toBe(0.8);
	});

	it("prevents a spring from passing a backward target", () => {
		expect(clampCursorSpringValue(0.1, 0.6, 0.2)).toBe(0.2);
	});

	it("preserves values that remain between the current position and target", () => {
		expect(clampCursorSpringValue(0.65, 0.4, 0.8)).toBe(0.65);
	});
});
