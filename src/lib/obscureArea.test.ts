import { describe, expect, it } from "vitest";
import { COVER_COLOR, getCoverColor, obscureArea } from "./obscureArea";

const AREA = { x: 10.6, y: 20.2, width: 30.5, height: 5 };

/** A context that only knows how to fill: reading or copying what is below would throw. */
function paint(color?: string) {
	const fills: unknown[] = [];
	const context = {
		fillStyle: "",
		globalAlpha: 0.3,
		save: () => undefined,
		restore: () => undefined,
		fillRect(...area: number[]) {
			fills.push([this.fillStyle, this.globalAlpha, ...area]);
		},
	};
	obscureArea(context as unknown as CanvasRenderingContext2D, AREA, color);
	return fills;
}

describe("obscureArea", () => {
	it("fills every pixel the area touches with an opaque color", () => {
		expect(COVER_COLOR).toMatch(/^#[0-9a-f]{6}$/);
		expect(paint()[0]).toEqual([COVER_COLOR, 1, 10, 20, 32, 6]);
	});

	it("keeps the solid base under a chosen color, which may be translucent", () => {
		expect(paint("rgba(255, 0, 0, 0.1)")).toEqual([
			[COVER_COLOR, 1, 10, 20, 32, 6],
			["rgba(255, 0, 0, 0.1)", 1, 10, 20, 32, 6],
		]);
	});

	it("never turns into a hole", () => {
		for (const color of [undefined, "", "transparent"]) {
			expect(getCoverColor(color)).toBe(COVER_COLOR);
		}
		expect(getCoverColor("#ffffff")).toBe("#ffffff");
	});
});
