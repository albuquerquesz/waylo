import { describe, expect, it } from "vitest";
import type { CursorTelemetryPoint } from "../types";
import { getCursorVisualState } from "./cursorRenderer";

const CLICK_TYPES = new Set(["click", "double-click", "right-click", "middle-click"]);

function bruteForceLatestClick(samples: CursorTelemetryPoint[], timeMs: number) {
	for (let index = samples.length - 1; index >= 0; index -= 1) {
		const sample = samples[index];
		if (sample.timeMs <= timeMs && CLICK_TYPES.has(sample.interactionType ?? "")) {
			return sample;
		}
	}
	return null;
}

function buildSamples(count: number): CursorTelemetryPoint[] {
	let seed = 42;
	const random = () => {
		seed = (seed * 1664525 + 1013904223) % 4294967296;
		return seed / 4294967296;
	};
	const kinds = ["move", "move", "move", "click", "mouseup", "right-click"] as const;
	return Array.from({ length: count }, (_, index) => ({
		timeMs: index * 10,
		cx: random(),
		cy: random(),
		interactionType: kinds[Math.floor(random() * kinds.length)],
	}));
}

describe("getCursorVisualState click lookup", () => {
	const samples = buildSamples(500);

	it("matches a linear scan for every probed time", () => {
		for (const timeMs of [-5, 0, 5, 10, 995, 2500, 4990, 4995, 100000]) {
			const state = getCursorVisualState(samples, timeMs, 350, 600);
			const expected = bruteForceLatestClick(samples, timeMs);
			expect(state.clickSample).toBe(expected);
		}
	});

	it("returns no click for empty telemetry", () => {
		const state = getCursorVisualState([], 100, 350, 600);
		expect(state.clickSample).toBeNull();
		expect(state.clickProgress).toBe(0);
	});

	it("ignores clicks that happen after the requested time", () => {
		const state = getCursorVisualState(
			[
				{ timeMs: 0, cx: 0, cy: 0, interactionType: "move" },
				{ timeMs: 500, cx: 0, cy: 0, interactionType: "click" },
			],
			100,
			350,
			600,
		);
		expect(state.clickSample).toBeNull();
	});
});
