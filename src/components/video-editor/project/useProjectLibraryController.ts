import { type RefObject, useCallback, useRef } from "react";
import { withTimeout } from "@/lib/withTimeout";
import type { useAppearanceState } from "../state/useAppearanceState";
import type { useProjectState } from "../state/useProjectState";
import type { VideoPlaybackRef } from "../VideoPlayback";
import {
	canDrawThumbnailFrom,
	computeThumbnailLayout,
	THUMBNAIL_HEIGHT,
	THUMBNAIL_TIMEOUT_MS,
	THUMBNAIL_WIDTH,
} from "./projectThumbnail";

type Input = {
	project: ReturnType<typeof useProjectState>;
	appearance: ReturnType<typeof useAppearanceState>;
	videoPlaybackRef: RefObject<VideoPlaybackRef | null>;
};

export function useProjectLibraryController({ project, appearance, videoPlaybackRef }: Input) {
	const { setProjectLibraryEntries } = project;
	const refreshProjectLibrary = useCallback(async () => {
		try {
			const result = await window.electronAPI.listProjectFiles();
			if (!result.success) {
				throw new Error(result.error || "Failed to load project library");
			}

			setProjectLibraryEntries(result.entries);
		} catch (projectLibraryError) {
			console.warn("Unable to refresh project library:", projectLibraryError);
		}
	}, [setProjectLibraryEntries]);

	const cropRegionRef = useRef(appearance.cropRegion);
	cropRegionRef.current = appearance.cropRegion;

	/**
	 * Draw the frame the preview video is showing onto a small 2D canvas. No
	 * second WebGL renderer, no extra seeks, and bounded by a timeout so it can
	 * never hold up a project save. Returns null when no frame is available.
	 */
	const captureProjectThumbnail = useCallback(async () => {
		const video = videoPlaybackRef.current?.video ?? null;
		if (!video || !canDrawThumbnailFrom(video)) return null;

		const draw = async (): Promise<string | null> => {
			const layout = computeThumbnailLayout(
				video.videoWidth,
				video.videoHeight,
				cropRegionRef.current,
			);
			if (!layout) return null;
			const canvas = document.createElement("canvas");
			canvas.width = THUMBNAIL_WIDTH;
			canvas.height = THUMBNAIL_HEIGHT;
			const context = canvas.getContext("2d");
			if (!context) return null;
			context.imageSmoothingEnabled = true;
			context.imageSmoothingQuality = "high";
			const editorBgHsl = getComputedStyle(document.documentElement)
				.getPropertyValue("--editor-bg")
				.trim();
			context.fillStyle = editorBgHsl ? `hsl(${editorBgHsl})` : "#111113";
			context.fillRect(0, 0, THUMBNAIL_WIDTH, THUMBNAIL_HEIGHT);
			context.drawImage(
				video,
				layout.sx,
				layout.sy,
				layout.sw,
				layout.sh,
				layout.dx,
				layout.dy,
				layout.dw,
				layout.dh,
			);
			return canvas.toDataURL("image/png");
		};

		try {
			return await withTimeout(draw(), THUMBNAIL_TIMEOUT_MS, { fallback: { value: null } });
		} catch (thumbnailError) {
			console.warn("Unable to capture project thumbnail:", thumbnailError);
			return null;
		}
	}, [videoPlaybackRef]);

	return { refreshProjectLibrary, captureProjectThumbnail };
}
