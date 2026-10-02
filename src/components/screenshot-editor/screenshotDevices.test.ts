import { describe, expect, it } from "vitest";
import {
	computeDeviceLayout,
	DEVICE_TEMPLATES,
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
	it("uses MacBook 16:10 screen and grows canvas around chrome", () => {
		const layout = computeDeviceLayout(1600, 1000, 48, { model: "macbook" });
		const aspect = DEVICE_TEMPLATES.macbook.screen.width / DEVICE_TEMPLATES.macbook.screen.height;
		expect(layout.screenWidth / layout.screenHeight).toBeCloseTo(aspect);
		expect(layout.screenWidth).toBe(1600);
		expect(layout.canvasWidth).toBeGreaterThan(layout.screenWidth);
		expect(layout.canvasHeight).toBeGreaterThan(layout.screenHeight);
		expect(layout.placement.width).toBeGreaterThanOrEqual(1600);
		expect(layout.placement.height).toBeGreaterThanOrEqual(1000);
		expect(layout.placement.width / layout.placement.height).toBeCloseTo(1600 / 1000);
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
