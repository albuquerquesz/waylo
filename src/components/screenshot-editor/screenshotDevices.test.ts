import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { PNG } from "pngjs";
import { describe, expect, it } from "vitest";
import {
	canvasPointToImagePoint,
	computeDeviceLayout,
	DEVICE_TEMPLATES,
	imagePointToCanvasPoint,
	normalizeScreenshotDevice,
	normalizeScreenshotDocumentDevice,
	panScreenshotContent,
	placeImageInScreen,
} from "./screenshotDevices";

describe("placeImageInScreen", () => {
	it("fits the full image with letterboxing", () => {
		const placement = placeImageInScreen(200, 100, 160, 100);
		expect(placement.scale).toBeCloseTo(0.8);
		expect(placement.width).toBeCloseTo(160);
		expect(placement.height).toBeCloseTo(80);
		expect(placement.x).toBeCloseTo(0);
		expect(placement.y).toBeCloseTo(10);
	});

	it("covers the screen when cropping is requested", () => {
		const placement = placeImageInScreen(200, 100, 160, 100, "cover");
		expect(placement.scale).toBeCloseTo(1);
		expect(placement.height).toBeCloseTo(100);
		expect(placement.width).toBeCloseTo(200);
		expect(placement.x).toBeCloseTo(-20);
	});
});

describe("computeDeviceLayout", () => {
	it.each([
		[1913, 1073],
		[1920, 1080],
		[1600, 1000],
		[3440, 1440],
		[1000, 1600],
		[2560, 1664],
		[220, 110],
	])("fills the complete screen with native %ix%i capture pixels", (width, height) => {
		const padding = 48;
		const layout = computeDeviceLayout(width, height, padding, { model: "macbook" });
		expect(layout.screenWidth / layout.screenHeight).toBeCloseTo(2560 / 1664);
		expect(layout.placement.scale).toBe(1);
		expect(layout.placement.width).toBe(width);
		expect(layout.placement.height).toBe(height);
		expect(Number.isInteger(layout.imageX)).toBe(true);
		expect(Number.isInteger(layout.imageY)).toBe(true);
		expect(layout.imageX).toBeLessThanOrEqual(layout.screenX);
		expect(layout.imageY).toBeLessThanOrEqual(layout.screenY);
		expect(layout.imageX + width).toBeGreaterThanOrEqual(layout.screenX + layout.screenWidth);
		expect(layout.imageY + height).toBeGreaterThanOrEqual(layout.screenY + layout.screenHeight);
		expect(layout.screenY - layout.imageY).toBeLessThan(1);
		expect(layout.canvasWidth).toBeGreaterThanOrEqual(layout.deviceWidth + padding * 2);
		expect(layout.canvasHeight).toBeGreaterThanOrEqual(layout.deviceHeight + padding * 2);
		const point = imagePointToCanvasPoint(17, 29, layout);
		expect(point).toEqual({ x: layout.imageX + 17, y: layout.imageY + 29 });
		expect(canvasPointToImagePoint(point.x, point.y, layout)).toEqual({ x: 17, y: 29 });
	});

	it("places the safe content rectangle entirely inside transparent Apple artwork", () => {
		const png = PNG.sync.read(
			readFileSync(resolve("src/assets/device-frames/macbook-air-m5.png")),
		);
		const template = DEVICE_TEMPLATES.macbook;
		const content = template.contentRect!;
		expect(png.width).toBe(template.viewBox.width);
		expect(png.height).toBe(template.viewBox.height);
		let opaquePixels = 0;
		for (let y = content.y; y < content.y + content.height; y++) {
			for (let x = content.x; x < content.x + content.width; x++) {
				if (png.data[(y * png.width + x) * 4 + 3] !== 0) opaquePixels++;
			}
		}
		expect(opaquePixels).toBe(0);
	});

	it("uses iPhone 17 Pro portrait aspect with native fill sizing", () => {
		const layout = computeDeviceLayout(1206, 2622, 24, { model: "iphone" });
		const aspect = DEVICE_TEMPLATES.iphone.screen.width / DEVICE_TEMPLATES.iphone.screen.height;
		expect(layout.screenWidth / layout.screenHeight).toBeCloseTo(aspect);
		expect(layout.placement.width).toBeCloseTo(1206);
		expect(layout.placement.height).toBeCloseTo(2622);
	});

	it.each([
		"macbook",
		"iphone",
	] as const)("never exposes gaps at either pan extreme for %s", (model) => {
		for (const [width, height] of [
			[1911, 1049],
			[1000, 1600],
			[2560, 1664],
			[1, 1],
		]) {
			for (const panX of [-1, 0, 1])
				for (const panY of [-1, 0, 1]) {
					const layout = computeDeviceLayout(width, height, 48, { model, panX, panY });
					expect(Number.isInteger(layout.imageX)).toBe(true);
					expect(Number.isInteger(layout.imageY)).toBe(true);
					expect(layout.imageX).toBeLessThanOrEqual(layout.screenX);
					expect(layout.imageY).toBeLessThanOrEqual(layout.screenY);
					expect(layout.imageX + width).toBeGreaterThanOrEqual(
						layout.screenX + layout.screenWidth,
					);
					expect(layout.imageY + height).toBeGreaterThanOrEqual(
						layout.screenY + layout.screenHeight,
					);
				}
		}
	});

	it("moves only the overflowing axis and clamps drag to source edges", () => {
		const initial = computeDeviceLayout(1911, 1049, 48, { model: "macbook" });
		const right = panScreenshotContent(initial, -10000, -10000);
		const left = panScreenshotContent(initial, 10000, 10000);
		expect(right.panX).toBe(1);
		expect(left.panX).toBe(-1);
		const next = computeDeviceLayout(1911, 1049, 48, { model: "macbook", ...left });
		expect(next.imageX).toBe(Math.floor(next.screenX));
		expect(Math.abs(next.imageY - initial.imageY)).toBeLessThanOrEqual(1);
		const moved = panScreenshotContent(initial, 17, 0);
		const dragged = computeDeviceLayout(1911, 1049, 48, { model: "macbook", ...moved });
		expect(dragged.imageX).toBe(initial.imageX + 17);
	});
});

describe("normalizeScreenshotDevice", () => {
	it("drops unknown models and clamps fill positions", () => {
		expect(normalizeScreenshotDevice(null)).toBeNull();
		expect(
			normalizeScreenshotDevice({
				model: "macbook",
				contentMode: "fill",
				panX: 4,
				panY: -3,
			}),
		).toEqual({
			model: "macbook",
			contentMode: "fill",
			panX: 1,
			panY: -1,
		});
	});

	it("migrates legacy fit to centered fill aligned to the top", () => {
		expect(
			normalizeScreenshotDevice({ model: "macbook", contentMode: "fit", panX: 1, panY: 1 }),
		).toEqual({ model: "macbook", contentMode: "fill", panX: 0, panY: -1 });
		expect(
			normalizeScreenshotDevice({
				model: "iphone",
				contentMode: "fill",
				panX: Number.NaN,
				panY: Number.POSITIVE_INFINITY,
			}),
		).toEqual({ model: "iphone", contentMode: "fill", panX: 0, panY: -1 });
	});

	it("preserves fill positions during document reload and keeps migration out of undo history", () => {
		const original = {
			version: 1 as const,
			source: { path: "capture.png", width: 1911, height: 1049 },
			frame: {
				padding: 48,
				radius: 18,
				shadow: 24,
				background: { kind: "solid" as const, color: "#202124" },
				device: {
					model: "macbook" as const,
					contentMode: "fit" as const,
					panX: 0,
					panY: 0,
				},
			},
			annotations: [],
		};
		const migrated = normalizeScreenshotDocumentDevice(original);
		expect(migrated.frame.device).toEqual({
			model: "macbook",
			contentMode: "fill",
			panX: 0,
			panY: -1,
		});
		expect(migrated.source).toBe(original.source);
		expect(original.frame.device.contentMode).toBe("fit");
		const panned = {
			...migrated,
			frame: { ...migrated.frame, device: { ...migrated.frame.device!, panX: 0.5, panY: 1 } },
		};
		expect(normalizeScreenshotDocumentDevice(panned)).toBe(panned);
	});
});
