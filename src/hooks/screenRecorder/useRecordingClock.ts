import { useCallback, useRef } from "react";
import { getEffectiveRecordingDurationMs } from "@/lib/mediaTiming";

export function useRecordingClock() {
	const startTime = useRef(0);
	const accumulatedPausedDurationMs = useRef(0);
	const pauseStartedAtMs = useRef<number | null>(null);
	const recordingSessionTimestamp = useRef<number | null>(null);
	const webcamStartTime = useRef<number | null>(null);
	const webcamTimeOffsetMs = useRef(0);

	const reset = useCallback((startedAt: number) => {
		startTime.current = startedAt;
		accumulatedPausedDurationMs.current = 0;
		pauseStartedAtMs.current = null;
	}, []);

	const markPaused = useCallback((pausedAt: number) => {
		if (pauseStartedAtMs.current === null) {
			pauseStartedAtMs.current = pausedAt;
		}
	}, []);

	const markResumed = useCallback((resumedAt: number) => {
		if (pauseStartedAtMs.current === null) {
			return;
		}

		accumulatedPausedDurationMs.current += Math.max(0, resumedAt - pauseStartedAtMs.current);
		pauseStartedAtMs.current = null;
	}, []);

	const getDurationMs = useCallback((endedAt: number) => {
		return getEffectiveRecordingDurationMs({
			startTimeMs: startTime.current,
			endTimeMs: endedAt,
			accumulatedPausedDurationMs: accumulatedPausedDurationMs.current,
			pauseStartedAtMs: pauseStartedAtMs.current,
		});
	}, []);

	return {
		startTime,
		recordingSessionTimestamp,
		webcamStartTime,
		webcamTimeOffsetMs,
		reset,
		markPaused,
		markResumed,
		getDurationMs,
	};
}
