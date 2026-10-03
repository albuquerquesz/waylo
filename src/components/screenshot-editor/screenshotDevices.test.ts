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
	])("preserves the entire %ix%i MacBook capture below the notch at 1:1", (width, height) => {
		const padding = 48;
		const layout = computeDeviceLayout(width, height, padding, { model: "macbook" });
		const content = DEVICE_TEMPLATES.macbook.contentRect!;
		const unit = layout.deviceWidth / layout.template.viewBox.width;
		expect(layout.screenWidth / layout.screenHeight).toBeCloseTo(2560 / 1664);
		expect(layout.placement.scale).toBe(1);
		expect(layout.placement.width).toBe(width);
		expect(layout.placement.height).toBe(height);
		expect(Number.isInteger(layout.imageX)).toBe(true);
		expect(Number.isInteger(layout.imageY)).toBe(true);
		expect(layout.imageX).toBeGreaterThanOrEqual(padding + content.x * unit);
		expect(layout.imageY).toBeGreaterThanOrEqual(padding + content.y * unit);
		expect(layout.imageX + width).toBeLessThanOrEqual(
			padding + (content.x + content.width) * unit,
		);
		expect(layout.imageY + height).toBeLessThanOrEqual(
			padding + (content.y + content.height) * unit,
		);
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

	it("uses iPhone 17 Pro portrait aspect with fit sizing", () => {
		const layout = computeDeviceLayout(1206, 2622, 24, { model: "iphone" });
		const aspect = DEVICE_TEMPLATES.iphone.screen.width / DEVICE_TEMPLATES.iphone.screen.height;
		expect(layout.screenWidth / layout.screenHeight).toBeCloseTo(aspect);
		expect(layout.placement.width).toBeCloseTo(1206);
		expect(layout.placement.height).toBeCloseTo(2622);
	});
});

describe("normalizeScreenshotDevice", () => {
	it("drops unknown models and forces fit", () => {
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
			contentMode: "fit",
			panX: 0,
			panY: 0,
		});
	});
});
