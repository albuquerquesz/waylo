import { describe, expect, it } from "vitest";

import {
	capEncodeQueueByBytes,
	getExportBackpressureProfile,
	getPreferredWebCodecsLatencyModes,
	getVideoFrameBytes,
	getWebCodecsEncodeQueueLimit,
	getWebCodecsKeyFrameInterval,
} from "./exportTuning";

describe("exportTuning", () => {
	it("prefers realtime latency for fast and balanced exports", () => {
		expect(getPreferredWebCodecsLatencyModes("fast")).toEqual(["realtime", "quality"]);
		expect(getPreferredWebCodecsLatencyModes("balanced")).toEqual(["realtime", "quality"]);
		expect(getPreferredWebCodecsLatencyModes("quality")).toEqual(["quality"]);
	});

	it("keeps queue depth bounded by encoding mode", () => {
		expect(getWebCodecsEncodeQueueLimit(60, "fast")).toBe(18);
		expect(getWebCodecsEncodeQueueLimit(60, "balanced")).toBe(24);
		expect(getWebCodecsEncodeQueueLimit(60, "quality")).toBe(30);
		expect(getWebCodecsEncodeQueueLimit(240, "fast")).toBe(24);
		expect(getWebCodecsEncodeQueueLimit(12, "balanced")).toBe(16);
	});

	it("widens keyframe spacing for faster modes", () => {
		expect(getWebCodecsKeyFrameInterval(60, "fast")).toBe(240);
		expect(getWebCodecsKeyFrameInterval(60, "balanced")).toBe(180);
		expect(getWebCodecsKeyFrameInterval(60, "quality")).toBe(150);
	});

	it("uses bounded decode and pending frame buffers across WebCodecs and Breeze", () => {
		const webCodecsProfile = getExportBackpressureProfile({
			encodeBackend: "webcodecs",
			width: 1280,
			height: 720,
			frameRate: 60,
			encodingMode: "balanced",
			hardwareConcurrency: 8,
		});
		const breezeProfile = getExportBackpressureProfile({
			encodeBackend: "ffmpeg",
			width: 1280,
			height: 720,
			frameRate: 60,
			encodingMode: "balanced",
			hardwareConcurrency: 8,
		});

		expect(webCodecsProfile.name).toBe("webcodecs-balanced-plus");
		expect(webCodecsProfile.maxDecodeQueue).toBe(8);
		expect(webCodecsProfile.maxPendingFrames).toBe(12);
		expect(breezeProfile.name).toBe("breeze-balanced-plus");
		expect(breezeProfile.maxDecodeQueue).toBe(8);
		expect(breezeProfile.maxPendingFrames).toBe(12);
		expect(breezeProfile.maxInFlightNativeWrites).toBe(4);
	});

	it("falls back to conservative native settings on low-core or very heavy workloads", () => {
		const breezeLowCoreProfile = getExportBackpressureProfile({
			encodeBackend: "ffmpeg",
			width: 1280,
			height: 720,
			frameRate: 60,
			hardwareConcurrency: 4,
		});
		const breezeHeavyProfile = getExportBackpressureProfile({
			encodeBackend: "ffmpeg",
			width: 3840,
			height: 2160,
			frameRate: 60,
			hardwareConcurrency: 12,
		});

		expect(breezeLowCoreProfile.name).toBe("breeze-conservative");
		expect(breezeLowCoreProfile.maxDecodeQueue).toBe(4);
		expect(breezeLowCoreProfile.maxPendingFrames).toBe(8);
		expect(breezeLowCoreProfile.maxInFlightNativeWrites).toBe(2);

		expect(breezeHeavyProfile.name).toBe("breeze-conservative");
		expect(breezeHeavyProfile.maxDecodeQueue).toBe(4);
		expect(breezeHeavyProfile.maxPendingFrames).toBe(8);
	});

	it("caps the encoder queue by bytes so 4K frames do not pin hundreds of MB", () => {
		expect(getVideoFrameBytes(3840, 2160)).toBe(3840 * 2160 * 4);
		// 1080p and 1440p keep the frame count based limit.
		expect(capEncodeQueueByBytes(24, 1920, 1080)).toBe(24);
		expect(capEncodeQueueByBytes(24, 2560, 1440)).toBe(24);
		// 4K: 384 MiB / 33.2 MB = 12 frames, instead of up to 24 (about 800 MB).
		expect(capEncodeQueueByBytes(24, 3840, 2160)).toBe(12);
		expect(capEncodeQueueByBytes(16, 3840, 2160)).toBe(12);
		// Never starves the encoder, never exceeds the requested limit.
		expect(capEncodeQueueByBytes(24, 7680, 4320)).toBe(8);
		expect(capEncodeQueueByBytes(4, 1280, 720)).toBe(4);
	});
});
