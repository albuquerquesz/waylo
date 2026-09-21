import { useCallback, useRef } from "react";
import {
	DiscardNativeCaptureResult,
	NativeCaptureStopResult,
	stopAndDiscardNativeCapture,
} from "./shared";

export function useNativeCaptureState() {
	const isRecording = useRef(false);
	const isWarmStartActive = useRef(false);
	const pendingCleanupPath = useRef<string | null>(null);
	const stopRequestInFlight = useRef(false);

	const discard = useCallback(
		async ({
			stopNativeScreenRecording,
			deleteRecordingFile,
		}: {
			stopNativeScreenRecording: () => Promise<NativeCaptureStopResult>;
			deleteRecordingFile: (path: string) => Promise<unknown>;
		}) => {
			const pendingPath = pendingCleanupPath.current;
			if (pendingPath) {
				try {
					await deleteRecordingFile(pendingPath);
					pendingCleanupPath.current = null;
				} catch (error) {
					console.warn("Failed to delete pending native capture file:", error);
				}
			}

			if (!isRecording.current) {
				return pendingCleanupPath.current === null;
			}
			if (stopRequestInFlight.current) {
				return false;
			}

			stopRequestInFlight.current = true;
			let result: DiscardNativeCaptureResult;
			try {
				result = await stopAndDiscardNativeCapture({
					stopNativeScreenRecording,
					deleteRecordingFile,
				});
			} finally {
				stopRequestInFlight.current = false;
			}

			if (result.stopSucceeded) {
				isRecording.current = false;
				isWarmStartActive.current = false;
			}

			if (!result.deleteSucceeded && result.path) {
				pendingCleanupPath.current = result.path;
			}

			if (!result.stopSucceeded || !result.deleteSucceeded) {
				console.warn("Failed to fully discard native capture:", result.error);
				return false;
			}

			return true;
		},
		[],
	);

	return {
		isRecording,
		isWarmStartActive,
		pendingCleanupPath,
		stopRequestInFlight,
		discard,
	};
}
