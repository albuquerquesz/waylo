import type { ScreenshotAnnotation, ScreenshotDocument } from "../../lib/tauriApi";
import { isFlatTilt, normalizeTilt, type ScreenshotTilt, tiltQuad } from "./screenshotPerspective";
import { warpCanvas } from "./screenshotWarp";

export type ScreenshotPoint = { x: number; y: number };

const EXPORT_MAX_EDGE = 8192;
const EXPORT_MIN_SCALE = 2;
const EXPORT_MAX_SCALE = 4;
const EXPORT_TARGET_EDGE = 1600;

let cardCanvas: HTMLCanvasElement | null = null;
let draftCanvas: HTMLCanvasElement | null = null;

function scratchCanvas(existing: HTMLCanvasElement | null, width: number, height: number) {
	const canvas = existing ?? globalThis.document?.createElement("canvas") ?? null;
	if (!canvas) return null;
	if (canvas.width !== width) canvas.width = width;
	if (canvas.height !== height) canvas.height = height;
	return canvas;
}

/**
 * Integer export scale: small frames go up to 4x so the long edge reaches ~1600px, large ones
 * stay at 2x, and anything that would exceed canvas / WebGL limits drops down.
 */
export function exportScale(logicalWidth: number, logicalHeight: number): number {
	const maxEdge = Math.max(logicalWidth, logicalHeight);
	if (!Number.isFinite(maxEdge) || maxEdge <= 0) return 1;
	let scale = Math.min(
		EXPORT_MAX_SCALE,
		Math.max(EXPORT_MIN_SCALE, Math.ceil(EXPORT_TARGET_EDGE / maxEdge)),
	);
	while (scale > 1 && maxEdge * scale > EXPORT_MAX_EDGE) scale--;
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
	image: HTMLImageElement,
	padding: number,
) {
	ctx.save();
	ctx.translate(padding, padding);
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
	ctx.restore();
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

/**
 * `source` is an optional pre-upscaled copy of `image` (exactly `scale` times its size), drawn 1:1
 * onto the scaled canvas instead of letting the browser stretch the original.
 */
export function drawScreenshotDocument(
	canvas: HTMLCanvasElement,
	image: HTMLImageElement,
	document: ScreenshotDocument,
	scale = 1,
	source?: CanvasImageSource,
) {
	const drawScale = Number.isFinite(scale) && scale >= 1 ? Math.floor(scale) : 1;
	const { padding, background, radius, shadow } = document.frame;
	const cardWidth = image.naturalWidth;
	const cardHeight = image.naturalHeight;
	const width = cardWidth + padding * 2;
	const height = cardHeight + padding * 2;
	const pixelWidth = width * drawScale;
	const pixelHeight = height * drawScale;
	if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
	if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
	const ctx = canvas.getContext("2d");
	if (!ctx) return;
	ctx.setTransform(1, 0, 0, 1, 0, 0);
	ctx.clearRect(0, 0, pixelWidth, pixelHeight);
	ctx.setTransform(drawScale, 0, 0, drawScale, 0, 0);
	ctx.imageSmoothingEnabled = true;
	ctx.imageSmoothingQuality = "high";
	const drawCardImage = (target: CanvasRenderingContext2D, x: number, y: number) => {
		if (source) target.drawImage(source, x, y, cardWidth, cardHeight);
		else target.drawImage(image, x, y);
	};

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

	const tilt = normalizeTilt(document.frame.tilt);
	const applyShadow = () => {
		ctx.shadowColor = "rgba(0,0,0,.38)";
		ctx.shadowBlur = shadow;
		ctx.shadowOffsetY = 8;
	};

	if (isFlatTilt(tilt)) {
		ctx.save();
		applyShadow();
		ctx.beginPath();
		ctx.roundRect(padding, padding, cardWidth, cardHeight, radius);
		ctx.fillStyle = "#000";
		ctx.fill();
		ctx.restore();
		ctx.save();
		ctx.beginPath();
		ctx.roundRect(padding, padding, cardWidth, cardHeight, radius);
		ctx.clip();
		drawCardImage(ctx, padding, padding);
		ctx.restore();
		for (const annotation of document.annotations) {
			drawScreenshotAnnotation(ctx, annotation, image, padding);
		}
		return;
	}

	const physicalCardW = cardWidth * drawScale;
	const physicalCardH = cardHeight * drawScale;
	cardCanvas = scratchCanvas(cardCanvas, physicalCardW, physicalCardH);
	const cardCtx = cardCanvas?.getContext("2d");
	if (!cardCanvas || !cardCtx) return;
	cardCtx.setTransform(1, 0, 0, 1, 0, 0);
	cardCtx.clearRect(0, 0, physicalCardW, physicalCardH);
	cardCtx.setTransform(drawScale, 0, 0, drawScale, 0, 0);
	cardCtx.save();
	cardCtx.beginPath();
	cardCtx.roundRect(0, 0, cardWidth, cardHeight, radius);
	cardCtx.clip();
	cardCtx.imageSmoothingEnabled = true;
	cardCtx.imageSmoothingQuality = "high";
	drawCardImage(cardCtx, 0, 0);
	cardCtx.restore();
	for (const annotation of document.annotations) {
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
	ctx.setTransform(1, 0, 0, 1, 0, 0);
	ctx.save();
	ctx.shadowColor = "rgba(0,0,0,.38)";
	ctx.shadowBlur = shadow * drawScale;
	ctx.shadowOffsetY = 8 * drawScale;
	ctx.imageSmoothingEnabled = false;
	ctx.drawImage(warped, padding * drawScale, padding * drawScale);
	ctx.restore();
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
