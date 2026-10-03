import { describe, expect, it } from "vitest";
import { screenshotDisplayScale, screenshotPixelOffset } from "./screenshotViewport";

const canvas = { width: 2637, height: 1770 };

describe("screenshotPixelOffset", () => {
	it.each([1, 1.25, 2])("aligns centered and scrolled canvas origins at DPR %s", (ratio) => {
		for (const position of [32, 449.5, -269, -768.5, 56.25]) {
			const offset = screenshotPixelOffset(position, ratio);
			const physicalOrigin = (position + offset) * ratio;
			expect(physicalOrigin).toBeCloseTo(Math.round(physicalOrigin));
			expect(Math.abs(offset)).toBeLessThanOrEqual(0.5 / ratio);
		}
	});
});

describe("screenshotDisplayScale", () => {
	it.each([1, 1.25, 2])("maps native pixels 1:1 at DPR %s regardless of window size", (ratio) => {
		for (const viewport of [
			{ width: 800, height: 600 },
			{ width: 4000, height: 3000 },
		]) {
			const scale = screenshotDisplayScale("native", canvas, viewport, ratio);
			expect(scale * ratio).toBe(1);
			expect(canvas.width * scale * ratio).toBe(canvas.width);
		}
	});

	it("fits a wide composition within horizontal viewport padding", () => {
		const scale = screenshotDisplayScale("fit", canvas, { width: 800, height: 1000 }, 1);
		expect(canvas.width * scale).toBeCloseTo(736);
		expect(canvas.height * scale).toBeLessThan(936);
	});

	it("fits a tall composition within vertical viewport padding after resizing", () => {
		const before = screenshotDisplayScale("fit", canvas, { width: 1200, height: 900 }, 1);
		const after = screenshotDisplayScale("fit", canvas, { width: 1200, height: 600 }, 1);
		expect(canvas.height * after).toBeCloseTo(536);
		expect(canvas.width * after).toBeLessThan(1136);
		expect(after).toBeLessThan(before);
	});

	it.each([
		1, 1.25, 2,
	])("does not enlarge small images beyond native pixels at DPR %s", (ratio) => {
		expect(
			screenshotDisplayScale(
				"fit",
				{ width: 200, height: 100 },
				{ width: 1200, height: 900 },
				ratio,
			),
		).toBe(1 / ratio);
	});

	it("waits for image dimensions and a usable fit viewport", () => {
		expect(screenshotDisplayScale("native", { width: 0, height: 0 }, canvas, 1)).toBe(0);
		expect(screenshotDisplayScale("fit", canvas, { width: 0, height: 0 }, 1)).toBe(0);
		expect(screenshotDisplayScale("fit", canvas, { width: 50, height: 50 }, 1)).toBe(0);
	});

	it.each([
		0,
		-1,
		Number.NaN,
		Number.POSITIVE_INFINITY,
	])("uses DPR 1 for invalid ratio %s", (ratio) => {
		expect(screenshotDisplayScale("native", canvas, canvas, ratio)).toBe(1);
	});
});
