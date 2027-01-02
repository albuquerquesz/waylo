import { expect, it } from "vitest";
import { blurPixels } from "./gaussianBlur";

const SIZE = 41;
const fill = (color: number[]) =>
	Uint8ClampedArray.from({ length: SIZE * SIZE * 4 }, (_, index) => color[index % 4]);

it("keeps a flat image as it is, edges included", () => {
	const pixels = fill([32, 64, 200, 255]);
	blurPixels(pixels, SIZE, SIZE, 4);
	expect(pixels).toEqual(fill([32, 64, 200, 255]));
});

it("spreads an edge like a gaussian of the given size", () => {
	const pixels = fill([0, 0, 0, 255]);
	for (let index = 0; index < pixels.length; index += 4) {
		if ((index / 4) % SIZE >= 20) pixels[index] = 255;
	}
	blurPixels(pixels, SIZE, SIZE, 3);
	const at = (x: number) => pixels[(20 * SIZE + x) * 4];
	expect(Math.abs(at(19) + at(20) - 255)).toBeLessThanOrEqual(1);
	// One sigma before the edge a gaussian has reached about 16%.
	expect(at(17) / 255).toBeCloseTo(0.2, 1);
	expect(at(8)).toBe(0);
	expect(at(32)).toBe(255);
});

it("does not bleed the color of transparent pixels", () => {
	const pixels = fill([255, 0, 0, 0]);
	for (let index = 0; index < pixels.length; index += 4) {
		if ((index / 4) % SIZE >= 20) pixels.set([0, 0, 255, 255], index);
	}
	blurPixels(pixels, SIZE, SIZE, 3);
	const middle = (20 * SIZE + 19) * 4;
	expect([...pixels.slice(middle, middle + 3)]).toEqual([0, 0, 255]);
	expect(pixels[middle + 3]).toBeGreaterThan(80);
});
