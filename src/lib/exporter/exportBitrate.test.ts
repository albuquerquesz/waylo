import { describe, expect, it } from "vitest";
import { getHighQualityBitrate, getMp4ExportBitrate } from "./exportBitrate";

const options = {
	width: 1920,
	height: 1080,
	frameRate: 30 as const,
	quality: "source" as const,
	encodingMode: "quality" as const,
};

describe("export bitrate policy", () => {
	it.each([
		[1280, 720, 12_000_000],
		[1920, 1080, 24_000_000],
		[2560, 1440, 38_518_519],
		[3840, 2160, 80_000_000],
	])("budgets detailed screens at %ix%i", (width, height, expected) => {
		expect(getHighQualityBitrate(width, height)).toBe(expected);
		expect(getMp4ExportBitrate({ ...options, width, height })).toBe(expected);
		expect(getMp4ExportBitrate({ ...options, width, height, frameRate: 60 })).toBe(
			expected * 2,
		);
	});
	it("interpolates below full HD and clamps extreme dimensions", () => {
		expect(getHighQualityBitrate(1600, 900)).toBe(17_400_000);
		expect(getHighQualityBitrate(320, 180)).toBe(12_000_000);
		expect(getMp4ExportBitrate({ ...options, width: 7680, height: 4320, frameRate: 60 })).toBe(
			160_000_000,
		);
	});
	it("keeps 24fps on the 30fps quality budget", () => {
		expect(getMp4ExportBitrate({ ...options, frameRate: 24 })).toBe(24_000_000);
	});
	it.each([
		"medium",
		"good",
		"high",
	] as const)("raises reduced %s exports without changing dimensions", (quality) => {
		expect(getMp4ExportBitrate({ ...options, quality })).toBe(16_000_000);
		expect(getMp4ExportBitrate({ ...options, quality, frameRate: 60 })).toBe(32_000_000);
	});
	it("preserves fast and balanced delivery budgets on every backend", () => {
		for (const useModernNativeStaticLayout of [false, true]) {
			expect(
				getMp4ExportBitrate({
					...options,
					encodingMode: "balanced",
					useModernNativeStaticLayout,
				}),
			).toBe(9_600_000);
			expect(
				getMp4ExportBitrate({
					...options,
					encodingMode: "fast",
					useModernNativeStaticLayout,
				}),
			).toBe(6_000_000);
			expect(
				getMp4ExportBitrate({
					...options,
					encodingMode: "balanced",
					frameRate: 60,
					useModernNativeStaticLayout,
				}),
			).toBe(13_576_450);
		}
	});
});
