import { useCallback } from "react";
import type { Dispatch, MutableRefObject, SetStateAction } from "react";

type NativeCaptureRefs = {
	isRecording: MutableRefObject<boolean>;
};

type WebcamActions = {
	pauseWebcamCapture: () => void;
	resumeWebcamCapture: () => void;
	cancelWebcamCapture: () => void;
};

type UseRecordingControlsOptions = {
	recording: boolean;
	paused: boolean;
	starting: boolean;
	countdownActive: boolean;
	finalizing: boolean;
	setRecording: Dispatch<SetStateAction<boolean>>;
	setPaused: Dispatch<SetStateAction<boolean>>;
	recordingStartGeneration: MutableRefObject<number>;
	native: NativeCaptureRefs;
	webcam: WebcamActions;
	pauseMicFallbackRecorder: () => void;
	resumeMicFallbackRecorder: () => void;
	markRecordingPaused: (pausedAt: number) => void;
	markRecordingResumed: (resumedAt: number) => void;
	cleanupCapturedMedia: () => void;
	discardActiveNativeCapture: () => Promise<boolean>;
	startRecording: () => Promise<void>;
	stopRecording: () => void;
};

export function useRecordingControls({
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
}: UseRecordingControlsOptions) {
	const pauseRecording = useCallback(() => {
		if (!recording || paused || !native.isRecording.current) {
			return;
		}

		void (async () => {
			const result = await window.electronAPI.pauseNativeScreenRecording();
			if (!result.success) {
				console.error(
					"Failed to pause native screen recording:",
					result.error ?? result.message,
				);
				return;
			}

			webcam.pauseWebcamCapture();
			pauseMicFallbackRecorder();
			const boundaryMs = Date.now();
			markRecordingPaused(boundaryMs);
			setPaused(true);
			try {
				await window.electronAPI.pauseCursorCapture(boundaryMs);
			} catch (error) {
				console.warn("Failed to pause cursor capture:", error);
			}
		})();
	}, [
		markRecordingPaused,
		native,
		pauseMicFallbackRecorder,
		paused,
		recording,
		setPaused,
		webcam,
	]);

	const resumeRecording = useCallback(() => {
		if (!recording || !paused || !native.isRecording.current) {
			return;
		}

		void (async () => {
			const result = await window.electronAPI.resumeNativeScreenRecording();
			if (!result.success) {
				console.error(
					"Failed to resume native screen recording:",
					result.error ?? result.message,
				);
				return;
			}

			webcam.resumeWebcamCapture();
			resumeMicFallbackRecorder();
			const boundaryMs = Date.now();
			markRecordingResumed(boundaryMs);
			setPaused(false);
			try {
				await window.electronAPI.resumeCursorCapture(boundaryMs);
			} catch (error) {
				console.warn("Failed to resume cursor capture:", error);
			}
		})();
	}, [
		markRecordingResumed,
		native,
		paused,
		recording,
		resumeMicFallbackRecorder,
		setPaused,
		webcam,
	]);

	const cancelRecording = useCallback(() => {
		recordingStartGeneration.current += 1;
		if (!recording) {
			return;
		}

		setPaused(false);
		markRecordingResumed(Date.now());
		webcam.cancelWebcamCapture();
		cleanupCapturedMedia();

		if (native.isRecording.current) {
			setRecording(false);
			void window.electronAPI?.setRecordingState(false);
			void discardActiveNativeCapture();
		}
	}, [
		cleanupCapturedMedia,
		discardActiveNativeCapture,
		markRecordingResumed,
		native,
		recording,
		recordingStartGeneration,
		setPaused,
		setRecording,
		webcam,
	]);

	const toggleRecording = useCallback(() => {
		if (starting || countdownActive || finalizing) {
			return;
		}

		if (recording) {
			stopRecording();
			return;
		}

		void startRecording();
	}, [countdownActive, finalizing, recording, startRecording, starting, stopRecording]);

	return { pauseRecording, resumeRecording, cancelRecording, toggleRecording };
}
