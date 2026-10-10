import { describe, expect, it } from "vitest";
import type { ScreenshotDocument } from "../../lib/tauriApi";
import { getWebCaptureProfile, getWebRecaptureRequest } from "./webCaptureProfiles";

const document = (): ScreenshotDocument => ({
	version: 1,
	source: { path: "original.png", width: 2560, height: 1664 },
	capture: {
		kind: "web",
		url: "https://example.com/demo",
		viewport: { width: 1280, height: 832 },
		density: 2,
	},
	frame: {
		padding: 72,
		radius: 22,
		shadow: 31,
		background: { kind: "solid", color: "#234567" },
		device: { model: "macbook", contentMode: "fill", panX: 0.3, panY: -0.2 },
	},
	export: { width: null },
	annotations: [{ id: "original-note", type: "rectangle", x: 20, y: 30, color: "red" }],
});

describe("responsive web recapture", () => {
	it("requests mobile without mutating the original or copying annotations", () => {
		const original = document();
		const before = structuredClone(original);
		const request = getWebRecaptureRequest(original, "iphone")!;
		expect(request.profile).toBe("iphone");
		expect(request.url).toBe(original.capture!.url);
		expect(request.frame).toEqual(original.frame);
		expect(request.frame).not.toBe(original.frame);
		expect(request.export).toEqual({ width: null });
		expect(request).not.toHaveProperty("annotations");
		request.frame.padding = 100;
		expect(original).toEqual(before);
	});

	it("infers old desktop metadata and skips matching profiles or frame removal", () => {
		const original = document();
		expect(getWebCaptureProfile(original.capture)).toBe("desktop");
		expect(getWebRecaptureRequest(original, "macbook")).toBeNull();
		expect(getWebRecaptureRequest(original, "none")).toBeNull();
	});

	it("recaptures mobile as desktop on return and skips an existing mobile profile", () => {
		const mobile = document();
		mobile.capture = {
			...mobile.capture!,
			profile: "iphone",
			viewport: { width: 402, height: 874 },
			density: 3,
		};
		expect(getWebRecaptureRequest(mobile, "macbook")?.profile).toBe("desktop");
		expect(getWebRecaptureRequest(mobile, "iphone")).toBeNull();
		delete mobile.capture.profile;
		expect(getWebCaptureProfile(mobile.capture)).toBe("iphone");
	});

	it("requires recapture for unknown or inconsistent web metrics", () => {
		const unknown = document();
		unknown.capture!.viewport.width = 980;
		expect(getWebRecaptureRequest(unknown, "macbook")?.profile).toBe("desktop");
		unknown.capture = { ...document().capture!, profile: "iphone" };
		expect(getWebCaptureProfile(unknown.capture)).toBeNull();
	});

	it("keeps ordinary screenshots local", () => {
		const original = document();
		delete original.capture;
		expect(getWebRecaptureRequest(original, "iphone")).toBeNull();
	});
});
