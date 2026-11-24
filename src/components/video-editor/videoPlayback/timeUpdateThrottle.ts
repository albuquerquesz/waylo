/**
 * Every `onTimeUpdate` call becomes a React state update on the editor root, so
 * the whole editor tree (settings panel, timeline, preview) re-renders. A 60 fps
 * recording would therefore re-render the editor 60 times per second during
 * playback. The preview itself reads the exact time from refs, so the React
 * copy only needs to follow at a lower rate.
 */
export const PLAYBACK_TIME_STATE_MIN_INTERVAL_MS = 30;

export interface TimeUpdateGate {
	/** Whether a playback tick may publish its time to React state now. */
	shouldPublishPlaybackTick(): boolean;
	/** Record a publish that bypassed the gate (seek, pause, trim skip). */
	markPublished(): void;
}

export function createTimeUpdateGate(
	now: () => number = () => performance.now(),
	minIntervalMs = PLAYBACK_TIME_STATE_MIN_INTERVAL_MS,
): TimeUpdateGate {
	let lastPublishedAt = Number.NEGATIVE_INFINITY;

	return {
		shouldPublishPlaybackTick() {
			const current = now();
			if (current - lastPublishedAt < minIntervalMs) {
				return false;
			}
			lastPublishedAt = current;
			return true;
		},
		markPublished() {
			lastPublishedAt = now();
		},
	};
}
