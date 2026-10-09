import { describe, expect, it } from "vitest";
import {
	DEFAULT_CURSOR_CONFIG,
	interpolateCursorPosition,
	SmoothedCursorState,
} from "./cursorRenderer";

describe("faithful cursor motion", () => {
	it("follows interpolated positions immediately, including seek and resume", () => {
		const samples = [
			{ timeMs: 0, cx: 0.1, cy: 0.2 },
			{ timeMs: 1000, cx: 0.9, cy: 0.8 },
		];
		const preview = new SmoothedCursorState(DEFAULT_CURSOR_CONFIG);
		const exported = new SmoothedCursorState(DEFAULT_CURSOR_CONFIG);
		for (const timeMs of [0, 250, 700, 100, 100, 500, 1000]) {
			const target = interpolateCursorPosition(samples, timeMs)!;
			const fraction = timeMs / 1000;
			expect(target.cx).toBeCloseTo(0.1 + 0.8 * fraction);
			expect(target.cy).toBeCloseTo(0.2 + 0.6 * fraction);
			preview.update(target.cx, target.cy, timeMs);
			exported.update(target.cx, target.cy, timeMs);
			expect([preview.x, preview.y]).toEqual([target.cx, target.cy]);
			expect([preview.x, preview.y]).toEqual([exported.x, exported.y]);
		}
	});
});
