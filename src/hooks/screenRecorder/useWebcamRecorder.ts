import { isTauriRuntime } from "@/lib/tauriApi";
import { fixWebmDuration } from "@fix-webm-duration/fix";
import { useCallback } from "react";
import type { MutableRefObject } from "react";
import {
	getVideoExtensionForMimeType,
	isWebmMimeType,
	selectWebcamRecordingMimeType,
} from "../recordingMimeType";
import {
	RECORDER_TIMESLICE_MS,
	RECORDING_FILE_PREFIX,
	WEBCAM_BITRATE,
	WEBCAM_FRAME_RATE,
	WEBCAM_HEIGHT,
	WEBCAM_SUFFIX,
	WEBCAM_WIDTH,
} from "./shared";

type WebcamRecorderRefs = {
	webcamStream: MutableRefObject<MediaStream | null>;
	webcamRecorder: MutableRefObject<MediaRecorder | null>;
	webcamChunks: MutableRefObject<Blob[]>;
	webcamStartTime: MutableRefObject<number | null>;
	webcamTimeOffsetMs: MutableRefObject<number>;
	recordingSessionTimestamp: MutableRefObject<number | null>;
	webcamStopPromise: MutableRefObject<Promise<string | null> | null>;
	webcamStopResolver: MutableRefObject<((path: string | null) => void) | null>;
	pendingWebcamPathPromise: MutableRefObject<Promise<string | null> | null>;
	resolvedWebcamPath: MutableRefObject<string | null>;
};

type UseWebcamRecorderOptions = {
	enabled: boolean;
	deviceId?: string;
	refs: WebcamRecorderRefs;
	getRecordingDurationMs: (endedAt: number) => number;
};

export function useWebcamRecorder({
	enabled,
	deviceId,
	refs,
	getRecordingDurationMs,
}: UseWebcamRecorderOptions) {
	const {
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
	} = refs;

	const prepareWebcamRecorder = useCallback(async () => {
		// On Tauri the runtime records the webcam natively; opening it here
		// as well would make the V4L2 device busy.
		if (!enabled || isTauriRuntime()) {
			resolvedWebcamPath.current = null;
			pendingWebcamPathPromise.current = Promise.resolve(null);
			webcamStartTime.current = null;
			webcamTimeOffsetMs.current = 0;
			return;
		}

		try {
			webcamStream.current = await navigator.mediaDevices.getUserMedia({
				video: deviceId
					? {
							deviceId: { exact: deviceId },
							width: { ideal: WEBCAM_WIDTH },
							height: { ideal: WEBCAM_HEIGHT },
							frameRate: { ideal: WEBCAM_FRAME_RATE, max: WEBCAM_FRAME_RATE },
						}
					: {
							width: { ideal: WEBCAM_WIDTH },
							height: { ideal: WEBCAM_HEIGHT },
							frameRate: { ideal: WEBCAM_FRAME_RATE, max: WEBCAM_FRAME_RATE },
						},
				audio: false,
			});

			const mimeType = selectWebcamRecordingMimeType();
			webcamChunks.current = [];
			resolvedWebcamPath.current = null;
			webcamStopPromise.current = new Promise((resolve) => {
				webcamStopResolver.current = resolve;
			});
			pendingWebcamPathPromise.current = webcamStopPromise.current;

			const recorder = new MediaRecorder(webcamStream.current, {
				videoBitsPerSecond: WEBCAM_BITRATE,
				...(mimeType ? { mimeType } : {}),
			});

			webcamRecorder.current = recorder;
			recorder.ondataavailable = (event) => {
				if (event.data && event.data.size > 0) {
					webcamChunks.current.push(event.data);
				}
			};
			recorder.onerror = () => {
				webcamStopResolver.current?.(null);
				webcamStopResolver.current = null;
			};
			recorder.onstop = async () => {
				const sessionTimestamp = recordingSessionTimestamp.current ?? Date.now();
				const webcamMimeType = recorder.mimeType || mimeType;
				const webcamFileName = `${RECORDING_FILE_PREFIX}${sessionTimestamp}${WEBCAM_SUFFIX}${getVideoExtensionForMimeType(webcamMimeType)}`;

				try {
					if (webcamChunks.current.length === 0) {
						webcamStopResolver.current?.(null);
						return;
					}

					const duration = Math.max(
						0,
						getRecordingDurationMs(Date.now()) - webcamTimeOffsetMs.current,
					);
					const webcamBlob = new Blob(
						webcamChunks.current,
						webcamMimeType ? { type: webcamMimeType } : undefined,
					);
					webcamChunks.current = [];
					const finalBlob = isWebmMimeType(webcamMimeType)
						? await fixWebmDuration(webcamBlob, duration)
						: webcamBlob;
					const arrayBuffer = await finalBlob.arrayBuffer();
					const result = await window.wayloAPI.storeRecordedVideo(
						arrayBuffer,
						webcamFileName,
					);
					webcamStopResolver.current?.(result.success ? (result.path ?? null) : null);
				} catch (error) {
					console.error("Error saving webcam recording:", error);
					webcamStopResolver.current?.(null);
				} finally {
					webcamStopResolver.current = null;
					webcamRecorder.current = null;
					webcamStartTime.current = null;
					if (webcamStream.current) {
						webcamStream.current.getTracks().forEach((track) => track.stop());
						webcamStream.current = null;
					}
				}
			};
		} catch (error) {
			console.warn(
				"Failed to start webcam recording; continuing without webcam layer:",
				error,
			);
			resolvedWebcamPath.current = null;
			pendingWebcamPathPromise.current = Promise.resolve(null);
			webcamStopPromise.current = Promise.resolve(null);
			webcamRecorder.current = null;
			webcamStartTime.current = null;
			webcamTimeOffsetMs.current = 0;
			if (webcamStream.current) {
				webcamStream.current.getTracks().forEach((track) => track.stop());
				webcamStream.current = null;
			}
		}
	}, [
		deviceId,
		enabled,
		getRecordingDurationMs,
		pendingWebcamPathPromise,
		recordingSessionTimestamp,
		resolvedWebcamPath,
		webcamChunks,
		webcamRecorder,
		webcamStartTime,
		webcamStopPromise,
		webcamStopResolver,
		webcamStream,
		webcamTimeOffsetMs,
	]);

	const beginWebcamCapture = useCallback(() => {
		const recorder = webcamRecorder.current;
		if (recorder && recorder.state === "inactive") {
			webcamStartTime.current = Date.now();
			recorder.start(RECORDER_TIMESLICE_MS);
		}
	}, [webcamRecorder, webcamStartTime]);

	const pauseWebcamCapture = useCallback(() => {
		if (webcamRecorder.current?.state === "recording") {
			webcamRecorder.current.pause();
		}
	}, [webcamRecorder]);

	const resumeWebcamCapture = useCallback(() => {
		if (webcamRecorder.current?.state === "paused") {
			webcamRecorder.current.resume();
		}
	}, [webcamRecorder]);

	const cancelWebcamCapture = useCallback(() => {
		webcamChunks.current = [];
		if (webcamRecorder.current && webcamRecorder.current.state !== "inactive") {
			webcamRecorder.current.stop();
		}
		webcamRecorder.current = null;
		webcamStartTime.current = null;
		webcamTimeOffsetMs.current = 0;
		webcamStream.current?.getTracks().forEach((track) => track.stop());
		webcamStream.current = null;
		pendingWebcamPathPromise.current = null;
		resolvedWebcamPath.current = null;
	}, [
		pendingWebcamPathPromise,
		resolvedWebcamPath,
		webcamChunks,
		webcamRecorder,
		webcamStartTime,
		webcamStream,
		webcamTimeOffsetMs,
	]);

	const stopWebcamRecorder = useCallback(async () => {
		const recorder = webcamRecorder.current;
		const pending = webcamStopPromise.current;

		if (!recorder) {
			const result = pending ? await pending : resolvedWebcamPath.current;
			webcamStopPromise.current = null;
			pendingWebcamPathPromise.current = null;
			resolvedWebcamPath.current = result ?? null;
			return result ?? null;
		}

		if (recorder.state !== "inactive") {
			recorder.stop();
		} else if (pending && webcamStopResolver.current) {
			webcamStopResolver.current(resolvedWebcamPath.current);
			webcamStopResolver.current = null;
		}

		const result = pending ? await pending : resolvedWebcamPath.current;
		webcamStopPromise.current = null;
		pendingWebcamPathPromise.current = null;
		resolvedWebcamPath.current = result ?? null;
		webcamRecorder.current = null;
		return result ?? null;
	}, [
		pendingWebcamPathPromise,
		resolvedWebcamPath,
		webcamRecorder,
		webcamStopPromise,
		webcamStopResolver,
	]);

	return {
		prepareWebcamRecorder,
		beginWebcamCapture,
		pauseWebcamCapture,
		resumeWebcamCapture,
		cancelWebcamCapture,
		stopWebcamRecorder,
	};
}
