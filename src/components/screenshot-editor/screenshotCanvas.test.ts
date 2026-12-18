import { afterEach, describe, expect, it, vi } from "vitest";
import type { ScreenshotAnnotation, ScreenshotDocument } from "../../lib/tauriApi";
import { drawScreenshotDocument, drawScreenshotDraft, gradientLine } from "./screenshotCanvas";
import * as backgrounds from "./screenshotBackgrounds";
import { computeDeviceLayout } from "./screenshotDevices";
import { warpCanvas } from "./screenshotWarp";

const warpedCanvas = { width: 200, height: 100 };
vi.mock("./screenshotWarp", () => ({ warpCanvas: vi.fn(() => warpedCanvas) }));

// The tile canvas needs real pixels; its building is covered by screenshotBlur.test.ts.
const blurTileCanvas = { width: 0, height: 0 };
vi.mock("./screenshotBlur", async (importOriginal) => {
	const actual = await importOriginal<typeof import("./screenshotBlur")>();
	return {
		...actual,
		getBlurTile: vi.fn((image: HTMLImageElement, annotation) => {
			const region = actual.normalizeBlurRegion(
				annotation,
				image.naturalWidth,
				image.naturalHeight,
			);
			return region ? { canvas: blurTileCanvas, region } : null;
		}),
	};
});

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
	it.each([
		"preview",
		"publication",
	] as const)("covers and centers an image background in %s", (quality) => {
		const background = createImage(400, 100);
		vi.spyOn(backgrounds, "getScreenshotBackgroundImage").mockReturnValue(background);
		const canvas = createMockCanvas();
		const document: ScreenshotDocument = {
			version: 1,
			source: { path: "image.png", width: 200, height: 100 },
			frame: {
				padding: 50,
				radius: 0,
				shadow: 0,
				background: { kind: "image", src: "wallpaper.jpg" },
			},
			annotations: [],
		};
		drawScreenshotDocument(
			canvas as unknown as HTMLCanvasElement,
			createImage(),
			document,
			quality,
		);
		expect(canvas.context.drawImage).toHaveBeenCalledWith(background, -250, 0, 800, 200);
	});

	it.each([
		"preview",
		"export",
		"publication",
	] as const)("draws and clips the MacBook source at native pixels in %s", (quality) => {
		const canvas = createMockCanvas();
		const image = createImage(1913, 1073);
		const document: ScreenshotDocument = {
			version: 1,
			source: { path: "image.png", width: 1913, height: 1073 },
			frame: {
				padding: 48,
				radius: 18,
				shadow: 24,
				background: { kind: "solid", color: "#202124" },
				device: { model: "macbook", contentMode: "fit", panX: 0, panY: 0 },
			},
			annotations: [{ id: "r", type: "rectangle", x: 17, y: 29, width: 30, height: 18 }],
		};
		const layout = computeDeviceLayout(1913, 1073, 48, { model: "macbook" });
		drawScreenshotDocument(canvas as unknown as HTMLCanvasElement, image, document, quality);
		expect(canvas.width).toBe(layout.canvasWidth);
		expect(canvas.height).toBe(layout.canvasHeight);
		expect(canvas.context.drawImage).toHaveBeenCalledWith(
			image,
			layout.imageX,
			layout.imageY,
			1913,
			1073,
		);
		expect(canvas.context.imageSmoothingEnabled).toBe(false);
		expect(canvas.context.roundRect).not.toHaveBeenCalled();
		expect(canvas.context.rect).toHaveBeenCalledWith(
			layout.screenX,
			layout.screenY,
			layout.screenWidth,
			layout.screenHeight,
		);
		expect(canvas.context.fillStyle).toBe("#ff3b30");
		expect(canvas.context.fillRect).toHaveBeenCalledWith(
			layout.screenX,
			layout.screenY,
			layout.screenWidth,
			layout.screenHeight,
		);
		expect(canvas.context.translate).toHaveBeenCalledWith(layout.imageX, layout.imageY);
		const draft = createMockCanvas(canvas.width, canvas.height);
		drawScreenshotDraft(
			draft as unknown as HTMLCanvasElement,
			document.annotations[0],
			image,
			48,
			undefined,
			layout,
		);
		expect(draft.context.translate).toHaveBeenCalledWith(layout.imageX, layout.imageY);
		expect(draft.context.roundRect).not.toHaveBeenCalled();
		expect(draft.context.strokeRect).toHaveBeenCalledWith(17, 29, 30, 18);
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

		drawScreenshotDocument(canvas as unknown as HTMLCanvasElement, image, document);
		expect(canvas.width).toBe(296);
		expect(canvas.height).toBe(196);
		expect(canvas.context.setTransform).toHaveBeenCalledWith(1, 0, 0, 1, 0, 0);
		expect(canvas.context.fillRect).toHaveBeenCalledWith(0, 0, 296, 196);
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

		drawScreenshotDocument(canvas as unknown as HTMLCanvasElement, image, document);
		expect(canvas.width).toBe(296);
		expect(canvas.height).toBe(196);
		expect(canvas.context.imageSmoothingEnabled).toBe(false);
		expect(canvas.context.drawImage).toHaveBeenCalledWith(image, 48, 48);
	});

	it("supersamples frame effects without enlarging the exported canvas", () => {
		const effect = createMockCanvas();
		const background = createImage(400, 100);
		vi.spyOn(backgrounds, "getScreenshotBackgroundImage").mockReturnValue(background);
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

		drawScreenshotDocument(canvas as unknown as HTMLCanvasElement, image, document, "export");

		expect(canvas.width).toBe(296);
		expect(canvas.height).toBe(196);
		expect(effect.context.drawImage).toHaveBeenCalledWith(background, -244, 0, 784, 196);
		expect(effect.width).toBe(1184);
		expect(effect.height).toBe(784);
		expect(effect.context.setTransform).toHaveBeenCalledWith(4, 0, 0, 4, 0, 0);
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

			drawScreenshotDocument(canvas as unknown as HTMLCanvasElement, image, document);

			expect(card.width).toBe(200);
			expect(card.height).toBe(100);
			expect(card.context.drawImage).toHaveBeenCalledWith(image, 0, 0);
			expect(card.context.strokeRect).toHaveBeenCalledWith(8, 9, 30, 18);
			expect(warpCanvas).toHaveBeenCalledWith(card, expect.any(Array), 200, 100);
			expect(canvas.context.drawImage).toHaveBeenCalledWith(warpedCanvas, 48, 48);
			expect(canvas.context.strokeRect).not.toHaveBeenCalled();
		});
	});

	describe("blur regions", () => {
		const blur: ScreenshotAnnotation = {
			id: "blur-new",
			type: "blur",
			x: 20,
			y: 10,
			width: 60,
			height: 30,
			mode: "pixelate",
			strength: 12,
			shape: "rect",
		};
		const rectangle: ScreenshotAnnotation = {
			id: "r",
			type: "rectangle",
			x: 8,
			y: 9,
			width: 30,
			height: 18,
		};
		const frame = {
			padding: 48,
			radius: 18,
			shadow: 24,
			background: { kind: "solid", color: "#202124" },
		} as const;

		function documentWith(
			annotations: ScreenshotAnnotation[],
			overrides: Partial<ScreenshotDocument["frame"]> = {},
		): ScreenshotDocument {
			return {
				version: 1,
				source: { path: "image.png", width: 200, height: 100 },
				frame: { ...frame, ...overrides },
				annotations,
			};
		}

		// Scratch canvases are module state; a fresh module keeps each case isolated.
		async function loadRenderer() {
			vi.resetModules();
			const canvasModule = await import("./screenshotCanvas");
			const blurModule = await import("./screenshotBlur");
			vi.mocked(blurModule.getBlurTile).mockClear();
			return {
				drawScreenshotDocument: canvasModule.drawScreenshotDocument,
				drawScreenshotDraft: canvasModule.drawScreenshotDraft,
				getBlurTile: blurModule.getBlurTile,
			};
		}

		function drawImageCalls(context: ReturnType<typeof createMockContext>) {
			return context.drawImage.mock.calls;
		}

		afterEach(() => {
			vi.unstubAllGlobals();
		});

		it("draws the tile in source pixels with nearest sampling and no ctx.filter", async () => {
			const r = await loadRenderer();
			const canvas = createMockCanvas();
			const image = createImage();
			r.drawScreenshotDocument(
				canvas as unknown as HTMLCanvasElement,
				image,
				documentWith([blur]),
			);
			const calls = drawImageCalls(canvas.context);
			expect(calls[0]).toEqual([image, 48, 48]);
			expect(calls[1]).toEqual([blurTileCanvas, 0, 0, 60, 30, 20, 10, 60, 30]);
			expect(canvas.context.translate).toHaveBeenCalledWith(48, 48);
			expect(canvas.context.imageSmoothingEnabled).toBe(false);
			expect(canvas.context.filter).toBe("");
		});

		it("paints new blur regions before other annotations whatever their order", async () => {
			const r = await loadRenderer();
			const canvas = createMockCanvas();
			const order: string[] = [];
			canvas.context.drawImage.mockImplementation((source) => {
				order.push(source === blurTileCanvas ? "blur" : "image");
			});
			canvas.context.strokeRect.mockImplementation(() => order.push("rectangle"));
			r.drawScreenshotDocument(
				canvas as unknown as HTMLCanvasElement,
				createImage(),
				documentWith([rectangle, blur]),
			);
			expect(order).toEqual(["image", "blur", "rectangle"]);
		});

		it("clamps a region that starts outside the image", async () => {
			const r = await loadRenderer();
			const canvas = createMockCanvas();
			r.drawScreenshotDocument(
				canvas as unknown as HTMLCanvasElement,
				createImage(),
				documentWith([{ ...blur, x: -30, y: 80, width: 90, height: 60 }]),
			);
			expect(drawImageCalls(canvas.context)[1]).toEqual([
				blurTileCanvas,
				0,
				0,
				60,
				20,
				0,
				80,
				60,
				20,
			]);
		});

		it("clips an ellipse region to the drawn ellipse as well as the image", async () => {
			const r = await loadRenderer();
			const canvas = createMockCanvas();
			r.drawScreenshotDocument(
				canvas as unknown as HTMLCanvasElement,
				createImage(),
				documentWith([{ ...blur, shape: "ellipse" }]),
			);
			expect(canvas.context.ellipse).toHaveBeenCalledWith(50, 25, 30, 15, 0, 0, Math.PI * 2);
			expect(canvas.context.rect).toHaveBeenCalledWith(20, 10, 60, 30);
		});

		it("does not clip a rectangle region to an ellipse", async () => {
			const r = await loadRenderer();
			const canvas = createMockCanvas();
			r.drawScreenshotDocument(
				canvas as unknown as HTMLCanvasElement,
				createImage(),
				documentWith([blur]),
			);
			expect(canvas.context.ellipse).not.toHaveBeenCalled();
		});

		it("draws the same tile pixels on the export canvas as in preview", async () => {
			const r = await loadRenderer();
			const scratch = createMockCanvas();
			vi.stubGlobal("document", { createElement: vi.fn(() => scratch) });
			const preview = createMockCanvas();
			const exported = createMockCanvas();
			const image = createImage();
			r.drawScreenshotDocument(
				preview as unknown as HTMLCanvasElement,
				image,
				documentWith([blur, rectangle]),
				"preview",
			);
			r.drawScreenshotDocument(
				exported as unknown as HTMLCanvasElement,
				image,
				documentWith([blur, rectangle]),
				"export",
			);
			const tileCall = [blurTileCanvas, 0, 0, 60, 30, 20, 10, 60, 30];
			expect(drawImageCalls(preview.context)).toContainEqual(tileCall);
			expect(drawImageCalls(exported.context)).toContainEqual(tileCall);
			// The supersampled overlay layer never receives the blur or ctx.filter.
			expect(drawImageCalls(scratch.context)).not.toContainEqual(tileCall);
			expect(scratch.context.filter).toBe("");
			expect(exported.context.filter).toBe("");
		});

		it("keeps legacy blur without mode on the old filter path and order", async () => {
			const r = await loadRenderer();
			const canvas = createMockCanvas();
			const image = createImage();
			const legacy: ScreenshotAnnotation = {
				id: "legacy",
				type: "blur",
				x: 20,
				y: 10,
				width: 60,
				height: 30,
			};
			const filters: string[] = [];
			canvas.context.drawImage.mockImplementation(() => filters.push(canvas.context.filter));
			r.drawScreenshotDocument(
				canvas as unknown as HTMLCanvasElement,
				image,
				documentWith([legacy]),
			);
			expect(r.getBlurTile).not.toHaveBeenCalled();
			expect(canvas.context.rect).toHaveBeenCalledWith(20, 10, 60, 30);
			expect(drawImageCalls(canvas.context)[1]).toEqual([image, 0, 0]);
			expect(filters[1]).toBe("blur(14px)");
		});

		it("draws the tile on the offscreen card before the warp when tilted", async () => {
			const r = await loadRenderer();
			const card = createMockCanvas();
			vi.stubGlobal("document", { createElement: vi.fn(() => card) });
			const canvas = createMockCanvas();
			const image = createImage();
			r.drawScreenshotDocument(
				canvas as unknown as HTMLCanvasElement,
				image,
				documentWith([rectangle, blur], { tilt: { x: 5, y: 25, z: 0 } }),
			);
			const calls = drawImageCalls(card.context);
			expect(calls[0]).toEqual([image, 0, 0]);
			expect(calls[1]).toEqual([blurTileCanvas, 0, 0, 60, 30, 20, 10, 60, 30]);
			expect(card.context.strokeRect).toHaveBeenCalledWith(8, 9, 30, 18);
			expect(canvas.context.drawImage).toHaveBeenCalledWith(warpedCanvas, 48, 48);
			expect(drawImageCalls(canvas.context)).not.toContainEqual([
				blurTileCanvas,
				0,
				0,
				60,
				30,
				20,
				10,
				60,
				30,
			]);
		});

		it("scales the tile with the export supersample on the tilted card", async () => {
			const r = await loadRenderer();
			const scratch = createMockCanvas();
			vi.stubGlobal("document", { createElement: vi.fn(() => scratch) });
			const canvas = createMockCanvas();
			r.drawScreenshotDocument(
				canvas as unknown as HTMLCanvasElement,
				createImage(),
				documentWith([blur], { tilt: { x: 5, y: 25, z: 0 } }),
				"export",
			);
			expect(scratch.context.setTransform).toHaveBeenCalledWith(4, 0, 0, 4, 0, 0);
			expect(drawImageCalls(scratch.context)).toContainEqual([
				blurTileCanvas,
				0,
				0,
				60,
				30,
				20,
				10,
				60,
				30,
			]);
		});

		it("draws the tile inside the device screen at the placed image origin", async () => {
			const r = await loadRenderer();
			const canvas = createMockCanvas();
			const image = createImage(1913, 1073);
			const layout = computeDeviceLayout(1913, 1073, 48, { model: "macbook" });
			const area = { ...blur, x: 100, y: 200, width: 300, height: 120 };
			r.drawScreenshotDocument(
				canvas as unknown as HTMLCanvasElement,
				image,
				{
					...documentWith([area], {
						device: { model: "macbook", contentMode: "fit", panX: 0, panY: 0 },
					}),
					source: { path: "image.png", width: 1913, height: 1073 },
				},
				"export",
			);
			expect(canvas.context.translate).toHaveBeenCalledWith(layout.imageX, layout.imageY);
			expect(layout.placement.scale).toBe(1);
			expect(drawImageCalls(canvas.context)).toContainEqual([
				blurTileCanvas,
				0,
				0,
				300,
				120,
				100,
				200,
				300,
				120,
			]);
		});

		it("previews a blur draft with the same tile and shape", async () => {
			const r = await loadRenderer();
			const canvas = createMockCanvas(296, 196);
			r.drawScreenshotDraft(
				canvas as unknown as HTMLCanvasElement,
				{ ...blur, shape: "ellipse" },
				createImage(),
				48,
			);
			expect(canvas.context.translate).toHaveBeenCalledWith(48, 48);
			expect(canvas.context.drawImage).toHaveBeenCalledWith(
				blurTileCanvas,
				0,
				0,
				60,
				30,
				20,
				10,
				60,
				30,
			);
			expect(canvas.context.ellipse).toHaveBeenCalledWith(50, 25, 30, 15, 0, 0, Math.PI * 2);
			expect(canvas.context.filter).toBe("");
		});
	});
});
