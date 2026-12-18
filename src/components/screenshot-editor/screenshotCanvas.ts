import { getScreenshotBackgroundImage } from "./screenshotBackgrounds";
import { getBlurTile, isTiledBlur, releaseBlurTiles } from "./screenshotBlur";
import type { ScreenshotAnnotation, ScreenshotDocument } from "../../lib/tauriApi";
import {
	computeDeviceLayout,
	type DeviceLayout,
	getCachedDeviceChrome,
	normalizeScreenshotDevice,
} from "./screenshotDevices";
import { isFlatTilt, normalizeTilt, type ScreenshotTilt, tiltQuad } from "./screenshotPerspective";
import { warpCanvas } from "./screenshotWarp";

export type ScreenshotPoint = { x: number; y: number };

export type ScreenshotRenderQuality = "preview" | "export" | "publication";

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
	releaseBlurTiles();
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

// New blur regions are painted from the shared tile right after the base image.
function overlayAnnotations(annotations: ScreenshotAnnotation[]) {
	return annotations.filter((annotation) => !isTiledBlur(annotation));
}

/** Paints one new-style blur region; `ctx` is already in source pixel coordinates. */
function paintBlurRegion(
	ctx: CanvasRenderingContext2D,
	annotation: ScreenshotAnnotation,
	image: HTMLImageElement,
) {
	const tile = getBlurTile(image, annotation);
	if (!tile) return;
	const { x, y, width, height } = tile.region;
	ctx.save();
	// The region is already clamped to the image, so this also bounds the ellipse.
	ctx.beginPath();
	ctx.rect(x, y, width, height);
	ctx.clip();
	if (annotation.shape === "ellipse") {
		const area = bounds(annotation);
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
		ctx.clip();
	}
	ctx.imageSmoothingEnabled = false;
	ctx.drawImage(tile.canvas, 0, 0, width, height, x, y, width, height);
	ctx.restore();
}

/**
 * Paints every new-style blur region at the image origin (`offsetX`, `offsetY`, `scale`).
 * Shared by the flat, tilt and device paths so preview and export use the same tile pixels.
 */
function paintBlurRegions(
	ctx: CanvasRenderingContext2D,
	annotations: ScreenshotAnnotation[],
	image: HTMLImageElement,
	offsetX: number,
	offsetY: number,
	scale = 1,
) {
	const regions = annotations.filter(isTiledBlur);
	if (regions.length === 0) return;
	ctx.save();
	ctx.translate(offsetX, offsetY);
	if (scale !== 1) ctx.scale(scale, scale);
	for (const annotation of regions) paintBlurRegion(ctx, annotation, image);
	ctx.restore();
}

export function drawScreenshotAnnotation(
	ctx: CanvasRenderingContext2D,
	annotation: ScreenshotAnnotation,
	image: HTMLImageElement,
	padding: number,
) {
	ctx.save();
	ctx.translate(padding, padding);
	paintAnnotation(ctx, annotation, image);
	ctx.restore();
}

function paintAnnotation(
	ctx: CanvasRenderingContext2D,
	annotation: ScreenshotAnnotation,
	image: HTMLImageElement,
) {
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
			if (isTiledBlur(annotation)) {
				paintBlurRegion(ctx, annotation, image);
				break;
			}
			const area = bounds(annotation);
			if (area.width === 0 || area.height === 0) break;
			ctx.beginPath();
			ctx.rect(area.x, area.y, area.width, area.height);
			ctx.clip();
			ctx.filter = "blur(14px)";
			ctx.drawImage(image, 0, 0);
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

function drawAnnotationInDeviceLayout(
	ctx: CanvasRenderingContext2D,
	annotation: ScreenshotAnnotation,
	image: HTMLImageElement,
	layout: DeviceLayout,
) {
	ctx.save();
	ctx.translate(layout.imageX, layout.imageY);
	ctx.scale(layout.placement.scale, layout.placement.scale);
	paintAnnotation(ctx, annotation, image);
	ctx.restore();
}

export function canvasSizeForDocument(
	image: HTMLImageElement,
	document: ScreenshotDocument,
): { width: number; height: number } {
	const device = normalizeScreenshotDevice(document.frame.device);
	if (!device) {
		return {
			width: image.naturalWidth + document.frame.padding * 2,
			height: image.naturalHeight + document.frame.padding * 2,
		};
	}
	const layout = computeDeviceLayout(
		image.naturalWidth,
		image.naturalHeight,
		document.frame.padding,
		device,
	);
	return { width: layout.canvasWidth, height: layout.canvasHeight };
}

function clipDeviceScreen(ctx: CanvasRenderingContext2D, layout: DeviceLayout) {
	ctx.beginPath();
	if (layout.template.model === "macbook") {
		// The PNG supplies the actual corners and notch; its bottom cutout is square.
		ctx.rect(layout.screenX, layout.screenY, layout.screenWidth, layout.screenHeight);
	} else {
		ctx.roundRect(
			layout.screenX,
			layout.screenY,
			layout.screenWidth,
			layout.screenHeight,
			layout.screenRadius,
		);
	}
	ctx.clip();
}

function paintDeviceContent(
	ctx: CanvasRenderingContext2D,
	image: HTMLImageElement,
	document: ScreenshotDocument,
	layout: DeviceLayout,
) {
	const model = layout.template.model;
	const chrome = getCachedDeviceChrome(model);

	ctx.save();
	clipDeviceScreen(ctx, layout);
	ctx.fillStyle = "#000";
	ctx.fillRect(layout.screenX, layout.screenY, layout.screenWidth, layout.screenHeight);
	ctx.imageSmoothingEnabled = layout.placement.scale < 0.999;
	ctx.imageSmoothingQuality = "high";
	ctx.drawImage(
		image,
		Math.round(layout.imageX),
		Math.round(layout.imageY),
		Math.round(layout.placement.width),
		Math.round(layout.placement.height),
	);
	paintBlurRegions(
		ctx,
		document.annotations,
		image,
		layout.imageX,
		layout.imageY,
		layout.placement.scale,
	);
	for (const annotation of overlayAnnotations(document.annotations)) {
		drawAnnotationInDeviceLayout(ctx, annotation, image, layout);
	}
	ctx.restore();

	if (chrome) {
		ctx.imageSmoothingEnabled = true;
		ctx.imageSmoothingQuality = "high";
		ctx.drawImage(
			chrome,
			layout.deviceX,
			layout.deviceY,
			layout.deviceWidth,
			layout.deviceHeight,
		);
	}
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

function paintBackground(
	ctx: CanvasRenderingContext2D,
	width: number,
	height: number,
	background: ScreenshotDocument["frame"]["background"],
) {
	if (background.kind === "image") {
		const image = getScreenshotBackgroundImage(background.src);
		ctx.fillStyle = "#202124";
		ctx.fillRect(0, 0, width, height);
		if (image) {
			const scale = Math.max(width / image.naturalWidth, height / image.naturalHeight);
			const w = image.naturalWidth * scale;
			const h = image.naturalHeight * scale;
			ctx.save();
			ctx.imageSmoothingEnabled = true;
			ctx.imageSmoothingQuality = "high";
			ctx.drawImage(image, (width - w) / 2, (height - h) / 2, w, h);
			ctx.restore();
		}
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

function paintCardShadow(
	ctx: CanvasRenderingContext2D,
	padding: number,
	cardWidth: number,
	cardHeight: number,
	radius: number,
	shadow: number,
) {
	ctx.save();
	ctx.shadowColor = "rgba(0,0,0,.38)";
	ctx.shadowBlur = shadow;
	ctx.shadowOffsetY = 8;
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

export function drawScreenshotDocument(
	canvas: HTMLCanvasElement,
	image: HTMLImageElement,
	document: ScreenshotDocument,
	quality: ScreenshotRenderQuality = "preview",
) {
	const device = normalizeScreenshotDevice(document.frame.device);
	if (device) {
		drawScreenshotDocumentWithDevice(canvas, image, document, device, quality);
		return;
	}

	const { padding, background, radius, shadow } = document.frame;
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
	const renderScale = quality === "export" ? exportSupersample(width, height) : 1;

	if (isFlatTilt(tilt)) {
		if (renderScale > 1) {
			effectCanvas = scratchCanvas(effectCanvas, width * renderScale, height * renderScale);
			const effectCtx = effectCanvas?.getContext("2d");
			if (!effectCanvas || !effectCtx) return;
			effectCtx.setTransform(1, 0, 0, 1, 0, 0);
			effectCtx.clearRect(0, 0, effectCanvas.width, effectCanvas.height);
			effectCtx.setTransform(renderScale, 0, 0, renderScale, 0, 0);
			paintBackground(effectCtx, width, height, background);
			paintCardShadow(effectCtx, padding, cardWidth, cardHeight, radius, shadow);
			compositeDownsampled(ctx, effectCanvas, width, height);
		} else {
			paintBackground(ctx, width, height, background);
			paintCardShadow(ctx, padding, cardWidth, cardHeight, radius, shadow);
		}

		ctx.save();
		ctx.beginPath();
		ctx.roundRect(padding, padding, cardWidth, cardHeight, radius);
		ctx.clip();
		ctx.imageSmoothingEnabled = false;
		ctx.drawImage(image, padding, padding);
		paintBlurRegions(ctx, document.annotations, image, padding, padding);
		ctx.restore();

		const overlays = overlayAnnotations(document.annotations);
		if (renderScale > 1 && overlays.length > 0) {
			annotationCanvas = scratchCanvas(
				annotationCanvas,
				width * renderScale,
				height * renderScale,
			);
			const annotationCtx = annotationCanvas?.getContext("2d");
			if (!annotationCanvas || !annotationCtx) return;
			annotationCtx.setTransform(1, 0, 0, 1, 0, 0);
			annotationCtx.clearRect(0, 0, annotationCanvas.width, annotationCanvas.height);
			annotationCtx.setTransform(renderScale, 0, 0, renderScale, 0, 0);
			annotationCtx.imageSmoothingEnabled = true;
			annotationCtx.imageSmoothingQuality = "high";
			for (const annotation of overlays) {
				drawScreenshotAnnotation(annotationCtx, annotation, image, padding);
			}
			compositeDownsampled(ctx, annotationCanvas, width, height);
		} else {
			for (const annotation of overlays) {
				drawScreenshotAnnotation(ctx, annotation, image, padding);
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
		paintBackground(effectCtx, width, height, background);
		compositeDownsampled(ctx, effectCanvas, width, height);
	} else {
		paintBackground(ctx, width, height, background);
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
	paintBlurRegions(cardCtx, document.annotations, image, 0, 0);
	cardCtx.restore();
	for (const annotation of overlayAnnotations(document.annotations)) {
		drawScreenshotAnnotation(cardCtx, annotation, image, 0);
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
		effectCtx.shadowColor = "rgba(0,0,0,.38)";
		effectCtx.shadowBlur = shadow * renderScale;
		effectCtx.shadowOffsetY = 8 * renderScale;
		effectCtx.imageSmoothingEnabled = false;
		effectCtx.drawImage(warped, padding * renderScale, padding * renderScale);
		effectCtx.restore();
		compositeDownsampled(ctx, effectCanvas, width, height);
	} else {
		ctx.save();
		ctx.shadowColor = "rgba(0,0,0,.38)";
		ctx.shadowBlur = shadow;
		ctx.shadowOffsetY = 8;
		ctx.imageSmoothingEnabled = false;
		ctx.drawImage(warped, padding, padding);
		ctx.restore();
	}
}

function drawScreenshotDocumentWithDevice(
	canvas: HTMLCanvasElement,
	image: HTMLImageElement,
	document: ScreenshotDocument,
	device: NonNullable<ReturnType<typeof normalizeScreenshotDevice>>,
	quality: ScreenshotRenderQuality,
) {
	const { padding, background, shadow } = document.frame;
	const layout = computeDeviceLayout(image.naturalWidth, image.naturalHeight, padding, device);
	const width = layout.canvasWidth;
	const height = layout.canvasHeight;
	if (canvas.width !== width) canvas.width = width;
	if (canvas.height !== height) canvas.height = height;
	const ctx = canvas.getContext("2d");
	if (!ctx) return;
	ctx.setTransform(1, 0, 0, 1, 0, 0);
	ctx.clearRect(0, 0, width, height);

	const tilt = normalizeTilt(document.frame.tilt);
	const renderScale = quality === "export" ? exportSupersample(width, height) : 1;

	if (isFlatTilt(tilt)) {
		paintBackground(ctx, width, height, background);
		paintDeviceContent(ctx, image, document, layout);
		return;
	}

	if (renderScale > 1) {
		effectCanvas = scratchCanvas(effectCanvas, width * renderScale, height * renderScale);
		const effectCtx = effectCanvas?.getContext("2d");
		if (!effectCanvas || !effectCtx) return;
		effectCtx.setTransform(1, 0, 0, 1, 0, 0);
		effectCtx.clearRect(0, 0, effectCanvas.width, effectCanvas.height);
		effectCtx.setTransform(renderScale, 0, 0, renderScale, 0, 0);
		paintBackground(effectCtx, width, height, background);
		compositeDownsampled(ctx, effectCanvas, width, height);
	} else {
		paintBackground(ctx, width, height, background);
	}

	const physicalW = layout.deviceWidth * renderScale;
	const physicalH = layout.deviceHeight * renderScale;
	cardCanvas = scratchCanvas(cardCanvas, physicalW, physicalH);
	const cardCtx = cardCanvas?.getContext("2d");
	if (!cardCanvas || !cardCtx) return;
	cardCtx.setTransform(1, 0, 0, 1, 0, 0);
	cardCtx.clearRect(0, 0, physicalW, physicalH);
	cardCtx.setTransform(renderScale, 0, 0, renderScale, 0, 0);

	const deviceLocalLayout: DeviceLayout = {
		...layout,
		padding: 0,
		canvasWidth: layout.deviceWidth,
		canvasHeight: layout.deviceHeight,
		deviceX: 0,
		deviceY: 0,
		screenX: layout.screenX - layout.deviceX,
		screenY: layout.screenY - layout.deviceY,
		imageX: layout.imageX - layout.deviceX,
		imageY: layout.imageY - layout.deviceY,
	};
	paintDeviceContent(cardCtx, image, document, deviceLocalLayout);
	cardCtx.setTransform(1, 0, 0, 1, 0, 0);
	const warped = warpCanvas(
		cardCanvas,
		tiltQuad(physicalW, physicalH, tilt),
		physicalW,
		physicalH,
	);
	if (!warped) return;
	if (renderScale > 1) {
		effectCanvas = scratchCanvas(effectCanvas, width * renderScale, height * renderScale);
		const effectCtx = effectCanvas?.getContext("2d");
		if (!effectCanvas || !effectCtx) return;
		effectCtx.setTransform(1, 0, 0, 1, 0, 0);
		effectCtx.clearRect(0, 0, effectCanvas.width, effectCanvas.height);
		effectCtx.save();
		effectCtx.shadowColor = "rgba(0,0,0,.38)";
		effectCtx.shadowBlur = shadow * renderScale;
		effectCtx.shadowOffsetY = 8 * renderScale;
		effectCtx.imageSmoothingEnabled = false;
		effectCtx.drawImage(warped, layout.deviceX * renderScale, layout.deviceY * renderScale);
		effectCtx.restore();
		compositeDownsampled(ctx, effectCanvas, width, height);
	} else {
		ctx.save();
		ctx.shadowColor = "rgba(0,0,0,.38)";
		ctx.shadowBlur = shadow;
		ctx.shadowOffsetY = 8;
		ctx.imageSmoothingEnabled = false;
		ctx.drawImage(warped, layout.deviceX, layout.deviceY);
		ctx.restore();
	}
}

export function drawScreenshotDraft(
	canvas: HTMLCanvasElement,
	annotation: ScreenshotAnnotation | null,
	image: HTMLImageElement,
	padding: number,
	tilt?: ScreenshotTilt,
	layout?: DeviceLayout | null,
) {
	const ctx = canvas.getContext("2d");
	if (!ctx) return;
	ctx.setTransform(1, 0, 0, 1, 0, 0);
	ctx.clearRect(0, 0, canvas.width, canvas.height);
	if (!annotation) return;

	if (layout) {
		if (!tilt || isFlatTilt(tilt)) {
			ctx.save();
			clipDeviceScreen(ctx, layout);
			drawAnnotationInDeviceLayout(ctx, annotation, image, layout);
			ctx.restore();
			return;
		}
		const width = layout.deviceWidth;
		const height = layout.deviceHeight;
		draftCanvas = scratchCanvas(draftCanvas, width, height);
		const draftCtx = draftCanvas?.getContext("2d");
		if (!draftCanvas || !draftCtx) return;
		draftCtx.clearRect(0, 0, width, height);
		const local: DeviceLayout = {
			...layout,
			padding: 0,
			canvasWidth: width,
			canvasHeight: height,
			deviceX: 0,
			deviceY: 0,
			screenX: layout.screenX - layout.deviceX,
			screenY: layout.screenY - layout.deviceY,
			imageX: layout.imageX - layout.deviceX,
			imageY: layout.imageY - layout.deviceY,
		};
		draftCtx.save();
		clipDeviceScreen(draftCtx, local);
		drawAnnotationInDeviceLayout(draftCtx, annotation, image, local);
		draftCtx.restore();
		const warped = warpCanvas(draftCanvas, tiltQuad(width, height, tilt), width, height);
		if (warped) ctx.drawImage(warped, layout.deviceX, layout.deviceY);
		return;
	}

	if (!tilt || isFlatTilt(tilt)) {
		drawScreenshotAnnotation(ctx, annotation, image, padding);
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
	drawScreenshotAnnotation(draftCtx, annotation, image, 0);
	draftCtx.restore();
	const warped = warpCanvas(draftCanvas, tiltQuad(width, height, tilt), width, height);
	if (warped) ctx.drawImage(warped, padding, padding);
}
