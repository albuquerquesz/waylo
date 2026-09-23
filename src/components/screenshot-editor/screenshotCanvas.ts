import type { ScreenshotAnnotation, ScreenshotDocument } from "../../lib/tauriApi";

export type ScreenshotPoint = { x: number; y: number };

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

export function drawScreenshotDocument(
	canvas: HTMLCanvasElement,
	image: HTMLImageElement,
	document: ScreenshotDocument,
) {
	const { padding, background, radius, shadow } = document.frame;
	const width = image.naturalWidth + padding * 2;
	const height = image.naturalHeight + padding * 2;
	if (canvas.width !== width) canvas.width = width;
	if (canvas.height !== height) canvas.height = height;
	const ctx = canvas.getContext("2d");
	if (!ctx) return;
	ctx.clearRect(0, 0, width, height);
	if (background.kind === "gradient") {
		const gradient = ctx.createLinearGradient(0, 0, width, height);
		gradient.addColorStop(0, background.from);
		gradient.addColorStop(1, background.to);
		ctx.fillStyle = gradient;
	} else {
		ctx.fillStyle = background.color;
	}
	ctx.fillRect(0, 0, width, height);
	ctx.save();
	ctx.shadowColor = "rgba(0,0,0,.38)";
	ctx.shadowBlur = shadow;
	ctx.shadowOffsetY = 8;
	ctx.beginPath();
	ctx.roundRect(padding, padding, image.naturalWidth, image.naturalHeight, radius);
	ctx.clip();
	ctx.drawImage(image, padding, padding);
	ctx.restore();
	for (const annotation of document.annotations) {
		drawScreenshotAnnotation(ctx, annotation, image, padding);
	}
}

export function drawScreenshotDraft(
	canvas: HTMLCanvasElement,
	annotation: ScreenshotAnnotation | null,
	image: HTMLImageElement,
	padding: number,
) {
	const ctx = canvas.getContext("2d");
	if (!ctx) return;
	ctx.clearRect(0, 0, canvas.width, canvas.height);
	if (annotation) drawScreenshotAnnotation(ctx, annotation, image, padding);
}
