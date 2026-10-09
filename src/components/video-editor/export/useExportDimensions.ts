import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
	calculateOutputDimensions,
	DEFAULT_MP4_CODEC,
	type ExportEncodingMode,
	type ExportMp4FrameRate,
	type ExportQuality,
	GIF_SIZE_PRESETS,
	type GifSizePreset,
	type SupportedMp4Dimensions,
} from "@/lib/exporter";
import type { AspectRatio } from "@/utils/aspectRatioUtils";
import {
	calculateMp4ExportDimensions,
	calculateMp4SourceDimensions,
	type Mp4SupportProbeSnapshot,
	probeMp4ExportDimensions,
	shouldDebounceMp4SupportProbe,
} from "../exportDimensions";
import type { CropRegion } from "../types";
import type { VideoPlaybackRef } from "../VideoPlayback";

const MP4_CROP_PROBE_DEBOUNCE_MS = 200;

type Input = {
	videoPlaybackRef: RefObject<VideoPlaybackRef | null>;
	isPreviewReady: boolean;
	aspectRatio: AspectRatio;
	cropRegion: CropRegion;
	mp4FrameRate: ExportMp4FrameRate;
	exportQuality: ExportQuality;
	exportEncodingMode: ExportEncodingMode;
	gifSizePreset: GifSizePreset;
};

export function useExportDimensions({
	videoPlaybackRef,
	isPreviewReady,
	aspectRatio,
	cropRegion,
	mp4FrameRate,
	exportQuality,
	exportEncodingMode,
	gifSizePreset,
}: Input) {
	const [supportedDimensions, setSupportedDimensions] = useState<SupportedMp4Dimensions>({
		width: 1920,
		height: 1080,
		capped: false,
		encoderPath: null,
	});
	const requestRef = useRef(0);
	const previousProbeRef = useRef<Mp4SupportProbeSnapshot | null>(null);
	const sourceDimensions = useMemo(() => {
		const video = isPreviewReady ? videoPlaybackRef.current?.video : null;
		return { width: video?.videoWidth || 1920, height: video?.videoHeight || 1080 };
	}, [isPreviewReady, videoPlaybackRef]);
	const gifOutputDimensions = useMemo(
		() =>
			calculateOutputDimensions(
				sourceDimensions.width,
				sourceDimensions.height,
				gifSizePreset,
				GIF_SIZE_PRESETS,
			),
		[gifSizePreset, sourceDimensions],
	);
	const desiredSourceDimensions = useMemo(
		() =>
			calculateMp4SourceDimensions(
				sourceDimensions.width,
				sourceDimensions.height,
				aspectRatio,
				cropRegion,
			),
		[sourceDimensions, aspectRatio, cropRegion],
	);
	const outputDimensions = useMemo(() => {
		const { width, height } = desiredSourceDimensions;
		const dimensions = {
			medium: calculateMp4ExportDimensions(width, height, "medium"),
			good: calculateMp4ExportDimensions(width, height, "good"),
			high: calculateMp4ExportDimensions(width, height, "high"),
			source: calculateMp4ExportDimensions(width, height, "source"),
		};
		if (supportedDimensions.encoderPath) {
			dimensions[exportQuality] = {
				width: supportedDimensions.width,
				height: supportedDimensions.height,
			};
		}
		return dimensions;
	}, [supportedDimensions, desiredSourceDimensions, exportQuality]);
	const ensureSupportedDimensions = useCallback(
		async (
			frameRate: ExportMp4FrameRate,
			quality = exportQuality,
			encodingMode = exportEncodingMode,
		) => {
			const result = await probeMp4ExportDimensions({
				...desiredSourceDimensions,
				frameRate,
				quality,
				encodingMode,
			});
			if (!result.encoderPath) {
				throw new Error(
					`Video encoding not supported on this system. Tried codec ${DEFAULT_MP4_CODEC} at ${frameRate} FPS in ${encodingMode} mode up to ${desiredSourceDimensions.width}x${desiredSourceDimensions.height}. Try a lower resolution or Balanced encoding.`,
				);
			}
			return result;
		},
		[desiredSourceDimensions, exportQuality, exportEncodingMode],
	);

	useEffect(() => {
		let cancelled = false;
		const requestId = ++requestRef.current;
		const snapshot: Mp4SupportProbeSnapshot = {
			sourceWidth: sourceDimensions.width,
			sourceHeight: sourceDimensions.height,
			targetWidth: desiredSourceDimensions.width,
			targetHeight: desiredSourceDimensions.height,
			aspectRatio,
			frameRate: mp4FrameRate,
		};
		const shouldDebounce = shouldDebounceMp4SupportProbe(previousProbeRef.current, snapshot);
		previousProbeRef.current = snapshot;
		const fallback = { ...desiredSourceDimensions, capped: false, encoderPath: null };
		setSupportedDimensions(fallback);
		const runProbe = () => {
			void ensureSupportedDimensions(mp4FrameRate)
				.then((result) => {
					if (!cancelled && requestId === requestRef.current)
						setSupportedDimensions(result);
				})
				.catch(() => {
					if (!cancelled && requestId === requestRef.current)
						setSupportedDimensions(fallback);
				});
		};
		const timeoutId = shouldDebounce
			? window.setTimeout(runProbe, MP4_CROP_PROBE_DEBOUNCE_MS)
			: null;
		if (timeoutId === null) runProbe();
		return () => {
			cancelled = true;
			if (timeoutId !== null) window.clearTimeout(timeoutId);
		};
	}, [
		sourceDimensions,
		desiredSourceDimensions,
		aspectRatio,
		mp4FrameRate,
		ensureSupportedDimensions,
	]);

	return {
		gifOutputDimensions,
		mp4OutputDimensions: outputDimensions,
		supportedMp4Dimensions: supportedDimensions,
		ensureSupportedMp4Dimensions: ensureSupportedDimensions,
	};
}
