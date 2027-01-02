import { obscureArea } from "../../lib/obscureArea";
import type { ScreenshotAnnotation, ScreenshotDocument } from "../../lib/tauriApi";
import { isFlatTilt, normalizeTilt, type ScreenshotTilt, tiltQuad } from "./screenshotPerspective";
import { warpCanvas } from "./screenshotWarp";

export type ScreenshotPoint = { x: number; y: number };

/** "publication" is reduced afterwards, so it skips the supersampling of the original size. */
export type ScreenshotExportQuality = "original" | "publication";

const EXPORT_SUPERSAMPLE = 4;
const EXPORT_MAX_EDGE = 8192;
const EXPORT_MAX_PIXELS = 64_000_000;

let cardCanvas: HTMLCanvasElement | null = null;
let draftCanvas: HTMLCanvasElement | null = null;
let effectCanvas: HTMLCanvasElement | null = null;
let annotationCanvas: HTMLCanvasElement | null = null;

function scratchCanvas(existing: HTMLCanvasElement | null, width: number, height: number) {
	const canvas = existing ?? globalThis.document?.createElement("canvas") ?? null;
	if (!canvas) return null;
	if (canvas.width !== width) canvas.width = width;
	if (canvas.height !== height) canvas.height = height;
	return canvas;
}

// Export scratch canvases can reach 64 MP; drop their backing stores between renders.
export function releaseScreenshotScratchCanvases() {
	for (const canvas of [cardCanvas, effectCanvas, annotationCanvas]) {
		if (!canvas) continue;
		canvas.width = 0;
		canvas.height = 0;
	}
}

function exportSupersample(width: number, height: number): number {
	let scale = EXPORT_SUPERSAMPLE;
	while (
		scale > 1 &&
		(Math.max(width, height) * scale > EXPORT_MAX_EDGE ||
			width * height * scale * scale > EXPORT_MAX_PIXELS)
	) {
		scale--;
	}
	return scale;
}

const SHAPE_COLOR = "#ff3b30";
const PEN_COLOR = "#ffcc00";

function bounds(annotation: ScreenshotAnnotation) {
	return {
		x: Math.min(annotation.x, annotation.x + annotation.width),
		y: Math.min(annotation.y, annotation.y + annotation.height),
		width: Math.abs(annotation.width),
		height: Math.abs(annotation.height),
	};
}

export function drawScreenshotAnnotation(
	ctx: CanvasRenderingContext2D,
	annotation: ScreenshotAnnotation,
	padding: number,
) {
	ctx.save();
	ctx.translate(padding, padding);
	paintAnnotation(ctx, annotation);
	ctx.restore();
}

function paintAnnotation(ctx: CanvasRenderingContext2D, annotation: ScreenshotAnnotation) {
	ctx.strokeStyle =
		annotation.color ??
		(annotation.type === "pen" || annotation.type === "highlighter" ? PEN_COLOR : SHAPE_COLOR);
	ctx.fillStyle = ctx.strokeStyle;
	ctx.lineWidth = 5;
	ctx.lineCap = "round";
	ctx.lineJoin = "round";

	switch (annotation.type) {
		case "rectangle":
			ctx.strokeRect(annotation.x, annotation.y, annotation.width, annotation.height);
			break;
		case "ellipse": {
			const area = bounds(annotation);
			if (area.width > 0 && area.height > 0) {
				ctx.beginPath();
				ctx.ellipse(
					area.x + area.width / 2,
					area.y + area.height / 2,
					area.width / 2,
					area.height / 2,
					0,
					0,
					Math.PI * 2,
				);
				ctx.stroke();
			}
			break;
		}
		case "arrow": {
			const endX = annotation.x + annotation.width;
			const endY = annotation.y + annotation.height;
			const length = Math.hypot(annotation.width, annotation.height);
			if (length < 1) break;
			const angle = Math.atan2(annotation.height, annotation.width);
			const head = Math.min(20, Math.max(10, length * 0.25));
			ctx.beginPath();
			ctx.moveTo(annotation.x, annotation.y);
			ctx.lineTo(endX, endY);
			ctx.moveTo(
				endX - head * Math.cos(angle - Math.PI / 6),
				endY - head * Math.sin(angle - Math.PI / 6),
			);
			ctx.lineTo(endX, endY);
			ctx.lineTo(
				endX - head * Math.cos(angle + Math.PI / 6),
				endY - head * Math.sin(angle + Math.PI / 6),
			);
			ctx.stroke();
			break;
		}
		case "pen":
		case "highlighter": {
			const points = annotation.points ?? [];
			if (points.length === 0) break;
			if (annotation.type === "highlighter") {
				ctx.globalAlpha = 0.36;
				ctx.lineWidth = 18;
			}
			ctx.beginPath();
			ctx.moveTo(points[0].x, points[0].y);
			for (const point of points.slice(1)) ctx.lineTo(point.x, point.y);
			if (points.length === 1) {
				ctx.arc(points[0].x, points[0].y, ctx.lineWidth / 2, 0, Math.PI * 2);
				ctx.fill();
			} else {
				ctx.stroke();
			}
			break;
		}
		case "blur": {
			const area = bounds(annotation);
			if (area.width === 0 || area.height === 0) break;
			obscureArea(ctx, area);
			break;
		}
		case "text":
			if (annotation.text) {
				ctx.font = "bold 32px sans-serif";
				ctx.fillText(annotation.text, annotation.x, annotation.y);
			}
			break;
	}
}

/** In whole pixels, or what is drawn from it would be only partly painted on its edges. */
export function getScreenshotPadding({
	frame,
}: {
	frame: Pick<ScreenshotDocument["frame"], "padding">;
}) {
	return Math.round(frame.padding);
}

export function canvasSizeForDocument(
	image: HTMLImageElement,
	document: ScreenshotDocument,
): { width: number; height: number } {
	const padding = getScreenshotPadding(document);
	return {
		width: image.naturalWidth + padding * 2,
		height: image.naturalHeight + padding * 2,
	};
}

/** Gradient line matching CSS `linear-gradient(<angle>deg, ...)`: 0deg points up, clockwise. */
export function gradientLine(width: number, height: number, angle: number) {
	const radians = (angle * Math.PI) / 180;
	const dx = Math.sin(radians);
	const dy = -Math.cos(radians);
	const half = (Math.abs(width * dx) + Math.abs(height * dy)) / 2;
	const cx = width / 2;
	const cy = height / 2;
	return {
		x0: cx - dx * half,
		y0: cy - dy * half,
		x1: cx + dx * half,
		y1: cy + dy * half,
	};
}

/** Shows through the transparent parts of an image background. */
export const IMAGE_BACKGROUND_BASE = "#202124";

function paintBackground(
	ctx: CanvasRenderingContext2D,
	width: number,
	height: number,
	background: ScreenshotDocument["frame"]["background"],
	image: HTMLImageElement | undefined,
) {
	if (background.kind === "image") {
		if (!image) throw new Error("Screenshot background is not loaded");
		ctx.fillStyle = IMAGE_BACKGROUND_BASE;
		ctx.fillRect(0, 0, width, height);
		const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight);
		const w = image.naturalWidth * scale;
		const h = image.naturalHeight * scale;
		ctx.save();
		ctx.imageSmoothingEnabled = true;
		ctx.imageSmoothingQuality = "high";
		ctx.drawImage(image, (width - w) / 2, (height - h) / 2, w, h);
		ctx.restore();
		return;
	}
	if (background.kind === "gradient") {
		const line = gradientLine(width, height, background.angle);
		const gradient = ctx.createLinearGradient(line.x0, line.y0, line.x1, line.y1);
		gradient.addColorStop(0, background.from);
		gradient.addColorStop(1, background.to);
		ctx.fillStyle = gradient;
	} else {
		ctx.fillStyle = background.color;
	}
	ctx.fillRect(0, 0, width, height);
}

/** Canvas shadows ignore the transform, so supersampled renders have to scale them. */
function applyCardShadow(ctx: CanvasRenderingContext2D, shadow: number, renderScale: number) {
	ctx.shadowColor = "rgba(0,0,0,.38)";
	ctx.shadowBlur = shadow * renderScale;
	ctx.shadowOffsetY = Math.min(8, shadow / 3) * renderScale;
}

function paintCardShadow(
	ctx: CanvasRenderingContext2D,
	padding: number,
	cardWidth: number,
	cardHeight: number,
	radius: number,
	shadow: number,
	renderScale: number,
) {
	if (shadow <= 0) return;
	ctx.save();
	applyCardShadow(ctx, shadow, renderScale);
	ctx.beginPath();
	ctx.roundRect(padding, padding, cardWidth, cardHeight, radius);
	ctx.fillStyle = "#000";
	ctx.fill();
	ctx.restore();
}

function compositeDownsampled(
	ctx: CanvasRenderingContext2D,
	source: HTMLCanvasElement,
	width: number,
	height: number,
) {
	ctx.save();
	ctx.setTransform(1, 0, 0, 1, 0, 0);
	ctx.imageSmoothingEnabled = true;
	ctx.imageSmoothingQuality = "high";
	ctx.drawImage(source, 0, 0, width, height);
	ctx.restore();
}

type ScreenshotForeground = Pick<ScreenshotDocument, "annotations"> & {
	frame: Omit<ScreenshotDocument["frame"], "background">;
};

/** Draws the capture on a transparent canvas; the editor shows the background in its own layer. */
export function drawScreenshotPreview(
	canvas: HTMLCanvasElement,
	image: HTMLImageElement,
	document: ScreenshotForeground,
) {
	drawScreenshot(canvas, image, document, 1, () => undefined);
}

/** Draws the finished capture. Image backgrounds need the original in `backgroundImage`. */
export function drawScreenshotExport(
	canvas: HTMLCanvasElement,
	image: HTMLImageElement,
	document: ScreenshotDocument,
	quality: ScreenshotExportQuality,
	backgroundImage?: HTMLImageElement,
) {
	const { width, height } = canvasSizeForDocument(image, document);
	const renderScale = quality === "original" ? exportSupersample(width, height) : 1;
	drawScreenshot(canvas, image, document, renderScale, (ctx) =>
		paintBackground(ctx, width, height, document.frame.background, backgroundImage),
	);
}

function drawScreenshot(
	canvas: HTMLCanvasElement,
	image: HTMLImageElement,
	document: ScreenshotForeground,
	renderScale: number,
	fillBackground: (ctx: CanvasRenderingContext2D) => void,
) {
	const { radius, shadow } = document.frame;
	const padding = getScreenshotPadding(document);
	const cardWidth = image.naturalWidth;
	const cardHeight = image.naturalHeight;
	const width = cardWidth + padding * 2;
	const height = cardHeight + padding * 2;
	if (canvas.width !== width) canvas.width = width;
	if (canvas.height !== height) canvas.height = height;
	const ctx = canvas.getContext("2d");
	if (!ctx) return;
	ctx.setTransform(1, 0, 0, 1, 0, 0);
	ctx.clearRect(0, 0, width, height);

	const tilt = normalizeTilt(document.frame.tilt);

	if (isFlatTilt(tilt)) {
		if (renderScale > 1) {
			effectCanvas = scratchCanvas(effectCanvas, width * renderScale, height * renderScale);
			const effectCtx = effectCanvas?.getContext("2d");
			if (!effectCanvas || !effectCtx) return;
			effectCtx.setTransform(1, 0, 0, 1, 0, 0);
			effectCtx.clearRect(0, 0, effectCanvas.width, effectCanvas.height);
			effectCtx.setTransform(renderScale, 0, 0, renderScale, 0, 0);
			fillBackground(effectCtx);
			paintCardShadow(effectCtx, padding, cardWidth, cardHeight, radius, shadow, renderScale);
			compositeDownsampled(ctx, effectCanvas, width, height);
		} else {
			fillBackground(ctx);
			paintCardShadow(ctx, padding, cardWidth, cardHeight, radius, shadow, 1);
		}

		ctx.save();
		ctx.beginPath();
		ctx.roundRect(padding, padding, cardWidth, cardHeight, radius);
		ctx.clip();
		ctx.imageSmoothingEnabled = false;
		ctx.drawImage(image, padding, padding);
		ctx.restore();

		if (renderScale > 1 && document.annotations.length > 0) {
			annotationCanvas = scratchCanvas(
				annotationCanvas,
				width * renderScale,
				height * renderScale,
			);
			const annotationCtx = annotationCanvas?.getContext("2d");
			// The picture is already there: stopping here would save it without its covered areas.
			if (!annotationCanvas || !annotationCtx) {
				throw new Error("Failed to create the canvas for annotations");
			}
			annotationCtx.setTransform(1, 0, 0, 1, 0, 0);
			annotationCtx.clearRect(0, 0, annotationCanvas.width, annotationCanvas.height);
			annotationCtx.setTransform(renderScale, 0, 0, renderScale, 0, 0);
			annotationCtx.imageSmoothingEnabled = true;
			annotationCtx.imageSmoothingQuality = "high";
			for (const annotation of document.annotations) {
				// Also straight on the picture, as reducing the layer softens the edges of the cover.
				if (annotation.type === "blur") drawScreenshotAnnotation(ctx, annotation, padding);
				drawScreenshotAnnotation(annotationCtx, annotation, padding);
			}
			compositeDownsampled(ctx, annotationCanvas, width, height);
		} else {
			for (const annotation of document.annotations) {
				drawScreenshotAnnotation(ctx, annotation, padding);
			}
		}
		return;
	}

	if (renderScale > 1) {
		effectCanvas = scratchCanvas(effectCanvas, width * renderScale, height * renderScale);
		const effectCtx = effectCanvas?.getContext("2d");
		if (!effectCanvas || !effectCtx) return;
		effectCtx.setTransform(1, 0, 0, 1, 0, 0);
		effectCtx.clearRect(0, 0, effectCanvas.width, effectCanvas.height);
		effectCtx.setTransform(renderScale, 0, 0, renderScale, 0, 0);
		fillBackground(effectCtx);
		compositeDownsampled(ctx, effectCanvas, width, height);
	} else {
		fillBackground(ctx);
	}
	const physicalCardW = cardWidth * renderScale;
	const physicalCardH = cardHeight * renderScale;
	cardCanvas = scratchCanvas(cardCanvas, physicalCardW, physicalCardH);
	const cardCtx = cardCanvas?.getContext("2d");
	if (!cardCanvas || !cardCtx) return;
	cardCtx.setTransform(1, 0, 0, 1, 0, 0);
	cardCtx.clearRect(0, 0, physicalCardW, physicalCardH);
	cardCtx.setTransform(renderScale, 0, 0, renderScale, 0, 0);
	cardCtx.save();
	cardCtx.beginPath();
	cardCtx.roundRect(0, 0, cardWidth, cardHeight, radius);
	cardCtx.clip();
	cardCtx.imageSmoothingEnabled = false;
	cardCtx.drawImage(image, 0, 0);
	cardCtx.restore();
	for (const annotation of document.annotations) {
		drawScreenshotAnnotation(cardCtx, annotation, 0);
	}
	cardCtx.setTransform(1, 0, 0, 1, 0, 0);
	const warped = warpCanvas(
		cardCanvas,
		tiltQuad(physicalCardW, physicalCardH, tilt),
		physicalCardW,
		physicalCardH,
	);
	if (!warped) return;
	if (renderScale > 1) {
		effectCanvas = scratchCanvas(effectCanvas, width * renderScale, height * renderScale);
		const effectCtx = effectCanvas?.getContext("2d");
		if (!effectCanvas || !effectCtx) return;
		effectCtx.setTransform(1, 0, 0, 1, 0, 0);
		effectCtx.clearRect(0, 0, effectCanvas.width, effectCanvas.height);
		effectCtx.save();
		if (shadow > 0) applyCardShadow(effectCtx, shadow, renderScale);
		effectCtx.imageSmoothingEnabled = false;
		effectCtx.drawImage(warped, padding * renderScale, padding * renderScale);
		effectCtx.restore();
		compositeDownsampled(ctx, effectCanvas, width, height);
	} else {
		ctx.save();
		if (shadow > 0) applyCardShadow(ctx, shadow, 1);
		ctx.imageSmoothingEnabled = false;
		ctx.drawImage(warped, padding, padding);
		ctx.restore();
	}
}

export function drawScreenshotDraft(
	canvas: HTMLCanvasElement,
	annotation: ScreenshotAnnotation | null,
	image: HTMLImageElement,
	padding: number,
	tilt?: ScreenshotTilt,
) {
	const ctx = canvas.getContext("2d");
	if (!ctx) return;
	ctx.setTransform(1, 0, 0, 1, 0, 0);
	ctx.clearRect(0, 0, canvas.width, canvas.height);
	if (!annotation) return;

	if (!tilt || isFlatTilt(tilt)) {
		drawScreenshotAnnotation(ctx, annotation, padding);
		return;
	}
	const width = image.naturalWidth;
	const height = image.naturalHeight;
	draftCanvas = scratchCanvas(draftCanvas, width, height);
	const draftCtx = draftCanvas?.getContext("2d");
	if (!draftCanvas || !draftCtx) return;
	draftCtx.clearRect(0, 0, width, height);
	draftCtx.save();
	draftCtx.beginPath();
	draftCtx.rect(0, 0, width, height);
	draftCtx.clip();
	drawScreenshotAnnotation(draftCtx, annotation, 0);
	draftCtx.restore();
	const warped = warpCanvas(draftCanvas, tiltQuad(width, height, tilt), width, height);
	if (warped) ctx.drawImage(warped, padding, padding);
}
