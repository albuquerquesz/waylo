import { useCallback, useMemo, useRef, useState } from "react";
import type { UseScreenRecorderReturn } from "./screenRecorder/shared";
import { LINUX_PORTAL_SOURCE } from "./screenRecorder/shared";
import { useMicrophoneFallback } from "./screenRecorder/useMicrophoneFallback";
import { useNativeCaptureState } from "./screenRecorder/useNativeCaptureState";
import { useRecordingActions } from "./screenRecorder/useRecordingActions";
import { useRecordingClock } from "./screenRecorder/useRecordingClock";
import { useRecordingDiagnostics } from "./screenRecorder/useRecordingDiagnostics";
import { useRecordingLifecycle } from "./screenRecorder/useRecordingLifecycle";
import { useRecordingPreferences } from "./screenRecorder/useRecordingPreferences";
import { useRecordingSessionFinalizer } from "./screenRecorder/useRecordingSessionFinalizer";
import { useWebcamRecorder } from "./screenRecorder/useWebcamRecorder";

export type { BrowserMicrophoneProfile, DiscardNativeCaptureResult } from "./screenRecorder/shared";
export {
	createBrowserRecordingOptions,
	createProcessedMicrophoneConstraints,
	normalizeBrowserMicrophoneProfile,
	resolveBrowserCaptureCursorPolicy,
	shouldUseNativeWindowsCaptureForSource,
	stopAndDiscardNativeCapture,
} from "./screenRecorder/shared";
export function useScreenRecorder(): UseScreenRecorderReturn {
	const [recording, setRecording] = useState(false);
	const [paused, setPaused] = useState(false);
	const [starting, setStarting] = useState(false);
	const [finalizing, setFinalizing] = useState(false);
	const [countdownActive, setCountdownActive] = useState(false);
	const webcamRecorder = useRef<MediaRecorder | null>(null);
	const webcamStream = useRef<MediaStream | null>(null);
	const webcamChunks = useRef<Blob[]>([]);
	const recordingStartGeneration = useRef(0);
	const startInFlight = useRef(false);
	const hasPromptedForReselect = useRef(false);
	const pendingWebcamPathPromise = useRef<Promise<string | null> | null>(null);
	const webcamStopPromise = useRef<Promise<string | null> | null>(null);
	const webcamStopResolver = useRef<((path: string | null) => void) | null>(null);
	const resolvedWebcamPath = useRef<string | null>(null);
	const hideEditorOverlayCursorByDefault = useRef(false);
	const recordingClock = useRecordingClock();
	const nativeCapture = useNativeCaptureState();
	const {
		webcamStartTime,
		webcamTimeOffsetMs,
		recordingSessionTimestamp,
		reset: resetRecordingClock,
		markPaused: markRecordingPaused,
		markResumed: markRecordingResumed,
		getDurationMs: getRecordingDurationMs,
	} = recordingClock;
	const {
		isRecording: nativeScreenRecording,
		isWarmStartActive: nativeWarmStartActive,
		pendingCleanupPath: pendingNativeCleanupPath,
		stopRequestInFlight: nativeStopRequestInFlight,
		discard: discardNativeCapture,
	} = nativeCapture;
	const {
		microphoneEnabled,
		microphoneDeviceId,
		systemAudioEnabled,
		webcamEnabled,
		webcamDeviceId,
		webcamDeviceLabel,
		countdownDelay,
		browserMicrophoneProfile,
		requestedBrowserMicrophoneProfile,
		setMicrophoneEnabled,
		setMicrophoneDeviceId,
		setSystemAudioEnabled,
		setWebcamEnabled,
		setWebcamDeviceId,
		setCountdownDelay,
	} = useRecordingPreferences();
	const {
		buildCaptureFailureMessage: buildNativeCaptureFailureMessage,
		logCaptureDiagnostics: logNativeCaptureDiagnostics,
		notifyFinalizationFailure: notifyRecordingFinalizationFailure,
	} = useRecordingDiagnostics(setFinalizing);

	const {
		prepareWebcamRecorder,
		beginWebcamCapture,
		pauseWebcamCapture,
		resumeWebcamCapture,
		cancelWebcamCapture,
		stopWebcamRecorder,
	} = useWebcamRecorder({
		enabled: webcamEnabled,
		deviceId: webcamDeviceId,
		getRecordingDurationMs,
		refs: {
			webcamStream,
			webcamRecorder,
			webcamChunks,
			webcamStartTime,
			webcamTimeOffsetMs,
			recordingSessionTimestamp,
			webcamStopPromise,
			webcamStopResolver,
			pendingWebcamPathPromise,
			resolvedWebcamPath,
		},
	});

	const {
		startFallbackRecorder,
		stop: stopMicFallbackRecorder,
		pause: pauseMicFallbackRecorder,
		resume: resumeMicFallbackRecorder,
		storeSidecar: storeMicrophoneSidecar,
		cleanup: cleanupMicrophoneFallback,
		getMetadata: getMicrophoneFallbackMetadata,
	} = useMicrophoneFallback({
		profile: browserMicrophoneProfile,
		requestedProfile: requestedBrowserMicrophoneProfile,
	});

	const preparePermissions = useCallback(async () => true, []);

	const cleanupCapturedMedia = useCallback(() => {
		cleanupMicrophoneFallback();
	}, [cleanupMicrophoneFallback]);
	const { finalizeRecordingSession, recoverNativeRecordingSession } =
		useRecordingSessionFinalizer({
			setFinalizing,
			webcamTimeOffsetMs,
			hideEditorOverlayCursorByDefault,
			stopMicFallbackRecorder,
			stopWebcamRecorder,
			storeMicrophoneSidecar,
		});

	const prepareRecordingStart = useCallback(async () => {
		hideEditorOverlayCursorByDefault.current = false;
		const selectedSource = (await window.wayloAPI.getSelectedSource()) ?? LINUX_PORTAL_SOURCE;
		const permissionsReady = await preparePermissions();
		if (!permissionsReady) {
			return null;
		}

		const startedAt = Date.now();
		recordingSessionTimestamp.current = startedAt;
		resetRecordingClock(startedAt);
		await prepareWebcamRecorder();

		return { selectedSource };
	}, [preparePermissions, prepareWebcamRecorder, recordingSessionTimestamp, resetRecordingClock]);

	const discardActiveNativeCapture = useCallback(
		() =>
			discardNativeCapture({
				stopNativeScreenRecording: () => window.wayloAPI.stopNativeScreenRecording(),
				deleteRecordingFile: (path) => window.wayloAPI.deleteRecordingFile(path),
			}),
		[discardNativeCapture],
	);
	const nativeActionState = useMemo(
		() => ({
			isRecording: nativeScreenRecording,
			isWarmStartActive: nativeWarmStartActive,
			pendingCleanupPath: pendingNativeCleanupPath,
			stopRequestInFlight: nativeStopRequestInFlight,
		}),
		[
			nativeScreenRecording,
			nativeStopRequestInFlight,
			nativeWarmStartActive,
			pendingNativeCleanupPath,
		],
	);
	const webcamActions = useMemo(
		() => ({
			pauseWebcamCapture,
			resumeWebcamCapture,
			cancelWebcamCapture,
			stopWebcamRecorder,
		}),
		[cancelWebcamCapture, pauseWebcamCapture, resumeWebcamCapture, stopWebcamRecorder],
	);

	const { stopRecording, pauseRecording, resumeRecording, cancelRecording, toggleRecording } =
		useRecordingActions({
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
			native: nativeActionState,
			recordingSessionTimestamp,
			webcamStartTime,
			webcamTimeOffsetMs,
			resetRecordingClock,
			markRecordingPaused,
			markRecordingResumed,
			prepareRecordingStart,
			beginWebcamCapture,
			webcam: webcamActions,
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
		});

	useRecordingLifecycle({
		setRecording,
		recordingStartGeneration,
		hasPromptedForReselect,
		native: nativeActionState,
		stopRecording,
		cleanupCapturedMedia,
		discardActiveNativeCapture,
		recoverNativeRecordingSession,
	});

	return {
		recording,
		paused,
		starting,
		finalizing,
		countdownActive,
		toggleRecording,
		pauseRecording,
		resumeRecording,
		cancelRecording,
		preparePermissions,
		microphoneEnabled,
		setMicrophoneEnabled,
		microphoneDeviceId,
		setMicrophoneDeviceId,
		systemAudioEnabled,
		setSystemAudioEnabled,
		webcamEnabled,
		setWebcamEnabled,
		webcamDeviceId,
		webcamDeviceLabel,
		setWebcamDeviceId,
		countdownDelay,
		setCountdownDelay,
	};
}
