import { expect, it, vi } from "vitest";
import { createCssGradient } from "./cssGradient";

function paint(css: string, width = 200, height = 100) {
	const addColorStop = vi.fn();
	const ctx = {
		createLinearGradient: vi.fn((..._line: number[]) => ({ addColorStop })),
		createRadialGradient: vi.fn((..._circle: number[]) => ({ addColorStop })),
	};
	const gradient = createCssGradient(
		ctx as unknown as CanvasRenderingContext2D,
		css,
		width,
		height,
	);
	return {
		gradient,
		line: ctx.createLinearGradient.mock.calls[0]?.map((value) => Math.round(value) + 0),
		circle: ctx.createRadialGradient.mock.calls[0]?.map((value) => Math.round(value)),
		stops: addColorStop.mock.calls,
	};
}

it.each([
	["linear-gradient(90deg, #000000, #ffffff)", [0, 50, 200, 50]],
	["linear-gradient(to right, #000000, #ffffff)", [0, 50, 200, 50]],
	["linear-gradient(to top, #000000, #ffffff)", [100, 100, 100, 0]],
	["linear-gradient(#000000, #ffffff)", [100, 0, 100, 100]],
	["linear-gradient(135deg, #000000, #ffffff)", [25, -25, 175, 125]],
])("follows the CSS direction of %s", (css, line) => {
	expect(paint(css).line).toEqual(line);
});

it("keeps rgba colors and explicit stop positions", () => {
	expect(
		paint(
			"linear-gradient( 111.6deg,  rgba(114,167,232,1) 9.4%, rgba(231, 148, 6, 1) 43.9%, #fff 86.3% )",
		).stops,
	).toEqual([
		[0.094, "rgba(114,167,232,1)"],
		[0.439, "rgba(231, 148, 6, 1)"],
		[0.863, "#fff"],
	]);
});

it("spreads missing positions and clamps the ones past the end", () => {
	expect(paint("linear-gradient(0deg, red, lime, blue)").stops.map(([at]) => at)).toEqual([
		0, 0.5, 1,
	]);
	expect(paint("linear-gradient(0deg, red 0%, blue 100.2%)").stops.at(-1)?.[0]).toBe(1);
});

it("reaches the farthest corner in radial gradients", () => {
	const { circle } = paint(
		"radial-gradient( circle farthest-corner at 10% 20%, #000 0%, #fff 100% )",
	);
	expect(circle).toEqual([20, 20, 0, 20, 20, 197]);
});

it("returns null for anything that is not a gradient", () => {
	expect(paint("#123456").gradient).toBeNull();
	expect(paint("linear-gradient()").gradient).toBeNull();
});
