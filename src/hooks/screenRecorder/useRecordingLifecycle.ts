import { useEffect } from "react";
import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import { toast } from "sonner";

type NativeCaptureLifecycleRefs = {
	isRecording: MutableRefObject<boolean>;
	isWarmStartActive: MutableRefObject<boolean>;
	pendingCleanupPath: MutableRefObject<string | null>;
	stopRequestInFlight: MutableRefObject<boolean>;
};

type UseRecordingLifecycleOptions = {
	setRecording: Dispatch<SetStateAction<boolean>>;
	recordingStartGeneration: MutableRefObject<number>;
	hasPromptedForReselect: MutableRefObject<boolean>;
	native: NativeCaptureLifecycleRefs;
	stopRecording: () => void;
	cleanupCapturedMedia: () => void;
	discardActiveNativeCapture: () => Promise<boolean>;
	recoverNativeRecordingSession: () => Promise<string | null>;
};

export function useRecordingLifecycle({
	setRecording,
	recordingStartGeneration,
	hasPromptedForReselect,
	native,
	stopRecording,
	cleanupCapturedMedia,
	discardActiveNativeCapture,
	recoverNativeRecordingSession,
}: UseRecordingLifecycleOptions) {
	useEffect(() => {
		let removeTrayListener: (() => void) | undefined;

		if (window.electronAPI?.onStopRecordingFromTray) {
			removeTrayListener = window.electronAPI.onStopRecordingFromTray(stopRecording);
		}

		const removeRecordingStateListener = window.electronAPI?.onRecordingStateChanged?.(
			(state) => {
				setRecording(state.recording);
			},
		);

		const removeRecordingInterruptedListener = window.electronAPI?.onRecordingInterrupted?.(
			(state) => {
				void (async () => {
					recordingStartGeneration.current += 1;
					setRecording(false);
					native.isRecording.current = false;
					native.isWarmStartActive.current = false;
					cleanupCapturedMedia();
					await window.electronAPI.setRecordingState(false);

					if (state.reason !== "window-unavailable") {
						try {
							const recoveredPath = await recoverNativeRecordingSession();
							if (recoveredPath) {
								return;
							}
						} catch (recoveryError) {
							console.error(
								"Failed to recover interrupted native screen recording:",
								recoveryError,
							);
						}
					}

					if (state.reason === "window-unavailable" && !hasPromptedForReselect.current) {
						hasPromptedForReselect.current = true;
						alert(state.message);
						await window.electronAPI.openSourceSelector();
					} else {
						console.error(state.message);
						toast.error(state.message);
					}
				})();
			},
		);

		return () => {
			recordingStartGeneration.current += 1;
			removeTrayListener?.();
			removeRecordingStateListener?.();
			removeRecordingInterruptedListener?.();

			if (native.isRecording.current) {
				if (native.isWarmStartActive.current) {
					void discardActiveNativeCapture();
				} else if (!native.stopRequestInFlight.current) {
					native.stopRequestInFlight.current = true;
					void window.electronAPI
						.stopNativeScreenRecording()
						.then((result) => {
							if (result.success) {
								native.isRecording.current = false;
							}
						})
						.catch((error) => {
							console.warn("Failed to stop native capture during cleanup:", error);
						})
						.finally(() => {
							native.stopRequestInFlight.current = false;
						});
				}
			} else if (native.pendingCleanupPath.current) {
				void discardActiveNativeCapture();
			}

			cleanupCapturedMedia();
		};
	}, [
		cleanupCapturedMedia,
		discardActiveNativeCapture,
		hasPromptedForReselect,
		native,
		recoverNativeRecordingSession,
		recordingStartGeneration,
		setRecording,
		stopRecording,
	]);
}
