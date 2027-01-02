import { afterEach, describe, expect, it, vi } from "vitest";
import { COVER_COLOR } from "../../lib/obscureArea";
import type { ScreenshotAnnotation, ScreenshotDocument } from "../../lib/tauriApi";
import {
	canvasSizeForDocument,
	drawScreenshotDraft,
	drawScreenshotExport,
	drawScreenshotPreview,
	gradientLine,
} from "./screenshotCanvas";
import { warpCanvas } from "./screenshotWarp";

const warpedCanvas = { width: 200, height: 100 };
vi.mock("./screenshotWarp", () => ({ warpCanvas: vi.fn(() => warpedCanvas) }));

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
		scale: vi.fn(),
		setTransform: vi.fn(),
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
		imageSmoothingEnabled: true,
		imageSmoothingQuality: "low",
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

function expectLine(
	line: ReturnType<typeof gradientLine>,
	expected: { x0: number; y0: number; x1: number; y1: number },
) {
	expect(line.x0).toBeCloseTo(expected.x0);
	expect(line.y0).toBeCloseTo(expected.y0);
	expect(line.x1).toBeCloseTo(expected.x1);
	expect(line.y1).toBeCloseTo(expected.y1);
}

describe("gradientLine", () => {
	it("follows CSS angle semantics", () => {
		expectLine(gradientLine(200, 100, 0), { x0: 100, y0: 100, x1: 100, y1: 0 });
		expectLine(gradientLine(200, 100, 90), { x0: 0, y0: 50, x1: 200, y1: 50 });
		expectLine(gradientLine(200, 100, 180), { x0: 100, y0: 0, x1: 100, y1: 100 });
	});

	it("reaches the corners on a square at 45deg", () => {
		expectLine(gradientLine(100, 100, 45), { x0: 0, y0: 100, x1: 100, y1: 0 });
	});
});

describe("screenshotCanvas", () => {
	const withImageBackground = (shadow: number): ScreenshotDocument => ({
		version: 1,
		source: { path: "image.png", width: 200, height: 100 },
		frame: {
			padding: 50,
			radius: 0,
			shadow,
			background: { kind: "image", src: "wallpaper.jpg" },
		},
		annotations: [],
	});

	it("covers and centers an image background when publishing", () => {
		const background = createImage(400, 100);
		const canvas = createMockCanvas();
		drawScreenshotExport(
			canvas as unknown as HTMLCanvasElement,
			createImage(),
			withImageBackground(0),
			"publication",
			background,
		);
		expect(canvas.context.drawImage).toHaveBeenCalledWith(background, -250, 0, 800, 200);
	});

	it("leaves the background of the preview to its own layer", () => {
		const canvas = createMockCanvas();
		const image = createImage();
		drawScreenshotPreview(
			canvas as unknown as HTMLCanvasElement,
			image,
			withImageBackground(0),
		);
		expect(canvas.context.drawImage.mock.calls).toEqual([[image, 50, 50]]);
		expect(canvas.context.fillRect).not.toHaveBeenCalled();
	});

	it("paints the base under a transparent image, as the editor does", () => {
		const canvas = createMockCanvas();
		const fills: unknown[] = [];
		canvas.context.fillRect.mockImplementation((...area: number[]) => {
			expect(canvas.context.drawImage).not.toHaveBeenCalled();
			fills.push([canvas.context.fillStyle, ...area]);
		});
		drawScreenshotExport(
			canvas as unknown as HTMLCanvasElement,
			createImage(),
			withImageBackground(0),
			"publication",
			createImage(400, 100),
		);
		expect(fills).toEqual([["#202124", 0, 0, 300, 200]]);
	});

	it("refuses to export without the background image", () => {
		expect(() =>
			drawScreenshotExport(
				createMockCanvas() as unknown as HTMLCanvasElement,
				createImage(),
				withImageBackground(0),
				"publication",
			),
		).toThrow("not loaded");
	});

	it("draws the shadow of the preview, and none at zero", () => {
		const preview = (shadow: number) => {
			const canvas = createMockCanvas();
			drawScreenshotPreview(
				canvas as unknown as HTMLCanvasElement,
				createImage(),
				withImageBackground(shadow),
			);
			return canvas.context;
		};
		expect(preview(0).fill).not.toHaveBeenCalled();
		expect(preview(24)).toMatchObject({ shadowBlur: 24, shadowOffsetY: 8 });
	});

	describe("covered areas", () => {
		const document: ScreenshotDocument = {
			version: 1,
			source: { path: "image.png", width: 200, height: 100 },
			frame: {
				padding: 50,
				radius: 0,
				shadow: 0,
				background: { kind: "solid", color: "#ffffff" },
			},
			annotations: [{ id: "cover", type: "blur", x: 80, y: 60, width: -40, height: -20 }],
		};
		// The module keeps the canvases it creates, and each test brings its own.
		async function draw(
			canvas: ReturnType<typeof createMockCanvas>,
			image: HTMLImageElement,
			edited: ScreenshotDocument,
			quality?: "preview" | "export",
		) {
			vi.resetModules();
			const { drawScreenshotExport, drawScreenshotPreview } = await import(
				"./screenshotCanvas"
			);
			const target = canvas as unknown as HTMLCanvasElement;
			if (quality === "export") drawScreenshotExport(target, image, edited, "original");
			else drawScreenshotPreview(target, image, edited);
		}
		afterEach(() => {
			vi.unstubAllGlobals();
			vi.mocked(warpCanvas).mockClear();
		});

		/** Covers painted on a canvas once the picture is there. */
		function paintedCovers(canvas: ReturnType<typeof createMockCanvas>, image: unknown) {
			const covers: unknown[] = [];
			canvas.context.fillRect.mockImplementation((...area: number[]) => {
				const drawn: unknown[][] = canvas.context.drawImage.mock.calls;
				if (canvas.context.fillStyle !== COVER_COLOR) return;
				expect(drawn.some(([source]) => source === image)).toBe(true);
				covers.push(area);
			});
			return covers;
		}

		it.each([
			"preview",
			"export",
		] as const)("are painted straight on the picture in %s", async (quality) => {
			vi.stubGlobal("document", { createElement: vi.fn(() => createMockCanvas()) });
			const canvas = createMockCanvas();
			const image = createImage();
			const covers = paintedCovers(canvas, image);
			await draw(canvas, image, document, quality);
			expect(covers).toContainEqual([40, 40, 40, 20]);
			expect(canvas.context.translate).toHaveBeenCalledWith(50, 50);
		});

		it("are painted on a tilted picture", async () => {
			const card = createMockCanvas();
			vi.stubGlobal("document", { createElement: vi.fn(() => card) });
			const image = createImage();
			const covers = paintedCovers(card, image);
			await draw(createMockCanvas(), image, {
				...document,
				frame: { ...document.frame, tilt: { x: 5, y: 25, z: 0 } },
			});
			expect(covers).toContainEqual([40, 40, 40, 20]);
		});

		it("are not left out of a file when their canvas cannot be created", async () => {
			const createElement = vi
				.fn()
				.mockReturnValueOnce(createMockCanvas())
				.mockReturnValue({ getContext: () => null });
			vi.stubGlobal("document", { createElement });
			await expect(
				draw(createMockCanvas(), createImage(), document, "export"),
			).rejects.toThrow("canvas for annotations");
		});
	});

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

		drawScreenshotPreview(canvas as unknown as HTMLCanvasElement, image, document);
		expect(canvas.width).toBe(296);
		expect(canvas.height).toBe(196);
		expect(canvas.context.setTransform).toHaveBeenCalledWith(1, 0, 0, 1, 0, 0);
		expect(canvas.context.drawImage).toHaveBeenCalledWith(image, 48, 48);
		expect(canvas.context.strokeRect).toHaveBeenCalledWith(8, 9, 30, 18);
		expect(canvas.context.strokeStyle).toBe("#ff3b30");

		drawScreenshotDraft(canvas as unknown as HTMLCanvasElement, null, image, 48);
		expect(canvas.context.clearRect).toHaveBeenCalledWith(0, 0, 296, 196);
		expect(canvas.context.strokeRect).toHaveBeenCalledTimes(1);
		expect(warpCanvas).not.toHaveBeenCalled();
	});

	it("keeps export dimensions native and copies source pixels without scaling", () => {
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
			annotations: [],
		};

		drawScreenshotPreview(canvas as unknown as HTMLCanvasElement, image, document);
		expect(canvas.width).toBe(296);
		expect(canvas.height).toBe(196);
		expect(canvas.context.imageSmoothingEnabled).toBe(false);
		expect(canvas.context.drawImage).toHaveBeenCalledWith(image, 48, 48);
	});

	it("keeps the edges sharp with a fractional margin", () => {
		const canvas = createMockCanvas();
		const image = createImage();
		const document: ScreenshotDocument = {
			version: 1,
			source: { path: "image.png", width: 200, height: 100 },
			frame: {
				padding: 40.4,
				radius: 0,
				shadow: 0,
				background: { kind: "solid", color: "#202124" },
			},
			annotations: [],
		};
		drawScreenshotPreview(canvas as unknown as HTMLCanvasElement, image, document);
		expect(canvas.context.drawImage).toHaveBeenCalledWith(image, 40, 40);
		expect([canvas.width, canvas.height]).toEqual([280, 180]);
		expect(canvasSizeForDocument(image, document)).toEqual({ width: 280, height: 180 });
	});

	it("supersamples frame effects without enlarging the exported canvas", () => {
		const effect = createMockCanvas();
		const background = createImage(400, 100);
		vi.stubGlobal("document", { createElement: vi.fn(() => effect) });
		const canvas = createMockCanvas();
		const image = createImage();
		const document: ScreenshotDocument = {
			version: 1,
			source: { path: "image.png", width: 200, height: 100 },
			frame: {
				padding: 48,
				radius: 18,
				shadow: 24,
				background: { kind: "image", src: "wallpaper.jpg" },
			},
			annotations: [],
		};

		drawScreenshotExport(
			canvas as unknown as HTMLCanvasElement,
			image,
			document,
			"original",
			background,
		);

		expect(canvas.width).toBe(296);
		expect(canvas.height).toBe(196);
		expect(effect.context.drawImage).toHaveBeenCalledWith(background, -244, 0, 784, 196);
		expect(effect.width).toBe(1184);
		expect(effect.height).toBe(784);
		expect(effect.context.setTransform).toHaveBeenCalledWith(4, 0, 0, 4, 0, 0);
		// Canvas shadows ignore the transform, so they are scaled to look like the preview.
		expect(effect.context).toMatchObject({ shadowBlur: 96, shadowOffsetY: 32 });
		expect(canvas.context.drawImage).toHaveBeenCalledWith(effect, 0, 0, 296, 196);
		expect(canvas.context.drawImage).toHaveBeenCalledWith(image, 48, 48);
		vi.unstubAllGlobals();
	});

	describe("tilted card", () => {
		afterEach(() => {
			vi.unstubAllGlobals();
			vi.mocked(warpCanvas).mockClear();
		});

		it("renders annotations on an offscreen card and draws the warped result", () => {
			const card = createMockCanvas();
			vi.stubGlobal("document", { createElement: vi.fn(() => card) });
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
					tilt: { x: 5, y: 25, z: 0 },
				},
				annotations: [
					{
						id: "r",
						type: "rectangle",
						x: 8,
						y: 9,
						width: 30,
						height: 18,
						color: "#ff3b30",
					},
				],
			};

			drawScreenshotPreview(canvas as unknown as HTMLCanvasElement, image, document);

			expect(card.width).toBe(200);
			expect(card.height).toBe(100);
			expect(card.context.drawImage).toHaveBeenCalledWith(image, 0, 0);
			expect(card.context.strokeRect).toHaveBeenCalledWith(8, 9, 30, 18);
			expect(warpCanvas).toHaveBeenCalledWith(card, expect.any(Array), 200, 100);
			expect(canvas.context.drawImage).toHaveBeenCalledWith(warpedCanvas, 48, 48);
			expect(canvas.context.strokeRect).not.toHaveBeenCalled();
		});
	});
});
