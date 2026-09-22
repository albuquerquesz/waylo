import type { MutableRefObject } from "react";
import { useCallback } from "react";
import type { MicrophoneTrackSettingsSnapshot } from "./shared";

type UseRecordingSessionFinalizerOptions = {
	setFinalizing: (finalizing: boolean) => void;
	webcamTimeOffsetMs: MutableRefObject<number>;
	hideEditorOverlayCursorByDefault: MutableRefObject<boolean>;
	stopMicFallbackRecorder: () => Promise<Blob | null>;
	stopWebcamRecorder: () => Promise<string | null>;
	storeMicrophoneSidecar: (
		blobPromise: Promise<Blob | null> | null | undefined,
		finalPath: string,
		startDelayMs?: number | null,
		mediaTrackSettings?: MicrophoneTrackSettingsSnapshot | null,
	) => Promise<void>;
};

export function useRecordingSessionFinalizer({
	setFinalizing,
	webcamTimeOffsetMs,
	hideEditorOverlayCursorByDefault,
	stopMicFallbackRecorder,
	stopWebcamRecorder,
	storeMicrophoneSidecar,
}: UseRecordingSessionFinalizerOptions) {
	const finalizeRecordingSession = useCallback(
		async (videoPath: string, webcamPath: string | null) => {
			const start = performance.now();
			console.log("[PERF:RENDERER] Finalize Session & Switch to Editor: STARTED");
			const hideOverlayCursor = hideEditorOverlayCursorByDefault.current;
			const showOverlayCursor = !hideOverlayCursor;

			let persisted = false;
			try {
				if (webcamPath) {
					await window.electronAPI.setCurrentRecordingSession({
						videoPath,
						webcamPath,
						timeOffsetMs: webcamTimeOffsetMs.current,
						hideOverlayCursorByDefault: hideOverlayCursor,
						showOverlayCursorByDefault: showOverlayCursor,
					});
				} else {
					await window.electronAPI.setCurrentRecordingSession({
						videoPath,
						webcamPath: null,
						timeOffsetMs: 0,
						hideOverlayCursorByDefault: hideOverlayCursor,
						showOverlayCursorByDefault: showOverlayCursor,
					});
				}
				persisted = true;
			} catch (error) {
				console.error("Failed to persist recording session metadata:", error);

				try {
					await window.electronAPI.setCurrentVideoPath(videoPath, {
						hideOverlayCursorByDefault: hideOverlayCursor,
					});
					persisted = true;
				} catch (fallbackError) {
					console.error("Failed to persist fallback video path:", fallbackError);
				}
			}
			if (!persisted) {
				setFinalizing(false);
				throw new Error("Could not save the recording session before opening the editor.");
			}

			setFinalizing(false);
			await window.electronAPI.switchToEditor();
			console.log(
				`[PERF:RENDERER] Finalize Session & Switch to Editor: COMPLETED in ${(performance.now() - start).toFixed(2)}ms`,
			);
		},
		[setFinalizing, webcamTimeOffsetMs, hideEditorOverlayCursorByDefault],
	);

	const recoverNativeRecordingSession = useCallback(
		async (
			micFallbackBlobPromise?: Promise<Blob | null> | null,
			startDelayMs?: number | null,
		) => {
			if (typeof window.electronAPI?.recoverNativeScreenRecording !== "function") {
				return null;
			}

			const result = await window.electronAPI.recoverNativeScreenRecording();
			if (!result.success || !result.path) {
				return null;
			}

			const resolvedMicFallbackBlobPromise =
				micFallbackBlobPromise ?? stopMicFallbackRecorder();
			const webcamPath = await stopWebcamRecorder();
			await storeMicrophoneSidecar(resolvedMicFallbackBlobPromise, result.path, startDelayMs);
			await finalizeRecordingSession(result.path, webcamPath);

			if (typeof window.electronAPI?.hudOverlayClose === "function") {
				window.electronAPI.hudOverlayClose();
			}

			return result.path;
		},
		[
			finalizeRecordingSession,
			stopMicFallbackRecorder,
			stopWebcamRecorder,
			storeMicrophoneSidecar,
		],
	);

	return { finalizeRecordingSession, recoverNativeRecordingSession };
}
