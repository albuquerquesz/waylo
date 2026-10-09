import type { ExportEncodingMode, ExportMp4FrameRate, ExportQuality } from "./types";

const MIN_MP4_BITRATE = 2_000_000;
const REFERENCE_FRAME_RATE = 30;
const HD_PIXELS = 1280 * 720;
const FULL_HD_PIXELS = 1920 * 1080;
const UHD_PIXELS = 3840 * 2160;

function interpolateBitrate(
	totalPixels: number,
	startPixels: number,
	endPixels: number,
	startBitrate: number,
	endBitrate: number,
): number {
	const progress = Math.max(
		0,
		Math.min(1, (totalPixels - startPixels) / (endPixels - startPixels)),
	);
	return Math.round(startBitrate + (endBitrate - startBitrate) * progress);
}

export function getEncodingModeBitrateMultiplier(encodingMode: ExportEncodingMode): number {
	switch (encodingMode) {
		case "fast":
			return 0.5;
		case "quality":
			return 1;
		case "balanced":
		default:
			return 0.8;
	}
}

export function getSourceQualityBitrate(width: number, height: number): number {
	const totalPixels = width * height;
	if (totalPixels <= HD_PIXELS) {
		return 8_000_000;
	}
	if (totalPixels <= FULL_HD_PIXELS) {
		return 12_000_000;
	}
	if (totalPixels >= UHD_PIXELS) {
		return 45_000_000;
	}
	return interpolateBitrate(totalPixels, FULL_HD_PIXELS, UHD_PIXELS, 12_000_000, 45_000_000);
}

function getBaseMp4ExportBitrate(width: number, height: number, quality: ExportQuality): number {
	if (quality === "source") {
		return getSourceQualityBitrate(width, height);
	}

	const totalPixels = width * height;
	if (totalPixels <= HD_PIXELS) {
		return 5_000_000;
	}
	if (totalPixels <= FULL_HD_PIXELS) {
		return 8_000_000;
	}
	if (totalPixels >= UHD_PIXELS) {
		return 35_000_000;
	}
	return interpolateBitrate(totalPixels, FULL_HD_PIXELS, UHD_PIXELS, 8_000_000, 35_000_000);
}

/** Higher detail budget shared with the GStreamer capture policy. */
export function getHighQualityBitrate(width: number, height: number): number {
	const pixels = width * height;
	if (pixels <= HD_PIXELS) return 12_000_000;
	if (pixels <= FULL_HD_PIXELS) {
		return interpolateBitrate(pixels, HD_PIXELS, FULL_HD_PIXELS, 12_000_000, 24_000_000);
	}
	return interpolateBitrate(pixels, FULL_HD_PIXELS, UHD_PIXELS, 24_000_000, 80_000_000);
}

function getFrameRateBitrateMultiplier(frameRate: ExportMp4FrameRate): number {
	return Math.sqrt(Math.max(1, frameRate / REFERENCE_FRAME_RATE));
}

export function getMp4ExportBitrate(options: {
	width: number;
	height: number;
	frameRate: ExportMp4FrameRate;
	quality: ExportQuality;
	encodingMode: ExportEncodingMode;
	useModernNativeStaticLayout?: boolean;
}): number {
	if (options.encodingMode === "quality") {
		const base =
			options.quality === "source"
				? getHighQualityBitrate(options.width, options.height)
				: getBaseMp4ExportBitrate(options.width, options.height, options.quality) * 2;
		return Math.max(
			MIN_MP4_BITRATE,
			Math.min(
				160_000_000,
				Math.round(base * Math.max(1, options.frameRate / REFERENCE_FRAME_RATE)),
			),
		);
	}
	return Math.max(
		MIN_MP4_BITRATE,
		Math.round(
			getBaseMp4ExportBitrate(options.width, options.height, options.quality) *
				getFrameRateBitrateMultiplier(options.frameRate) *
				getEncodingModeBitrateMultiplier(options.encodingMode),
		),
	);
}
