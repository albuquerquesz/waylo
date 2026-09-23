import { describe, expect, it } from "vitest";
import {
	applyHomography,
	FLAT_TILT,
	homographyFromRect,
	invertHomography,
	normalizeTilt,
	TILT_PRESETS,
	tiltQuad,
} from "./screenshotPerspective";

const WIDTH = 1600;
const HEIGHT = 900;
const corners = [
	{ x: 0, y: 0 },
	{ x: WIDTH, y: 0 },
	{ x: WIDTH, y: HEIGHT },
	{ x: 0, y: HEIGHT },
];

describe("screenshotPerspective", () => {
	it("returns the untouched rect for a flat tilt", () => {
		expect(tiltQuad(WIDTH, HEIGHT, FLAT_TILT)).toEqual(corners);
	});

	it("keeps every preset quad inside the card box", () => {
		for (const { tilt } of TILT_PRESETS) {
			for (const point of tiltQuad(WIDTH, HEIGHT, tilt)) {
				expect(point.x).toBeGreaterThanOrEqual(-1e-6);
				expect(point.y).toBeGreaterThanOrEqual(-1e-6);
				expect(point.x).toBeLessThanOrEqual(WIDTH + 1e-6);
				expect(point.y).toBeLessThanOrEqual(HEIGHT + 1e-6);
			}
		}
	});

	it("maps rect corners onto the quad and inverts back", () => {
		for (const { tilt } of TILT_PRESETS) {
			const quad = tiltQuad(WIDTH, HEIGHT, tilt);
			const forward = homographyFromRect(WIDTH, HEIGHT, quad);
			const inverse = invertHomography(forward);
			corners.forEach((corner, index) => {
				const mapped = applyHomography(forward, corner);
				expect(mapped.x).toBeCloseTo(quad[index].x, 6);
				expect(mapped.y).toBeCloseTo(quad[index].y, 6);
			});
			const sample = { x: 412, y: 233 };
			const roundTrip = applyHomography(inverse, applyHomography(forward, sample));
			expect(roundTrip.x).toBeCloseTo(sample.x, 6);
			expect(roundTrip.y).toBeCloseTo(sample.y, 6);
		}
	});

	it("tilting left pushes the right edge away from the viewer", () => {
		const [topLeft, topRight, bottomRight, bottomLeft] = tiltQuad(WIDTH, HEIGHT, {
			x: 0,
			y: 25,
			z: 0,
		});
		expect(bottomRight.y - topRight.y).toBeLessThan(bottomLeft.y - topLeft.y);
	});

	it("clamps and fills tilt values", () => {
		expect(normalizeTilt({ x: 90, y: -12.4 })).toEqual({ x: 45, y: -12, z: 0 });
		expect(normalizeTilt(null)).toEqual(FLAT_TILT);
		expect(normalizeTilt({ x: "3", y: Number.NaN, z: -80 })).toEqual({ x: 0, y: 0, z: -45 });
	});
});
