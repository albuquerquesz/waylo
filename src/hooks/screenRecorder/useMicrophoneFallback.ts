import { useCallback, useRef } from "react";
import type { MutableRefObject } from "react";
import { toast } from "sonner";
import {
	AUDIO_BITRATE_VOICE,
	MICROPHONE_FALLBACK_ERROR_TOAST_ID,
	MICROPHONE_SIDECAR_ERROR_TOAST_ID,
	RECORDER_TIMESLICE_MS,
	BrowserMicrophoneProfile,
	MicrophoneAudioInputDeviceSnapshot,
	MicrophoneFallbackChunkEvent,
	MicrophoneFallbackPauseInterval,
	MicrophoneFallbackRecorderMetadata,
	MicrophoneSidecarOptions,
	MicrophoneTrackSettingsSnapshot,
	createProcessedMicrophoneConstraints,
	getErrorMessage,
} from "./shared";

type MicrophoneFallbackRefs = {
	recorder: MutableRefObject<MediaRecorder | null>;
	chunks: MutableRefObject<Blob[]>;
	startDelayMs: MutableRefObject<number | null>;
	trackSettings: MutableRefObject<MicrophoneTrackSettingsSnapshot | null>;
	requestedConstraints: MutableRefObject<MediaStreamConstraints | null>;
	audioInputDevices: MutableRefObject<MicrophoneAudioInputDeviceSnapshot[] | null>;
	recorderMetadata: MutableRefObject<MicrophoneFallbackRecorderMetadata | null>;
	chunkEvents: MutableRefObject<MicrophoneFallbackChunkEvent[]>;
	recorderStartedAt: MutableRefObject<number | null>;
	pauseStartedAt: MutableRefObject<number | null>;
	pausedDurationMs: MutableRefObject<number>;
	pauseIntervals: MutableRefObject<MicrophoneFallbackPauseInterval[]>;
};

type UseMicrophoneFallbackOptions = {
	profile: MutableRefObject<BrowserMicrophoneProfile>;
	requestedProfile: MutableRefObject<string | null>;
};

function createTrackSettingsSnapshot(stream: MediaStream): MicrophoneTrackSettingsSnapshot | null {
	const track = stream.getAudioTracks()[0];
	const settings = track?.getSettings?.();
	if (!track || !settings) {
		return null;
	}

	const snapshot: MicrophoneTrackSettingsSnapshot = {
		trackId: track.id,
		trackLabel: track.label,
		trackEnabled: track.enabled,
		trackMuted: track.muted,
		trackReadyState: track.readyState,
	};
	for (const key of [
		"autoGainControl",
		"channelCount",
		"deviceId",
		"echoCancellation",
		"groupId",
		"noiseSuppression",
		"sampleRate",
		"sampleSize",
	] as const) {
		const value = settings[key];
		if (value !== undefined) {
			snapshot[key] = value as never;
		}
	}

	return Object.keys(snapshot).length > 0 ? snapshot : null;
}

async function createAudioInputDeviceSnapshot(): Promise<
	MicrophoneAudioInputDeviceSnapshot[] | null
> {
	if (typeof navigator.mediaDevices?.enumerateDevices !== "function") {
		return null;
	}

	const devices = await navigator.mediaDevices.enumerateDevices();
	const audioInputs = devices
		.filter((device) => device.kind === "audioinput")
		.map((device) => ({
			deviceId: device.deviceId,
			...(device.groupId ? { groupId: device.groupId } : {}),
			label: device.label,
		}));

	return audioInputs.length > 0 ? audioInputs : null;
}

export function useMicrophoneFallback({ profile, requestedProfile }: UseMicrophoneFallbackOptions) {
	const refs: MicrophoneFallbackRefs = {
		recorder: useRef(null),
		chunks: useRef([]),
		startDelayMs: useRef(null),
		trackSettings: useRef(null),
		requestedConstraints: useRef(null),
		audioInputDevices: useRef(null),
		recorderMetadata: useRef(null),
		chunkEvents: useRef([]),
		recorderStartedAt: useRef(null),
		pauseStartedAt: useRef(null),
		pausedDurationMs: useRef(0),
		pauseIntervals: useRef([]),
	};
	const {
		recorder,
		chunks,
		startDelayMs,
		trackSettings,
		requestedConstraints,
		audioInputDevices,
		recorderMetadata,
		chunkEvents,
		recorderStartedAt,
		pauseStartedAt,
		pausedDurationMs,
		pauseIntervals,
	} = refs;

	const getRecordedElapsedMs = useCallback(
		(now = performance.now()) => {
			const startedAt = recorderStartedAt.current;
			if (startedAt === null) {
				return 0;
			}

			const currentPauseDuration =
				pauseStartedAt.current === null ? 0 : Math.max(0, now - pauseStartedAt.current);
			return Math.max(
				0,
				Math.round(now - startedAt - pausedDurationMs.current - currentPauseDuration),
			);
		},
		[pauseStartedAt, pausedDurationMs, recorderStartedAt],
	);

	const resetDiagnostics = useCallback(() => {
		chunkEvents.current = [];
		recorderStartedAt.current = null;
		pauseStartedAt.current = null;
		pausedDurationMs.current = 0;
		pauseIntervals.current = [];
	}, [chunkEvents, pauseIntervals, pauseStartedAt, pausedDurationMs, recorderStartedAt]);

	const appendChunk = useCallback(
		(event: BlobEvent) => {
			if (event.data.size <= 0) {
				return;
			}

			chunks.current.push(event.data);
			const startedAt = recorderStartedAt.current;
			if (startedAt === null) {
				return;
			}

			const now = performance.now();
			const elapsedMs = Math.max(0, Math.round(now - startedAt));
			const recordedElapsedMs = getRecordedElapsedMs(now);
			const previous = chunkEvents.current[chunkEvents.current.length - 1];
			chunkEvents.current.push({
				index: chunkEvents.current.length,
				size: event.data.size,
				elapsedMs,
				deltaMs: previous ? Math.max(0, elapsedMs - previous.elapsedMs) : null,
				recordedElapsedMs,
				recordedDeltaMs: previous
					? Math.max(0, recordedElapsedMs - previous.recordedElapsedMs)
					: null,
			});
		},
		[chunkEvents, chunks, getRecordedElapsedMs, recorderStartedAt],
	);

	const closePauseInterval = useCallback(
		(now = performance.now()) => {
			const startedAtPause = pauseStartedAt.current;
			if (startedAtPause === null) {
				return;
			}

			const durationMs = Math.max(0, Math.round(now - startedAtPause));
			pausedDurationMs.current += durationMs;
			const startedAt = recorderStartedAt.current ?? now;
			const lastInterval = pauseIntervals.current[pauseIntervals.current.length - 1];
			if (lastInterval && lastInterval.endElapsedMs === undefined) {
				lastInterval.endElapsedMs = Math.max(
					lastInterval.startElapsedMs,
					Math.round(now - startedAt),
				);
				lastInterval.durationMs = durationMs;
			}
			pauseStartedAt.current = null;
		},
		[pauseIntervals, pauseStartedAt, pausedDurationMs, recorderStartedAt],
	);

	const startFallbackRecorder = useCallback(
		async (microphoneDeviceId: string | undefined, mainStartedAt: number) => {
			try {
				const constraints = createProcessedMicrophoneConstraints(
					microphoneDeviceId,
					profile.current,
				);
				requestedConstraints.current = constraints;
				const stream = await navigator.mediaDevices.getUserMedia(constraints);
				trackSettings.current = createTrackSettingsSnapshot(stream);
				audioInputDevices.current = await createAudioInputDeviceSnapshot().catch(
					() => null,
				);
				console.info("Browser microphone track settings:", trackSettings.current);
				console.info("Browser microphone audio input devices:", audioInputDevices.current);

				chunks.current = [];
				const nextRecorder = new MediaRecorder(stream, {
					mimeType: "audio/webm;codecs=opus",
					audioBitsPerSecond: AUDIO_BITRATE_VOICE,
				});
				recorderMetadata.current = {
					mimeType: nextRecorder.mimeType,
					audioBitsPerSecond: AUDIO_BITRATE_VOICE,
					timesliceMs: RECORDER_TIMESLICE_MS,
				};
				resetDiagnostics();
				recorderStartedAt.current = performance.now();
				nextRecorder.ondataavailable = appendChunk;
				startDelayMs.current = Math.max(0, Date.now() - mainStartedAt);
				nextRecorder.start(RECORDER_TIMESLICE_MS);
				recorder.current = nextRecorder;
			} catch (error) {
				startDelayMs.current = null;
				trackSettings.current = null;
				requestedConstraints.current = null;
				audioInputDevices.current = null;
				recorderMetadata.current = null;
				resetDiagnostics();
				console.warn("Browser microphone fallback failed:", error);
				const permissionDenied =
					error instanceof DOMException &&
					(error.name === "NotAllowedError" || error.name === "SecurityError");
				toast.error(
					permissionDenied
						? "Microphone permission denied. Recording will continue without microphone audio."
						: `${getErrorMessage(error)}. Recording will continue without microphone audio.`,
					{ id: MICROPHONE_FALLBACK_ERROR_TOAST_ID, duration: 10000 },
				);
			}
		},
		[
			appendChunk,
			profile,
			resetDiagnostics,
			requestedConstraints,
			startDelayMs,
			trackSettings,
			audioInputDevices,
			recorderMetadata,
			recorder,
			chunks,
			recorderStartedAt,
		],
	);

	const stop = useCallback((): Promise<Blob | null> => {
		return new Promise((resolve) => {
			const current = recorder.current;
			if (!current || current.state === "inactive") {
				recorder.current = null;
				resolve(null);
				return;
			}
			closePauseInterval();
			current.ondataavailable = appendChunk;
			current.onstop = () => {
				const blob =
					chunks.current.length > 0
						? new Blob(chunks.current, { type: current.mimeType })
						: null;
				chunks.current = [];
				current.stream.getTracks().forEach((track) => track.stop());
				recorder.current = null;
				recorderStartedAt.current = null;
				resolve(blob);
			};
			current.stop();
		});
	}, [appendChunk, chunks, closePauseInterval, recorder, recorderStartedAt]);

	const pause = useCallback(() => {
		const current = recorder.current;
		if (current?.state !== "recording") {
			return;
		}
		try {
			current.requestData();
		} catch (error) {
			console.warn("Failed to flush microphone fallback chunk before pause:", error);
		}
		current.pause();
		const now = performance.now();
		const startedAt = recorderStartedAt.current ?? now;
		pauseStartedAt.current = now;
		pauseIntervals.current.push({ startElapsedMs: Math.max(0, Math.round(now - startedAt)) });
	}, [pauseIntervals, pauseStartedAt, recorder, recorderStartedAt]);

	const resume = useCallback(() => {
		const current = recorder.current;
		if (current?.state !== "paused") {
			return;
		}
		closePauseInterval();
		current.resume();
	}, [closePauseInterval, recorder]);

	const storeSidecar = useCallback(
		async (
			blobPromise: Promise<Blob | null> | null | undefined,
			finalPath: string,
			startDelay?: number | null,
			mediaTrackSettings?: MicrophoneTrackSettingsSnapshot | null,
		) => {
			const blob = await blobPromise;
			if (!blob) {
				resetDiagnostics();
				return;
			}

			try {
				const effectiveStartDelay = startDelay ?? startDelayMs.current;
				const effectiveTrackSettings = mediaTrackSettings ?? trackSettings.current;
				const options: MicrophoneSidecarOptions = {
					...(Number.isFinite(effectiveStartDelay) && (effectiveStartDelay ?? 0) >= 0
						? { startDelayMs: effectiveStartDelay ?? 0 }
						: {}),
					browserMicrophoneProfile: profile.current,
					...(requestedProfile.current
						? { requestedBrowserMicrophoneProfile: requestedProfile.current }
						: {}),
					...(requestedConstraints.current
						? { requestedConstraints: requestedConstraints.current }
						: {}),
					...(effectiveTrackSettings
						? { mediaTrackSettings: effectiveTrackSettings }
						: {}),
					...(audioInputDevices.current
						? { audioInputDevices: audioInputDevices.current }
						: {}),
					...(recorderMetadata.current
						? { mediaRecorder: recorderMetadata.current }
						: {}),
					...(chunkEvents.current.length > 0
						? { chunkEvents: [...chunkEvents.current] }
						: {}),
					...(pauseIntervals.current.length > 0
						? {
								pauseIntervals: pauseIntervals.current.map((interval) => ({
									...interval,
								})),
							}
						: {}),
				};
				const result = await window.electronAPI.storeMicrophoneSidecar(
					await blob.arrayBuffer(),
					finalPath,
					options,
				);
				if (!result.success) {
					const message =
						result.error || "Failed to save the fallback microphone audio track";
					console.warn("Failed to store microphone sidecar:", message);
					toast.error(
						`${message}. Recording was saved without the fallback microphone track.`,
						{ id: MICROPHONE_SIDECAR_ERROR_TOAST_ID, duration: 10000 },
					);
				}
			} catch (error) {
				console.warn("Failed to store microphone sidecar:", error);
				toast.error(
					`${getErrorMessage(error)}. Recording was saved without the fallback microphone track.`,
					{ id: MICROPHONE_SIDECAR_ERROR_TOAST_ID, duration: 10000 },
				);
			} finally {
				startDelayMs.current = null;
				trackSettings.current = null;
				requestedConstraints.current = null;
				audioInputDevices.current = null;
				recorderMetadata.current = null;
				resetDiagnostics();
			}
		},
		[
			audioInputDevices,
			chunkEvents,
			pauseIntervals,
			profile,
			recorderMetadata,
			requestedConstraints,
			requestedProfile,
			resetDiagnostics,
			startDelayMs,
			trackSettings,
		],
	);

	const cleanup = useCallback(() => {
		const current = recorder.current;
		if (current) {
			try {
				if (current.state !== "inactive") current.stop();
				current.stream.getTracks().forEach((track) => track.stop());
			} catch {
				// The browser may already have closed the recorder during teardown.
			}
		}
		recorder.current = null;
		chunks.current = [];
		trackSettings.current = null;
		requestedConstraints.current = null;
		audioInputDevices.current = null;
		recorderMetadata.current = null;
		resetDiagnostics();
	}, [
		audioInputDevices,
		chunks,
		recorder,
		recorderMetadata,
		requestedConstraints,
		resetDiagnostics,
		trackSettings,
	]);

	const getMetadata = useCallback(
		() => ({ startDelayMs: startDelayMs.current, trackSettings: trackSettings.current }),
		[startDelayMs, trackSettings],
	);

	return {
		startFallbackRecorder,
		stop,
		pause,
		resume,
		storeSidecar,
		cleanup,
		getMetadata,
	};
}
