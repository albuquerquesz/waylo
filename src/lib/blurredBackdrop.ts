import { type BlurJob, blurPixels } from "./gaussianBlur";

type Size = { width: number; height: number };

/** Where a centered image has to be drawn to cover the target. */
export function coverRect(source: Size, target: Size) {
	const scale = Math.max(target.width / source.width, target.height / source.height);
	const width = source.width * scale;
	const height = source.height * scale;
	return { x: (target.width - width) / 2, y: (target.height - height) / 2, width, height };
}

/** Blurs wider than this are made on a smaller copy: it looks the same and is much faster. */
const MAX_WORKING_BLUR = 2;

/**
 * Draws on `scratch` the copy of the image that has to be blurred to cover the target, and reads
 * its pixels. Null when they cannot be read, as with images from another origin.
 */
export function readBackdrop(
	scratch: HTMLCanvasElement,
	image: CanvasImageSource,
	source: Size,
	target: Size,
	blur: number,
): BlurJob | null {
	const scale = Math.min(1, MAX_WORKING_BLUR / blur);
	scratch.width = Math.max(1, Math.round(target.width * scale));
	scratch.height = Math.max(1, Math.round(target.height * scale));
	const context = scratch.getContext("2d", { willReadFrequently: true });
	if (!context) return null;
	const { x, y, width, height } = coverRect(source, scratch);
	context.imageSmoothingQuality = "high";
	context.drawImage(image, x, y, width, height);
	try {
		const { data } = context.getImageData(0, 0, scratch.width, scratch.height);
		return { pixels: data, width: scratch.width, height: scratch.height, sigma: blur * scale };
	} catch (error) {
		console.warn("Failed to blur the background:", error);
		return null;
	}
}

/** Covers the canvas with the blurred pixels, or with what is on `scratch` when there are none. */
export function paintBlurredPixels(
	canvas: HTMLCanvasElement,
	scratch: HTMLCanvasElement,
	job: Omit<BlurJob, "sigma"> | null,
) {
	if (job) {
		scratch.width = job.width;
		scratch.height = job.height;
		const image = new ImageData(job.pixels, job.width, job.height);
		scratch.getContext("2d")?.putImageData(image, 0, 0);
	}
	const context = canvas.getContext("2d");
	if (context) {
		context.imageSmoothingQuality = "high";
		context.drawImage(scratch, 0, 0, canvas.width, canvas.height);
	}
	scratch.width = scratch.height = 0;
}

/**
 * Draws the image covering the canvas with a blur. The pixels are blurred here because WebKitGTK
 * has no `filter` in canvases, and its CSS filter leaves a bright edge around the preview.
 */
export function paintBlurredBackdrop(
	canvas: HTMLCanvasElement,
	image: CanvasImageSource,
	source: Size,
	blur: number,
	scratch = document.createElement("canvas"),
) {
	const job = readBackdrop(scratch, image, source, canvas, blur);
	if (job) blurPixels(job.pixels, job.width, job.height, job.sigma);
	paintBlurredPixels(canvas, scratch, job);
}

/** The editor's blur is in CSS pixels of its preview; this is the same blur in the exported frame. */
export function getExportedBackgroundBlur({
	backgroundBlur,
	previewWidth = 1920,
	width,
}: {
	backgroundBlur: number;
	previewWidth?: number;
	width: number;
}) {
	return (backgroundBlur * width) / previewWidth;
}
