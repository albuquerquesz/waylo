import type { CropRegion } from "../types";

export const THUMBNAIL_WIDTH = 320;
export const THUMBNAIL_HEIGHT = 180;
/** A thumbnail must never hold up a save for longer than this. */
export const THUMBNAIL_TIMEOUT_MS = 1_000;

export interface ThumbnailVideoState {
	readyState: number;
	videoWidth: number;
	videoHeight: number;
}

/** HTMLMediaElement.HAVE_CURRENT_DATA; the frame on screen can be drawn. */
const HAVE_CURRENT_DATA = 2;

export function canDrawThumbnailFrom(video: ThumbnailVideoState | null | undefined): boolean {
	return Boolean(
		video &&
			video.readyState >= HAVE_CURRENT_DATA &&
			video.videoWidth > 0 &&
			video.videoHeight > 0,
	);
}

export interface ThumbnailLayout {
	sx: number;
	sy: number;
	sw: number;
	sh: number;
	dx: number;
	dy: number;
	dw: number;
	dh: number;
}

function clampUnit(value: number): number {
	return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
}

/**
 * Fit the (optionally cropped) source inside the thumbnail canvas keeping its
 * aspect ratio, centered. The canvas keeps its fixed 320x180 size.
 */
export function computeThumbnailLayout(
	sourceWidth: number,
	sourceHeight: number,
	crop?: CropRegion | null,
	canvasWidth = THUMBNAIL_WIDTH,
	canvasHeight = THUMBNAIL_HEIGHT,
): ThumbnailLayout | null {
	if (!(sourceWidth > 0) || !(sourceHeight > 0)) return null;
	let sx = 0;
	let sy = 0;
	let sw = sourceWidth;
	let sh = sourceHeight;
	if (crop) {
		const x = clampUnit(crop.x);
		const y = clampUnit(crop.y);
		const width = Math.min(clampUnit(crop.width), 1 - x);
		const height = Math.min(clampUnit(crop.height), 1 - y);
		if (width > 0 && height > 0) {
			sx = x * sourceWidth;
			sy = y * sourceHeight;
			sw = width * sourceWidth;
			sh = height * sourceHeight;
		}
	}
	const scale = Math.min(canvasWidth / sw, canvasHeight / sh);
	const dw = Math.max(1, Math.round(sw * scale));
	const dh = Math.max(1, Math.round(sh * scale));
	return {
		sx,
		sy,
		sw,
		sh,
		dx: Math.round((canvasWidth - dw) / 2),
		dy: Math.round((canvasHeight - dh) / 2),
		dw,
		dh,
	};
}
