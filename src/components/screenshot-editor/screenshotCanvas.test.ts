import { describe, expect, it, vi } from "vitest";
import type { ScreenshotAnnotation, ScreenshotDocument } from "../../lib/tauriApi";
import { drawScreenshotDocument, drawScreenshotDraft } from "./screenshotCanvas";

function createMockContext() {
	return {
		beginPath: vi.fn(),
		moveTo: vi.fn(),
		lineTo: vi.fn(),
		stroke: vi.fn(),
		strokeRect: vi.fn(),
		fill: vi.fn(),
		fillRect: vi.fn(),
		fillText: vi.fn(),
		ellipse: vi.fn(),
		arc: vi.fn(),
		rect: vi.fn(),
		clip: vi.fn(),
		drawImage: vi.fn(),
		roundRect: vi.fn(),
		save: vi.fn(),
		restore: vi.fn(),
		translate: vi.fn(),
		clearRect: vi.fn(),
		strokeStyle: "",
		fillStyle: "",
		lineWidth: 0,
		lineCap: "",
		lineJoin: "",
		globalAlpha: 1,
		filter: "",
		font: "",
		shadowColor: "",
		shadowBlur: 0,
		shadowOffsetY: 0,
	};
}

function createMockCanvas(width = 0, height = 0) {
	const context = createMockContext();
	return {
		width,
		height,
		context,
		getContext: vi.fn(() => context),
	};
}

function createImage(width = 200, height = 100) {
	return { naturalWidth: width, naturalHeight: height } as HTMLImageElement;
}

describe("screenshotCanvas", () => {
	it("strokes a live rectangle draft in the selected color without redrawing the screenshot", () => {
		const canvas = createMockCanvas(296, 196);
		const annotation: ScreenshotAnnotation = {
			id: "preview",
			type: "rectangle",
			x: 10,
			y: 12,
			width: 40,
			height: 24,
			color: "#0a84ff",
		};

		drawScreenshotDraft(canvas as unknown as HTMLCanvasElement, annotation, createImage(), 48);

		expect(canvas.context.clearRect).toHaveBeenCalledWith(0, 0, 296, 196);
		expect(canvas.context.drawImage).not.toHaveBeenCalled();
		expect(canvas.context.translate).toHaveBeenCalledWith(48, 48);
		expect(canvas.context.strokeStyle).toBe("#0a84ff");
		expect(canvas.context.strokeRect).toHaveBeenCalledWith(10, 12, 40, 24);
	});

	it("draws a live pen stroke through the recorded points", () => {
		const canvas = createMockCanvas(296, 196);
		const annotation: ScreenshotAnnotation = {
			id: "preview",
			type: "pen",
			x: 4,
			y: 8,
			width: 12,
			height: 6,
			points: [
				{ x: 4, y: 8 },
				{ x: 10, y: 11 },
				{ x: 16, y: 14 },
			],
			color: "#34c759",
		};

		drawScreenshotDraft(canvas as unknown as HTMLCanvasElement, annotation, createImage(), 48);

		expect(canvas.context.strokeStyle).toBe("#34c759");
		expect(canvas.context.moveTo).toHaveBeenCalledWith(4, 8);
		expect(canvas.context.lineTo).toHaveBeenCalledWith(10, 11);
		expect(canvas.context.lineTo).toHaveBeenCalledWith(16, 14);
		expect(canvas.context.stroke).toHaveBeenCalled();
	});

	it("keeps committed annotations on the base canvas after the draft layer is cleared", () => {
		const canvas = createMockCanvas();
		const image = createImage();
		const document: ScreenshotDocument = {
			version: 1,
			source: { path: "image.png", width: 200, height: 100 },
			frame: {
				padding: 48,
				radius: 18,
				shadow: 24,
				background: { kind: "solid", color: "#202124" },
			},
			annotations: [
				{
					id: "rectangle-1",
					type: "rectangle",
					x: 8,
					y: 9,
					width: 30,
					height: 18,
					color: "#ff3b30",
				},
			],
		};

		drawScreenshotDocument(canvas as unknown as HTMLCanvasElement, image, document);
		expect(canvas.width).toBe(296);
		expect(canvas.height).toBe(196);
		expect(canvas.context.fillRect).toHaveBeenCalledWith(0, 0, 296, 196);
		expect(canvas.context.drawImage).toHaveBeenCalledWith(image, 48, 48);
		expect(canvas.context.strokeRect).toHaveBeenCalledWith(8, 9, 30, 18);
		expect(canvas.context.strokeStyle).toBe("#ff3b30");

		drawScreenshotDraft(canvas as unknown as HTMLCanvasElement, null, image, 48);
		expect(canvas.context.clearRect).toHaveBeenCalledWith(0, 0, 296, 196);
		expect(canvas.context.strokeRect).toHaveBeenCalledTimes(1);
	});
});
