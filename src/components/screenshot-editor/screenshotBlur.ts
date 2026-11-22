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

/**
 * Cell boundaries along one axis of a region. Cells sit on the IMAGE grid (multiples of
 * `size` in source pixels), so the boundaries are expressed in region-local pixels and the
 * first and last cells are partial whenever the region does not start or end on the grid.
 */
export function axisBounds(origin: number, length: number, size: number): number[] {
	const bounds = [0];
	let next = (Math.floor(origin / size) + 1) * size - origin;
	while (next < length) {
		bounds.push(next);
		next += size;
	}
	bounds.push(length);
	return bounds;
}

export type CellGrid = {
	columns: number;
	rows: number;
	data: Uint8ClampedArray;
	/** Region-local cell boundaries, `columns + 1` and `rows + 1` entries. */
	xBounds: number[];
	yBounds: number[];
};

/**
 * Average RGBA color of every grid cell. `originX`/`originY` are the position of the buffer in
 * the source image: cells are anchored to the image grid, not to the buffer, so the pattern does
 * not shift when a region moves or resizes. A cell cut by the buffer edge averages only the
 * buffer pixels it covers, so no pixel outside the region contributes to the result.
 */
export function cellAverages(
	data: Uint8ClampedArray,
	width: number,
	height: number,
	cell: number,
	originX = 0,
	originY = 0,
): CellGrid {
	const size = clampBlurStrength(cell);
	const xBounds = axisBounds(originX, width, size);
	const yBounds = axisBounds(originY, height, size);
	const columns = xBounds.length - 1;
	const rows = yBounds.length - 1;
	const out = new Uint8ClampedArray(columns * rows * 4);
	for (let row = 0; row < rows; row++) {
		const y0 = yBounds[row];
		const y1 = yBounds[row + 1];
		for (let column = 0; column < columns; column++) {
			const x0 = xBounds[column];
			const x1 = xBounds[column + 1];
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
	return { columns, rows, data: out, xBounds, yBounds };
}

/** Mosaic: each cell filled with its average color. */
export function pixelateBuffer(
	data: Uint8ClampedArray,
	width: number,
	height: number,
	cell: number,
	originX = 0,
	originY = 0,
): Uint8ClampedArray<ArrayBuffer> {
	const grid = cellAverages(data, width, height, cell, originX, originY);
	const out = new Uint8ClampedArray(width * height * 4);
	const columnOf = new Int32Array(width);
	for (let column = 0; column < grid.columns; column++) {
		columnOf.fill(column, grid.xBounds[column], grid.xBounds[column + 1]);
	}
	for (let row = 0; row < grid.rows; row++) {
		for (let y = grid.yBounds[row]; y < grid.yBounds[row + 1]; y++) {
			for (let x = 0; x < width; x++) {
				const source = (row * grid.columns + columnOf[x]) * 4;
				out.set(grid.data.subarray(source, source + 4), (y * width + x) * 4);
			}
		}
	}
	return out;
}

/** Per pixel pair of neighbouring cells and the weight between their centers along one axis. */
function axisInterpolation(bounds: number[], length: number) {
	const cells = bounds.length - 1;
	const first = new Int32Array(length);
	const second = new Int32Array(length);
	const weight = new Float32Array(length);
	let cell = 0;
	for (let i = 0; i < length; i++) {
		const position = i + 0.5;
		// Centers are the midpoints of the (possibly partial) cells.
		while (cell < cells - 1 && position >= (bounds[cell + 1] + bounds[cell + 2]) / 2) {
			cell++;
		}
		const centerA = (bounds[cell] + bounds[cell + 1]) / 2;
		if (position <= centerA || cell === cells - 1) {
			first[i] = second[i] = cell;
			continue;
		}
		const centerB = (bounds[cell + 1] + bounds[cell + 2]) / 2;
		first[i] = cell;
		second[i] = cell + 1;
		weight[i] = (position - centerA) / (centerB - centerA);
	}
	return { first, second, weight };
}

/** Smooth blur: cell averages upscaled with bilinear interpolation between cell centers. */
export function softBuffer(
	data: Uint8ClampedArray,
	width: number,
	height: number,
	cell: number,
	originX = 0,
	originY = 0,
): Uint8ClampedArray<ArrayBuffer> {
	const grid = cellAverages(data, width, height, cell, originX, originY);
	const out = new Uint8ClampedArray(width * height * 4);
	const horizontal = axisInterpolation(grid.xBounds, width);
	const vertical = axisInterpolation(grid.yBounds, height);
	for (let y = 0; y < height; y++) {
		const row0 = vertical.first[y];
		const row1 = vertical.second[y];
		const fy = vertical.weight[y];
		for (let x = 0; x < width; x++) {
			const column0 = horizontal.first[x];
			const column1 = horizontal.second[x];
			const fx = horizontal.weight[x];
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
	originX = 0,
	originY = 0,
): Uint8ClampedArray<ArrayBuffer> {
	return mode === "soft"
		? softBuffer(data, width, height, strength, originX, originY)
		: pixelateBuffer(data, width, height, strength, originX, originY);
}

export type BlurTile = { canvas: HTMLCanvasElement; region: BlurRegion };

/** Cache bounds per image: tile count and total backing pixels (RGBA, 4 bytes each). */
export const BLUR_TILE_CACHE_MAX_TILES = 32;
export const BLUR_TILE_CACHE_MAX_PIXELS = 16_000_000;

type TileCacheEntry = { source: string; tiles: Map<string, BlurTile>; pixels: number };

let tileCache = new WeakMap<object, TileCacheEntry>();
const liveTiles = new Set<HTMLCanvasElement>();

function releaseTileCanvas(canvas: HTMLCanvasElement) {
	canvas.width = 0;
	canvas.height = 0;
	liveTiles.delete(canvas);
}

function clearEntry(entry: TileCacheEntry) {
	for (const tile of entry.tiles.values()) releaseTileCanvas(tile.canvas);
	entry.tiles.clear();
	entry.pixels = 0;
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

/** Drops the tiles of one image, for example when its source changes. */
export function releaseBlurTilesFor(image: object) {
	const entry = tileCache.get(image);
	if (entry) clearEntry(entry);
	tileCache.delete(image);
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
		const blurred = blurBuffer(
			source.data,
			region.width,
			region.height,
			mode,
			strength,
			region.x,
			region.y,
		);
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
	// The same <img> element is reused when the source changes; never serve tiles of another image.
	const source = image.currentSrc || image.src || "";
	let entry = tileCache.get(image);
	if (entry && entry.source !== source) {
		clearEntry(entry);
		entry = undefined;
	}
	if (!entry) {
		entry = { source, tiles: new Map(), pixels: 0 };
		tileCache.set(image, entry);
	}
	const cached = entry.tiles.get(key);
	if (cached) {
		// Refresh insertion order so the least recently used tile is evicted first.
		entry.tiles.delete(key);
		entry.tiles.set(key, cached);
		return cached;
	}
	const tile = buildTile(image, region, mode, strength);
	if (!tile) return null;
	entry.tiles.set(key, tile);
	entry.pixels += region.width * region.height;
	// Evict least recently used tiles, but always keep the one just built.
	while (
		entry.tiles.size > 1 &&
		(entry.tiles.size > BLUR_TILE_CACHE_MAX_TILES || entry.pixels > BLUR_TILE_CACHE_MAX_PIXELS)
	) {
		const oldest = entry.tiles.keys().next().value as string;
		const evicted = entry.tiles.get(oldest);
		entry.tiles.delete(oldest);
		if (evicted) {
			entry.pixels -= evicted.region.width * evicted.region.height;
			releaseTileCanvas(evicted.canvas);
		}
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
 * Values the level, style and shape controls show: those of the selected region when there is
 * one, otherwise the defaults for new regions. Missing or invalid fields fall back per field.
 */
export function blurControlSettings(
	selected: BlurAnnotationLike | null,
	defaults: BlurSettings,
): BlurSettings {
	if (!selected) return defaults;
	return {
		strength: clampBlurStrength(selected.strength),
		mode: isBlurMode(selected.mode) ? selected.mode : defaults.mode,
		shape: isBlurShape(selected.shape) ? selected.shape : defaults.shape,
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
