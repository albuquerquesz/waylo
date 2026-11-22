/**
 * Irreversible blur for screenshot regions.
 *
 * Both modes derive their output only from per-cell average colors of the SOURCE
 * pixels, so the discarded detail cannot be recovered from the result:
 * - pixelate: every BxB cell becomes its average color.
 * - soft: the cell averages are smoothly (bilinearly) upscaled back to the region.
 * Nothing here relies on `ctx.filter`, so preview and export produce the same pixels.
 */

import type { ScreenshotAnnotation, ScreenshotDocument } from "../../lib/tauriApi";

export type BlurMode = "pixelate" | "soft";
export type BlurShape = "rect" | "ellipse";

export const BLUR_STRENGTH_MIN = 6;
export const BLUR_STRENGTH_MAX = 48;
export const BLUR_STRENGTH_DEFAULT = 12;
/** Levels below this may leave small text readable; the editor shows a hint. */
export const BLUR_LOW_STRENGTH_BELOW = 10;
export const BLUR_MIN_REGION_SIZE = 2;
export const BLUR_MODE_DEFAULT: BlurMode = "pixelate";
export const BLUR_SHAPE_DEFAULT: BlurShape = "rect";

export type BlurRegion = { x: number; y: number; width: number; height: number };

export type BlurAnnotationLike = {
	x: number;
	y: number;
	width: number;
	height: number;
	mode?: BlurMode;
	strength?: number;
	shape?: BlurShape;
};

/** Cell size in source pixels, integer within 6..48. Invalid input falls back to the default. */
export function clampBlurStrength(value: unknown): number {
	if (typeof value !== "number" || !Number.isFinite(value)) return BLUR_STRENGTH_DEFAULT;
	return Math.min(BLUR_STRENGTH_MAX, Math.max(BLUR_STRENGTH_MIN, Math.round(value)));
}

export function isBlurMode(value: unknown): value is BlurMode {
	return value === "pixelate" || value === "soft";
}

export function isBlurShape(value: unknown): value is BlurShape {
	return value === "rect" || value === "ellipse";
}

/** True for blur regions created with the irreversible renderer (legacy ones have no `mode`). */
export function isTiledBlur(annotation: { type: string; mode?: unknown }): boolean {
	return annotation.type === "blur" && isBlurMode(annotation.mode);
}

/**
 * Normalizes a possibly inverted, fractional or partly outside rectangle to an integer
 * region inside the image. Returns null when nothing usable remains.
 */
export function normalizeBlurRegion(
	area: { x: number; y: number; width: number; height: number },
	imageWidth: number,
	imageHeight: number,
): BlurRegion | null {
	const values = [area.x, area.y, area.width, area.height, imageWidth, imageHeight];
	if (!values.every(Number.isFinite)) return null;
	const left = Math.max(0, Math.floor(Math.min(area.x, area.x + area.width)));
	const top = Math.max(0, Math.floor(Math.min(area.y, area.y + area.height)));
	const right = Math.min(imageWidth, Math.ceil(Math.max(area.x, area.x + area.width)));
	const bottom = Math.min(imageHeight, Math.ceil(Math.max(area.y, area.y + area.height)));
	const width = right - left;
	const height = bottom - top;
	if (width < BLUR_MIN_REGION_SIZE || height < BLUR_MIN_REGION_SIZE) return null;
	return { x: left, y: top, width, height };
}

export type CellGrid = { columns: number; rows: number; data: Uint8ClampedArray };

/** Average RGBA color of every `cell` x `cell` block (edge blocks may be smaller). */
export function cellAverages(
	data: Uint8ClampedArray,
	width: number,
	height: number,
	cell: number,
): CellGrid {
	const size = clampBlurStrength(cell);
	const columns = Math.ceil(width / size);
	const rows = Math.ceil(height / size);
	const out = new Uint8ClampedArray(columns * rows * 4);
	for (let row = 0; row < rows; row++) {
		const y0 = row * size;
		const y1 = Math.min(height, y0 + size);
		for (let column = 0; column < columns; column++) {
			const x0 = column * size;
			const x1 = Math.min(width, x0 + size);
			let r = 0;
			let g = 0;
			let b = 0;
			let a = 0;
			for (let y = y0; y < y1; y++) {
				let offset = (y * width + x0) * 4;
				for (let x = x0; x < x1; x++) {
					r += data[offset];
					g += data[offset + 1];
					b += data[offset + 2];
					a += data[offset + 3];
					offset += 4;
				}
			}
			const count = (y1 - y0) * (x1 - x0);
			const target = (row * columns + column) * 4;
			out[target] = Math.round(r / count);
			out[target + 1] = Math.round(g / count);
			out[target + 2] = Math.round(b / count);
			out[target + 3] = Math.round(a / count);
		}
	}
	return { columns, rows, data: out };
}

/** Mosaic: each cell filled with its average color. */
export function pixelateBuffer(
	data: Uint8ClampedArray,
	width: number,
	height: number,
	cell: number,
): Uint8ClampedArray<ArrayBuffer> {
	const size = clampBlurStrength(cell);
	const grid = cellAverages(data, width, height, size);
	const out = new Uint8ClampedArray(width * height * 4);
	for (let y = 0; y < height; y++) {
		const row = Math.floor(y / size);
		for (let x = 0; x < width; x++) {
			const source = (row * grid.columns + Math.floor(x / size)) * 4;
			out.set(grid.data.subarray(source, source + 4), (y * width + x) * 4);
		}
	}
	return out;
}

/** Smooth blur: cell averages upscaled with bilinear interpolation between cell centers. */
export function softBuffer(
	data: Uint8ClampedArray,
	width: number,
	height: number,
	cell: number,
): Uint8ClampedArray<ArrayBuffer> {
	const size = clampBlurStrength(cell);
	const grid = cellAverages(data, width, height, size);
	const out = new Uint8ClampedArray(width * height * 4);
	const maxColumn = grid.columns - 1;
	const maxRow = grid.rows - 1;
	for (let y = 0; y < height; y++) {
		const v = Math.min(maxRow, Math.max(0, (y + 0.5) / size - 0.5));
		const row0 = Math.floor(v);
		const row1 = Math.min(maxRow, row0 + 1);
		const fy = v - row0;
		for (let x = 0; x < width; x++) {
			const u = Math.min(maxColumn, Math.max(0, (x + 0.5) / size - 0.5));
			const column0 = Math.floor(u);
			const column1 = Math.min(maxColumn, column0 + 1);
			const fx = u - column0;
			const target = (y * width + x) * 4;
			for (let channel = 0; channel < 4; channel++) {
				const top =
					grid.data[(row0 * grid.columns + column0) * 4 + channel] * (1 - fx) +
					grid.data[(row0 * grid.columns + column1) * 4 + channel] * fx;
				const bottom =
					grid.data[(row1 * grid.columns + column0) * 4 + channel] * (1 - fx) +
					grid.data[(row1 * grid.columns + column1) * 4 + channel] * fx;
				out[target + channel] = Math.round(top * (1 - fy) + bottom * fy);
			}
		}
	}
	return out;
}

export function blurBuffer(
	data: Uint8ClampedArray,
	width: number,
	height: number,
	mode: BlurMode,
	strength: number,
): Uint8ClampedArray<ArrayBuffer> {
	return mode === "soft"
		? softBuffer(data, width, height, strength)
		: pixelateBuffer(data, width, height, strength);
}

export type BlurTile = { canvas: HTMLCanvasElement; region: BlurRegion };

const MAX_TILES_PER_IMAGE = 32;

let tileCache = new WeakMap<object, Map<string, BlurTile>>();
const liveTiles = new Set<HTMLCanvasElement>();

function releaseTileCanvas(canvas: HTMLCanvasElement) {
	canvas.width = 0;
	canvas.height = 0;
	liveTiles.delete(canvas);
}

/** Drops every cached tile and its backing store (called with the scratch canvases). */
export function releaseBlurTiles() {
	for (const canvas of liveTiles) {
		canvas.width = 0;
		canvas.height = 0;
	}
	liveTiles.clear();
	tileCache = new WeakMap();
}

function buildTile(
	image: HTMLImageElement,
	region: BlurRegion,
	mode: BlurMode,
	strength: number,
): BlurTile | null {
	const doc = globalThis.document;
	if (!doc) return null;
	const canvas = doc.createElement("canvas");
	canvas.width = region.width;
	canvas.height = region.height;
	const ctx = canvas.getContext("2d");
	if (!ctx) return null;
	try {
		// Read the untouched source image, never an already filtered composition.
		ctx.imageSmoothingEnabled = false;
		ctx.drawImage(
			image,
			region.x,
			region.y,
			region.width,
			region.height,
			0,
			0,
			region.width,
			region.height,
		);
		const source = ctx.getImageData(0, 0, region.width, region.height);
		const blurred = blurBuffer(source.data, region.width, region.height, mode, strength);
		ctx.putImageData(new ImageData(blurred, region.width, region.height), 0, 0);
	} catch {
		// Unreadable pixels (tainted canvas): cover the region instead of leaking it.
		ctx.fillStyle = "#808080";
		ctx.fillRect(0, 0, region.width, region.height);
	}
	liveTiles.add(canvas);
	return { canvas, region };
}

/**
 * Tile canvas (region-sized, in source pixels) for a blur annotation, or null when the
 * region is empty after clamping. Cached per image, region, mode and strength.
 */
export function getBlurTile(
	image: HTMLImageElement,
	annotation: BlurAnnotationLike,
): BlurTile | null {
	const region = normalizeBlurRegion(annotation, image.naturalWidth, image.naturalHeight);
	if (!region) return null;
	const mode = isBlurMode(annotation.mode) ? annotation.mode : BLUR_MODE_DEFAULT;
	const strength = clampBlurStrength(annotation.strength);
	const key = `${region.x},${region.y},${region.width},${region.height},${mode},${strength}`;
	let tiles = tileCache.get(image);
	if (!tiles) {
		tiles = new Map();
		tileCache.set(image, tiles);
	}
	const cached = tiles.get(key);
	if (cached) {
		// Refresh insertion order so the least recently used tile is evicted first.
		tiles.delete(key);
		tiles.set(key, cached);
		return cached;
	}
	const tile = buildTile(image, region, mode, strength);
	if (!tile) return null;
	tiles.set(key, tile);
	while (tiles.size > MAX_TILES_PER_IMAGE) {
		const oldest = tiles.keys().next().value as string;
		const evicted = tiles.get(oldest);
		tiles.delete(oldest);
		if (evicted) releaseTileCanvas(evicted.canvas);
	}
	return tile;
}

/** Level, style and shape applied to new blur regions. UI state, never saved in the document. */
export type BlurSettings = { strength: number; mode: BlurMode; shape: BlurShape };

export const DEFAULT_BLUR_SETTINGS: BlurSettings = {
	strength: BLUR_STRENGTH_DEFAULT,
	mode: BLUR_MODE_DEFAULT,
	shape: BLUR_SHAPE_DEFAULT,
};

/** Reads persisted settings, falling back per field so stale or corrupt data is harmless. */
export function parseBlurSettings(raw: string | null | undefined): BlurSettings {
	let value: Partial<Record<keyof BlurSettings, unknown>> = {};
	try {
		const parsed = raw ? JSON.parse(raw) : null;
		if (parsed && typeof parsed === "object") value = parsed;
	} catch {
		/* use defaults */
	}
	return {
		strength: clampBlurStrength(value.strength),
		mode: isBlurMode(value.mode) ? value.mode : DEFAULT_BLUR_SETTINGS.mode,
		shape: isBlurShape(value.shape) ? value.shape : DEFAULT_BLUR_SETTINGS.shape,
	};
}

/**
 * Document update that changes the level, mode or shape of one new-style blur region.
 * Legacy blur (no mode), other annotations and unknown ids leave the document untouched,
 * so it is safe inside history begin/preview/finish transactions.
 */
export function updateBlurAnnotation(id: string | null, patch: Partial<BlurSettings>) {
	return (document: ScreenshotDocument): ScreenshotDocument => {
		const index = id ? document.annotations.findIndex((item) => item.id === id) : -1;
		const target = index >= 0 ? document.annotations[index] : null;
		if (!target || !isTiledBlur(target)) return document;
		const next: ScreenshotAnnotation = {
			...target,
			...(patch.mode && isBlurMode(patch.mode) ? { mode: patch.mode } : {}),
			...(patch.shape && isBlurShape(patch.shape) ? { shape: patch.shape } : {}),
			...(patch.strength !== undefined
				? { strength: clampBlurStrength(patch.strength) }
				: {}),
		};
		const annotations = [...document.annotations];
		annotations[index] = next;
		return { ...document, annotations };
	};
}
