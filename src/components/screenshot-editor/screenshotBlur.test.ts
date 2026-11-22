import { afterEach, describe, expect, it, vi } from "vitest";
import {
	BLUR_STRENGTH_DEFAULT,
	DEFAULT_BLUR_SETTINGS,
	blurBuffer,
	cellAverages,
	clampBlurStrength,
	getBlurTile,
	isTiledBlur,
	normalizeBlurRegion,
	parseBlurSettings,
	pixelateBuffer,
	releaseBlurTiles,
	softBuffer,
} from "./screenshotBlur";

function buffer(width: number, height: number, pixel: (x: number, y: number) => number[]) {
	const data = new Uint8ClampedArray(width * height * 4);
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) data.set(pixel(x, y), (y * width + x) * 4);
	}
	return data;
}

describe("clampBlurStrength", () => {
	it("keeps the level within 6..48 and rounds to whole pixels", () => {
		expect(clampBlurStrength(1)).toBe(6);
		expect(clampBlurStrength(500)).toBe(48);
		expect(clampBlurStrength(12.6)).toBe(13);
		expect(clampBlurStrength(24)).toBe(24);
	});

	it("falls back to the default for missing or invalid values", () => {
		expect(clampBlurStrength(undefined)).toBe(BLUR_STRENGTH_DEFAULT);
		expect(clampBlurStrength(Number.NaN)).toBe(BLUR_STRENGTH_DEFAULT);
		expect(clampBlurStrength("30")).toBe(BLUR_STRENGTH_DEFAULT);
	});
});

describe("normalizeBlurRegion", () => {
	it("returns whole pixels rounded outwards", () => {
		expect(normalizeBlurRegion({ x: 10.4, y: 5.5, width: 20.2, height: 8 }, 100, 100)).toEqual({
			x: 10,
			y: 5,
			width: 21,
			height: 9,
		});
	});

	it("clamps a region that sticks out of the image", () => {
		expect(normalizeBlurRegion({ x: -20, y: 90, width: 50, height: 40 }, 100, 100)).toEqual({
			x: 0,
			y: 90,
			width: 30,
			height: 10,
		});
	});

	it("normalizes drags that go up and to the left", () => {
		expect(normalizeBlurRegion({ x: 60, y: 50, width: -40, height: -30 }, 100, 100)).toEqual({
			x: 20,
			y: 20,
			width: 40,
			height: 30,
		});
	});

	it("rejects tiny, empty, outside or non finite regions", () => {
		expect(normalizeBlurRegion({ x: 10, y: 10, width: 1, height: 30 }, 100, 100)).toBeNull();
		expect(normalizeBlurRegion({ x: 10, y: 10, width: 0, height: 0 }, 100, 100)).toBeNull();
		expect(normalizeBlurRegion({ x: 200, y: 10, width: 30, height: 30 }, 100, 100)).toBeNull();
		expect(normalizeBlurRegion({ x: -50, y: 0, width: 51, height: 30 }, 100, 100)).toBeNull();
		expect(
			normalizeBlurRegion({ x: Number.NaN, y: 0, width: 30, height: 30 }, 100, 100),
		).toBeNull();
	});
});

describe("cellAverages", () => {
	it("averages each cell, including smaller edge cells", () => {
		const data = buffer(7, 6, (x) => (x < 6 ? [0, 0, 0, 255] : [255, 100, 50, 255]));
		const grid = cellAverages(data, 7, 6, 6);
		expect(grid.columns).toBe(2);
		expect(grid.rows).toBe(1);
		expect([...grid.data.slice(0, 4)]).toEqual([0, 0, 0, 255]);
		expect([...grid.data.slice(4, 8)]).toEqual([255, 100, 50, 255]);
	});
});

describe("pixelateBuffer", () => {
	it("fills every cell with its average color", () => {
		const data = buffer(6, 6, (x) => (x % 2 === 0 ? [0, 0, 0, 255] : [100, 200, 40, 255]));
		const out = pixelateBuffer(data, 6, 6, 6);
		for (let i = 0; i < out.length; i += 4) {
			expect([...out.slice(i, i + 4)]).toEqual([50, 100, 20, 255]);
		}
	});

	it("does not change the input buffer", () => {
		const data = buffer(6, 6, (x, y) => [x * 10, y * 10, 5, 255]);
		const copy = new Uint8ClampedArray(data);
		pixelateBuffer(data, 6, 6, 6);
		expect(data).toEqual(copy);
	});
});

describe("softBuffer", () => {
	it("is smooth between cells instead of blocky", () => {
		const data = buffer(12, 6, (x) => (x < 6 ? [0, 0, 0, 255] : [240, 240, 240, 255]));
		const out = softBuffer(data, 12, 6, 6);
		const row = Array.from({ length: 12 }, (_, x) => out[x * 4]);
		expect(row[0]).toBe(0);
		expect(row[11]).toBe(240);
		for (let x = 1; x < 12; x++) expect(row[x]).toBeGreaterThanOrEqual(row[x - 1]);
		expect(new Set(row).size).toBeGreaterThan(2);
	});

	it("keeps a flat region flat", () => {
		const data = buffer(20, 14, () => [30, 60, 90, 255]);
		const out = softBuffer(data, 20, 14, 7);
		for (let i = 0; i < out.length; i += 4) {
			expect([...out.slice(i, i + 4)]).toEqual([30, 60, 90, 255]);
		}
	});
});

describe("irreversibility", () => {
	// Two different "texts" whose 6x6 cells have the same average color.
	const stripes = buffer(12, 6, (x) => (x % 2 === 0 ? [0, 0, 0, 255] : [200, 200, 200, 255]));
	const reversed = buffer(12, 6, (x) => (x % 2 === 0 ? [200, 200, 200, 255] : [0, 0, 0, 255]));

	it("gives the same output for different sources with equal cell averages", () => {
		expect(stripes).not.toEqual(reversed);
		for (const mode of ["pixelate", "soft"] as const) {
			expect(blurBuffer(stripes, 12, 6, mode, 6)).toEqual(
				blurBuffer(reversed, 12, 6, mode, 6),
			);
		}
	});

	it("never exposes the original detail inside a cell", () => {
		const out = pixelateBuffer(stripes, 12, 6, 6);
		expect(new Set(Array.from({ length: 6 }, (_, x) => out[x * 4])).size).toBe(1);
	});
});

describe("isTiledBlur", () => {
	it("tells new regions from legacy blur annotations", () => {
		expect(isTiledBlur({ type: "blur", mode: "soft" })).toBe(true);
		expect(isTiledBlur({ type: "blur" })).toBe(false);
		expect(isTiledBlur({ type: "rectangle", mode: "soft" })).toBe(false);
	});
});

describe("getBlurTile", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		releaseBlurTiles();
	});

	function setup() {
		const source = buffer(30, 20, (x) => (x < 15 ? [0, 0, 0, 255] : [120, 120, 120, 255]));
		const put = vi.fn();
		const created: Array<{ width: number; height: number }> = [];
		const drawImage = vi.fn();
		vi.stubGlobal(
			"ImageData",
			class {
				constructor(
					public data: Uint8ClampedArray,
					public width: number,
					public height: number,
				) {}
			},
		);
		vi.stubGlobal("document", {
			createElement: vi.fn(() => {
				const canvas = {
					width: 0,
					height: 0,
					getContext: () => ({
						drawImage,
						getImageData: () => ({ data: source, width: 30, height: 20 }),
						putImageData: put,
						imageSmoothingEnabled: true,
					}),
				};
				created.push(canvas);
				return canvas;
			}),
		});
		return {
			put,
			created,
			drawImage,
			image: { naturalWidth: 100, naturalHeight: 80 } as HTMLImageElement,
		};
	}

	it("builds the tile from the source image region and caches it per region and level", () => {
		const { put, created, drawImage, image } = setup();
		const area = { x: 10, y: 5, width: 30, height: 20, mode: "pixelate" as const, strength: 6 };
		const tile = getBlurTile(image, area);
		expect(tile?.region).toEqual({ x: 10, y: 5, width: 30, height: 20 });
		expect(drawImage).toHaveBeenCalledWith(image, 10, 5, 30, 20, 0, 0, 30, 20);
		expect(put).toHaveBeenCalledTimes(1);
		expect(getBlurTile(image, area)).toBe(tile);
		expect(created).toHaveLength(1);
		getBlurTile(image, { ...area, strength: 12 });
		getBlurTile(image, { ...area, mode: "soft" });
		expect(created).toHaveLength(3);
	});

	it("returns null for regions that vanish after clamping", () => {
		const { image } = setup();
		expect(getBlurTile(image, { x: 500, y: 5, width: 30, height: 20 })).toBeNull();
	});

	it("releases the backing store of cached tiles", () => {
		const { image } = setup();
		const tile = getBlurTile(image, { x: 0, y: 0, width: 30, height: 20, mode: "soft" });
		expect(tile?.canvas.width).toBe(30);
		releaseBlurTiles();
		expect(tile?.canvas.width).toBe(0);
	});
});

describe("parseBlurSettings", () => {
	it("restores valid persisted values", () => {
		expect(parseBlurSettings('{"strength":30,"mode":"soft","shape":"ellipse"}')).toEqual({
			strength: 30,
			mode: "soft",
			shape: "ellipse",
		});
	});

	it("falls back to defaults field by field for missing or invalid data", () => {
		expect(parseBlurSettings(null)).toEqual(DEFAULT_BLUR_SETTINGS);
		expect(parseBlurSettings("{not json")).toEqual(DEFAULT_BLUR_SETTINGS);
		expect(parseBlurSettings('{"strength":999,"mode":"other","shape":"rect"}')).toEqual({
			...DEFAULT_BLUR_SETTINGS,
			strength: 48,
		});
	});
});
