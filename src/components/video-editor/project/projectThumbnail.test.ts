import { describe, expect, it } from "vitest";
import { canDrawThumbnailFrom, computeThumbnailLayout } from "./projectThumbnail";

describe("canDrawThumbnailFrom", () => {
	it("needs decoded data and real dimensions", () => {
		expect(canDrawThumbnailFrom(null)).toBe(false);
		expect(canDrawThumbnailFrom({ readyState: 1, videoWidth: 1920, videoHeight: 1080 })).toBe(
			false,
		);
		expect(canDrawThumbnailFrom({ readyState: 4, videoWidth: 0, videoHeight: 1080 })).toBe(
			false,
		);
		expect(canDrawThumbnailFrom({ readyState: 2, videoWidth: 1920, videoHeight: 1080 })).toBe(
			true,
		);
	});
});

describe("computeThumbnailLayout", () => {
	it("fills a 16:9 source", () => {
		expect(computeThumbnailLayout(1920, 1080)).toEqual({
			sx: 0,
			sy: 0,
			sw: 1920,
			sh: 1080,
			dx: 0,
			dy: 0,
			dw: 320,
			dh: 180,
		});
	});

	it("letterboxes a portrait source and centers it", () => {
		const layout = computeThumbnailLayout(1080, 1920);
		expect(layout).toMatchObject({ dw: 101, dh: 180, dy: 0 });
		expect(layout?.dx).toBe(110);
	});

	it("crops the source rectangle from normalized values", () => {
		const layout = computeThumbnailLayout(2000, 1000, { x: 0.25, y: 0, width: 0.5, height: 1 });
		expect(layout).toMatchObject({
			sx: 500,
			sy: 0,
			sw: 1000,
			sh: 1000,
			dw: 180,
			dh: 180,
			dx: 70,
		});
	});

	it("ignores degenerate crops and sources", () => {
		expect(computeThumbnailLayout(0, 100)).toBeNull();
		expect(
			computeThumbnailLayout(1920, 1080, { x: 0.5, y: 0.5, width: 0, height: 0 }),
		).toMatchObject({
			sw: 1920,
			sh: 1080,
		});
	});
});
