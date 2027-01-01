import { blurPixels } from "./gaussianBlur";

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
	const scale = Math.min(1, MAX_WORKING_BLUR / blur);
	scratch.width = Math.max(1, Math.round(canvas.width * scale));
	scratch.height = Math.max(1, Math.round(canvas.height * scale));
	const scratchContext = scratch.getContext("2d", { willReadFrequently: true });
	const context = canvas.getContext("2d");
	if (!scratchContext || !context) return;
	const { x, y, width, height } = coverRect(source, scratch);
	scratchContext.imageSmoothingQuality = "high";
	scratchContext.drawImage(image, x, y, width, height);
	context.imageSmoothingQuality = "high";
	try {
		const pixels = scratchContext.getImageData(0, 0, scratch.width, scratch.height);
		blurPixels(pixels.data, scratch.width, scratch.height, blur * scale);
		scratchContext.putImageData(pixels, 0, 0);
	} catch (error) {
		// Images from another origin cannot be read. The small copy is still a soft background.
		console.warn("Failed to blur the background:", error);
	}
	context.drawImage(scratch, 0, 0, canvas.width, canvas.height);
	scratch.width = scratch.height = 0;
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
