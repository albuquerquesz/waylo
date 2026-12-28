import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import { useCallback } from "react";
import { toast } from "sonner";
import type { MicrophoneTrackSettingsSnapshot, NativeCaptureStopResult } from "./shared";
import { getErrorMessage } from "./shared";
import { useRecordingControls } from "./useRecordingControls";

type NativeCaptureRefs = {
	isRecording: MutableRefObject<boolean>;
	isWarmStartActive: MutableRefObject<boolean>;
	pendingCleanupPath: MutableRefObject<string | null>;
	stopRequestInFlight: MutableRefObject<boolean>;
};

type WebcamActions = {
	pauseWebcamCapture: () => void;
	resumeWebcamCapture: () => void;
	cancelWebcamCapture: () => void;
	stopWebcamRecorder: () => Promise<string | null>;
};

type UseRecordingActionsOptions = {
	recording: boolean;
	paused: boolean;
	starting: boolean;
	countdownActive: boolean;
	finalizing: boolean;
	setRecording: Dispatch<SetStateAction<boolean>>;
	setPaused: Dispatch<SetStateAction<boolean>>;
	setStarting: Dispatch<SetStateAction<boolean>>;
	setFinalizing: Dispatch<SetStateAction<boolean>>;
	setCountdownActive: Dispatch<SetStateAction<boolean>>;
	recordingStartGeneration: MutableRefObject<number>;
	startInFlight: MutableRefObject<boolean>;
	hasPromptedForReselect: MutableRefObject<boolean>;
	hideEditorOverlayCursorByDefault: MutableRefObject<boolean>;
	native: NativeCaptureRefs;
	recordingSessionTimestamp: MutableRefObject<number | null>;
	webcamStartTime: MutableRefObject<number | null>;
	webcamTimeOffsetMs: MutableRefObject<number>;
	resetRecordingClock: (startedAt: number) => void;
	markRecordingPaused: (pausedAt: number) => void;
	markRecordingResumed: (resumedAt: number) => void;
	prepareRecordingStart: () => Promise<{ selectedSource: ProcessedDesktopSource } | null>;
	beginWebcamCapture: () => void;
	webcam: WebcamActions;
	startFallbackRecorder: (
		microphoneDeviceId: string | undefined,
		mainStartedAt: number,
	) => Promise<void>;
	stopMicFallbackRecorder: () => Promise<Blob | null>;
	pauseMicFallbackRecorder: () => void;
	resumeMicFallbackRecorder: () => void;
	storeMicrophoneSidecar: (
		blobPromise: Promise<Blob | null> | null | undefined,
		finalPath: string,
		startDelayMs?: number | null,
		mediaTrackSettings?: MicrophoneTrackSettingsSnapshot | null,
	) => Promise<void>;
	getMicrophoneFallbackMetadata: () => {
		startDelayMs: number | null;
		trackSettings: MicrophoneTrackSettingsSnapshot | null;
	};
	cleanupCapturedMedia: () => void;
	discardActiveNativeCapture: () => Promise<boolean>;
	finalizeRecordingSession: (videoPath: string, webcamPath: string | null) => Promise<void>;
	recoverNativeRecordingSession: (
		micFallbackBlobPromise?: Promise<Blob | null> | null,
		startDelayMs?: number | null,
	) => Promise<string | null>;
	logNativeCaptureDiagnostics: (context: string) => Promise<void>;
	buildNativeCaptureFailureMessage: (context: string, fallbackMessage: string) => Promise<string>;
	notifyRecordingFinalizationFailure: (message: string) => void;
	microphoneEnabled: boolean;
	microphoneDeviceId: string | undefined;
	systemAudioEnabled: boolean;
	countdownDelay: number;
};

export function useRecordingActions({
	recording,
	paused,
	starting,
	countdownActive,
	finalizing,
	setRecording,
	setPaused,
	setStarting,
	setFinalizing,
	setCountdownActive,
	recordingStartGeneration,
	startInFlight,
	hasPromptedForReselect,
	hideEditorOverlayCursorByDefault,
	native,
	recordingSessionTimestamp,
	webcamStartTime,
	webcamTimeOffsetMs,
	resetRecordingClock,
	markRecordingPaused,
	markRecordingResumed,
	prepareRecordingStart,
	beginWebcamCapture,
	webcam,
	startFallbackRecorder,
	stopMicFallbackRecorder,
	pauseMicFallbackRecorder,
	resumeMicFallbackRecorder,
	storeMicrophoneSidecar,
	getMicrophoneFallbackMetadata,
	cleanupCapturedMedia,
	discardActiveNativeCapture,
	finalizeRecordingSession,
	recoverNativeRecordingSession,
	logNativeCaptureDiagnostics,
	buildNativeCaptureFailureMessage,
	notifyRecordingFinalizationFailure,
	microphoneEnabled,
	microphoneDeviceId,
	systemAudioEnabled,
	countdownDelay,
}: UseRecordingActionsOptions) {
	const stopRecording = useCallback(() => {
		recordingStartGeneration.current += 1;
		setPaused(false);

		if (native.isRecording.current && native.isWarmStartActive.current) {
			setRecording(false);
			void (async () => {
				await discardActiveNativeCapture();
				cleanupCapturedMedia();
				await Promise.allSettled([
					stopMicFallbackRecorder(),
					webcam.stopWebcamRecorder(),
					window.wayloAPI?.setRecordingState(false),
				]);
			})();
			return;
		}

		if (!native.isRecording.current) {
			return;
		}
		if (native.stopRequestInFlight.current) {
			return;
		}

		native.stopRequestInFlight.current = true;
		setRecording(false);
		setFinalizing(true);

		void (async () => {
			const stopStart = performance.now();
			console.log("[PERF:RENDERER] Total Stop Sequence: STARTED");

			const { startDelayMs: fallbackStartDelayMs, trackSettings: fallbackTrackSettings } =
				getMicrophoneFallbackMetadata();
			const stoppedAtMs = Date.now();
			markRecordingResumed(stoppedAtMs);
			const micFallbackBlobPromise = stopMicFallbackRecorder();
			const webcamPathPromise = webcam.stopWebcamRecorder();

			const ipcStopStart = performance.now();
			console.log("[PERF:RENDERER] IPC: stopNativeScreenRecording: STARTED");
			let result: NativeCaptureStopResult;
			try {
				result = await window.wayloAPI.stopNativeScreenRecording();
			} catch (error) {
				result = { success: false, error: getErrorMessage(error) };
			}
			native.stopRequestInFlight.current = false;
			console.log(
				`[PERF:RENDERER] IPC: stopNativeScreenRecording: COMPLETED in ${(performance.now() - ipcStopStart).toFixed(2)}ms`,
			);
			if (result.success) {
				native.isRecording.current = false;
				native.isWarmStartActive.current = false;
			}

			try {
				await window.wayloAPI?.setRecordingState(false);
			} catch (stateError) {
				console.warn("Failed to reset main-process recording state:", stateError);
			}

			if (!result.success || !result.path) {
				console.error(
					"Failed to stop native screen recording:",
					result.error ?? result.message,
				);
				void logNativeCaptureDiagnostics("stop-native-screen-recording");
				try {
					const recoveredPath = await recoverNativeRecordingSession(
						micFallbackBlobPromise,
						fallbackStartDelayMs,
					);
					if (recoveredPath) {
						toast.warning(
							"The recording stopped early. Waylo opened the part that was saved.",
							{ description: result.error, duration: 12000 },
						);
						console.log(
							`[PERF:RENDERER] Total Stop Sequence (RECOVERED) in ${(performance.now() - stopStart).toFixed(2)}ms`,
						);
						return;
					}
				} catch (recoveryError) {
					console.error("Failed to recover native screen recording:", recoveryError);
				}

				const failureMessage = await buildNativeCaptureFailureMessage(
					"stop-native-screen-recording",
					"Failed to finish the recording, so the editor was not opened.",
				);
				notifyRecordingFinalizationFailure(failureMessage);
				return;
			}

			const finalPath = result.path;
			const nativeWebcamPath = result.artifact?.webcamPath ?? null;
			if (nativeWebcamPath) {
				webcamTimeOffsetMs.current = result.artifact?.webcamTimeOffsetMs ?? 0;
			}
			try {
				await finalizeRecordingSession(finalPath, nativeWebcamPath);
			} catch (error) {
				console.error("Failed to hand the recording off to the editor:", error);
				notifyRecordingFinalizationFailure(
					"The recording was saved, but Waylo could not open it in the editor. Please try opening it from your recordings.",
				);
				return;
			}

			void (async () => {
				try {
					const webcamReadyPromise = webcamPathPromise.then(async (webcamPath) => {
						console.log(
							"[useRecordingActions] Background native processing: webcamPath is",
							webcamPath,
						);

						if (webcamPath) {
							try {
								await window.wayloAPI.setCurrentRecordingSession({
									videoPath: finalPath,
									webcamPath,
									timeOffsetMs: webcamTimeOffsetMs.current,
									hideOverlayCursorByDefault:
										hideEditorOverlayCursorByDefault.current,
									showOverlayCursorByDefault:
										!hideEditorOverlayCursorByDefault.current,
								});
							} catch (sessionError) {
								console.error(
									"Failed to publish the asynchronously finalized webcam:",
									sessionError,
								);
							}
						}

						return webcamPath;
					});
					const microphoneReadyPromise = storeMicrophoneSidecar(
						micFallbackBlobPromise,
						finalPath,
						fallbackStartDelayMs,
						fallbackTrackSettings,
					);
					const [webcamResult, microphoneResult] = await Promise.allSettled([
						webcamReadyPromise,
						microphoneReadyPromise,
					]);
					const webcamPath =
						(webcamResult.status === "fulfilled" ? webcamResult.value : null) ??
						nativeWebcamPath;
					for (const [taskName, taskResult] of [
						["webcam", webcamResult],
						["microphone sidecar", microphoneResult],
					] as const) {
						if (taskResult.status === "rejected") {
							console.error(
								`[useRecordingActions] ${taskName} finalization failed:`,
								taskResult.reason,
							);
						}
					}

					console.log("[useRecordingActions] Emitting setCurrentRecordingSession with:", {
						finalPath,
						webcamPath,
					});

					await window.wayloAPI.setCurrentRecordingSession({
						videoPath: finalPath,
						webcamPath,
						timeOffsetMs: webcamTimeOffsetMs.current,
						hideOverlayCursorByDefault: hideEditorOverlayCursorByDefault.current,
						showOverlayCursorByDefault: !hideEditorOverlayCursorByDefault.current,
					});

					console.log(
						`[PERF:RENDERER] Background Stop Sequence: COMPLETED in ${(performance.now() - stopStart).toFixed(2)}ms`,
					);
				} catch (backgroundError) {
					console.error("Error in background finalization:", backgroundError);
				} finally {
					if (typeof window.wayloAPI?.hudOverlayClose === "function") {
						console.log(
							"[useRecordingActions] All background tasks finished, closing HUD",
						);
						window.wayloAPI.hudOverlayClose();
					}
				}
			})();
		})();
	}, [
		buildNativeCaptureFailureMessage,
		cleanupCapturedMedia,
		discardActiveNativeCapture,
		finalizeRecordingSession,
		getMicrophoneFallbackMetadata,
		hideEditorOverlayCursorByDefault,
		logNativeCaptureDiagnostics,
		markRecordingResumed,
		native,
		notifyRecordingFinalizationFailure,
		recoverNativeRecordingSession,
		setFinalizing,
		setPaused,
		setRecording,
		stopMicFallbackRecorder,
		storeMicrophoneSidecar,
		webcam,
		webcamTimeOffsetMs,
		recordingStartGeneration,
	]);

	const startRecording = useCallback(async () => {
		if (startInFlight.current) {
			return;
		}

		const startGeneration = recordingStartGeneration.current + 1;
		recordingStartGeneration.current = startGeneration;
		const startWasCancelled = () => recordingStartGeneration.current !== startGeneration;

		hasPromptedForReselect.current = false;
		startInFlight.current = true;
		setStarting(true);

		try {
			const preparedStart = await prepareRecordingStart();
			if (!preparedStart || startWasCancelled()) {
				cleanupCapturedMedia();
				await webcam.stopWebcamRecorder();
				return;
			}

			if (countdownDelay > 0) {
				setCountdownActive(true);
				try {
					const result = await window.wayloAPI.startCountdown(countdownDelay);
					if (!result.success || result.cancelled || startWasCancelled()) {
						cleanupCapturedMedia();
						await webcam.stopWebcamRecorder();
						return;
					}
				} finally {
					setCountdownActive(false);
				}
				recordingSessionTimestamp.current = Date.now();
				resetRecordingClock(recordingSessionTimestamp.current);
			}

			const nativeResult = await window.wayloAPI.startNativeScreenRecording(
				preparedStart.selectedSource,
				{
					capturesSystemAudio: systemAudioEnabled,
					capturesMicrophone: microphoneEnabled,
					microphoneDeviceId,
				},
			);
			if (!nativeResult.success) {
				void logNativeCaptureDiagnostics("start-native-screen-recording");
				throw new Error(
					nativeResult.error ??
						nativeResult.message ??
						"Failed to start Wayland screen recording",
				);
			}

			native.isRecording.current = true;
			native.isWarmStartActive.current = false;
			if (startWasCancelled()) {
				await discardActiveNativeCapture();
				cleanupCapturedMedia();
				await webcam.stopWebcamRecorder();
				return;
			}

			const mainStartedAt = Date.now();
			beginWebcamCapture();
			resetRecordingClock(mainStartedAt);
			webcamTimeOffsetMs.current =
				webcamStartTime.current === null ? 0 : webcamStartTime.current - mainStartedAt;
			if (nativeResult.microphoneFallbackRequired && microphoneEnabled) {
				void logNativeCaptureDiagnostics("start-browser-microphone-fallback");
				await startFallbackRecorder(microphoneDeviceId, mainStartedAt);
			}

			if (startWasCancelled()) {
				await stopMicFallbackRecorder();
				await webcam.stopWebcamRecorder();
				await discardActiveNativeCapture();
				cleanupCapturedMedia();
				return;
			}

			setRecording(true);
			try {
				await window.wayloAPI?.setRecordingState(true);
			} catch (stateError) {
				console.warn("Failed to notify main process that recording started:", stateError);
			}
		} catch (error) {
			console.error("Failed to start Wayland recording:", error);
			alert(
				error instanceof Error
					? `Failed to start recording: ${error.message}`
					: "Failed to start recording",
			);
			setRecording(false);
			if (native.isRecording.current) {
				await discardActiveNativeCapture();
			}
			try {
				await window.wayloAPI?.setRecordingState(false);
			} catch (stateError) {
				console.warn("Failed to reset recording state:", stateError);
			} finally {
				cleanupCapturedMedia();
				await webcam.stopWebcamRecorder();
			}
		} finally {
			startInFlight.current = false;
			setStarting(false);
		}
	}, [
		beginWebcamCapture,
		cleanupCapturedMedia,
		countdownDelay,
		discardActiveNativeCapture,
		hasPromptedForReselect,
		logNativeCaptureDiagnostics,
		microphoneDeviceId,
		microphoneEnabled,
		native,
		prepareRecordingStart,
		recordingStartGeneration,
		recordingSessionTimestamp,
		resetRecordingClock,
		setCountdownActive,
		setRecording,
		setStarting,
		startFallbackRecorder,
		startInFlight,
		stopMicFallbackRecorder,
		systemAudioEnabled,
		webcam,
		webcamStartTime,
		webcamTimeOffsetMs,
	]);

	const { pauseRecording, resumeRecording, cancelRecording, toggleRecording } =
		useRecordingControls({
			recording,
			paused,
			starting,
			countdownActive,
			finalizing,
			setRecording,
			setPaused,
			recordingStartGeneration,
			native,
			webcam,
			pauseMicFallbackRecorder,
			resumeMicFallbackRecorder,
			markRecordingPaused,
			markRecordingResumed,
			cleanupCapturedMedia,
			discardActiveNativeCapture,
			startRecording,
			stopRecording,
		});

	return {
		startRecording,
		stopRecording,
		pauseRecording,
		resumeRecording,
		cancelRecording,
		toggleRecording,
	};
}
