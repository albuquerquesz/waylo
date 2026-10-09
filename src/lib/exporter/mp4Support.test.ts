import { afterEach, describe, expect, it, vi } from "vitest";

import { getOrderedSupportedMp4EncoderCandidates } from "./mp4Support";

describe("getOrderedSupportedMp4EncoderCandidates", () => {
	it("keeps hardware candidates ahead of a preferred software hint", () => {
		const candidates = getOrderedSupportedMp4EncoderCandidates({
			codec: "avc1.640033",
			preferredEncoderPath: {
				codec: "avc1.640033",
				hardwareAcceleration: "prefer-software",
			},
		});

		expect(candidates[0]).toEqual({
			codec: "avc1.640033",
			hardwareAcceleration: "prefer-hardware",
		});
		expect(candidates[1]).toEqual({
			codec: "avc1.4d4033",
			hardwareAcceleration: "prefer-hardware",
		});
		expect(candidates).toContainEqual({
			codec: "avc1.640033",
			hardwareAcceleration: "prefer-software",
		});
		expect(
			candidates.findIndex((candidate) => {
				return (
					candidate.codec === "avc1.640033" &&
					candidate.hardwareAcceleration === "prefer-software"
				);
			}),
		).toBeGreaterThan(
			candidates.findIndex((candidate) => {
				return (
					candidate.codec === "avc1.42001f" &&
					candidate.hardwareAcceleration === "prefer-hardware"
				);
			}),
		);
	});

	it("preserves a preferred hardware path at the front of the list", () => {
		const candidates = getOrderedSupportedMp4EncoderCandidates({
			codec: "avc1.640033",
			preferredEncoderPath: {
				codec: "avc1.4d401f",
				hardwareAcceleration: "prefer-hardware",
			},
		});

		expect(candidates[0]).toEqual({
			codec: "avc1.4d401f",
			hardwareAcceleration: "prefer-hardware",
		});
	});
});

describe("MP4 encoder support probing", () => {
	afterEach(() => vi.unstubAllGlobals());
	it("probes the final preset dimensions, bitrate and FPS", async () => {
		vi.resetModules();
		const isConfigSupported = vi.fn(async () => ({ supported: true }));
		vi.stubGlobal("VideoEncoder", { isConfigSupported });
		const { probeMp4ExportDimensions } = await import(
			"../../components/video-editor/exportDimensions"
		);
		const result = await probeMp4ExportDimensions({
			width: 1920,
			height: 1080,
			quality: "high",
			encodingMode: "quality",
			frameRate: 60,
		});
		expect(result).toMatchObject({ width: 1728, height: 972, capped: false });
		expect(isConfigSupported).toHaveBeenCalledWith(
			expect.objectContaining({
				width: 1728,
				height: 972,
				bitrate: 32_000_000,
				framerate: 60,
				latencyMode: "quality",
			}),
		);
	});
	it("never accepts realtime as a fallback for quality and invalidates caches for mode and budget", async () => {
		vi.resetModules();
		const isConfigSupported = vi.fn(async (config: VideoEncoderConfig) => ({
			supported: config.latencyMode === "realtime",
		}));
		vi.stubGlobal("VideoEncoder", { isConfigSupported });
		const { resolveSupportedMp4EncoderPath, probeSupportedMp4Dimensions } = await import(
			"./mp4Support"
		);
		const options = {
			width: 1280,
			height: 720,
			frameRate: 60,
			bitrate: 24_000_000,
			encodingMode: "quality" as const,
		};
		expect(await resolveSupportedMp4EncoderPath(options)).toBeNull();
		expect(
			isConfigSupported.mock.calls.every(([config]) => config.latencyMode === "quality"),
		).toBe(true);
		const calls = isConfigSupported.mock.calls.length;
		expect(await resolveSupportedMp4EncoderPath(options)).toBeNull();
		expect(isConfigSupported).toHaveBeenCalledTimes(calls);
		expect(
			await resolveSupportedMp4EncoderPath({ ...options, encodingMode: "balanced" }),
		).not.toBeNull();
		await resolveSupportedMp4EncoderPath({ ...options, bitrate: 48_000_000 });
		expect(isConfigSupported.mock.calls.some(([config]) => config.bitrate === 48_000_000)).toBe(
			true,
		);
		const result = await probeSupportedMp4Dimensions({
			...options,
			getBitrate: () => options.bitrate,
		});
		expect(result.encoderPath).toBeNull();
	});
	it("tries codec candidates before reducing dimensions and reports real limits", async () => {
		vi.resetModules();
		vi.stubGlobal("VideoEncoder", {
			isConfigSupported: vi.fn(async (config: VideoEncoderConfig) => ({
				supported: config.codec === "avc1.42001f" && config.width <= 1280,
			})),
		});
		const { probeSupportedMp4Dimensions } = await import("./mp4Support");
		const common = {
			height: 720,
			frameRate: 30,
			encodingMode: "quality" as const,
			getBitrate: () => 12_000_000,
		};
		expect(await probeSupportedMp4Dimensions({ ...common, width: 1280 })).toMatchObject({
			width: 1280,
			capped: false,
			encoderPath: { codec: "avc1.42001f" },
		});
		const limited = await probeSupportedMp4Dimensions({ ...common, width: 1920, height: 1080 });
		expect(limited.capped).toBe(true);
		expect(limited.width).toBeLessThanOrEqual(1280);
		expect(limited.width % 2).toBe(0);
		expect(limited.height % 2).toBe(0);
	});
});
