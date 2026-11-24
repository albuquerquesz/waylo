/** Quiet time after the last playhead move before sidecar audio is seeked. */
export const AUDIO_SEEK_SETTLE_MS = 150;

export interface AudioSeekPolicyInput {
	/** The timeline time differs from the previous sync. */
	timelineChanged: boolean;
	/** The change is a jump (seek), not a regular playback tick. */
	timelineJumped: boolean;
	isPlaying: boolean;
	/** Milliseconds since the previous timeline time change. */
	msSinceLastTimelineChange: number;
	/** Milliseconds since the previous jump (seek) of the timeline time. */
	msSinceLastJump: number;
	/** A seek was skipped earlier and still waits for the playhead to settle. */
	deferralPending: boolean;
	/** This call is the settle timer firing. */
	settled?: boolean;
	settleMs?: number;
}

export type AudioSeekDecision = "seek" | "defer";

/**
 * Decide whether sidecar audio elements may be seeked now. Seeking them on
 * every scrub step costs a pipeline seek per element per step, so while the
 * playhead keeps moving the seek is deferred and done once it settles.
 * A lone click-seek or trim skip still seeks immediately.
 */
export function audioSeekPolicy({
	timelineChanged,
	timelineJumped,
	isPlaying,
	msSinceLastTimelineChange,
	msSinceLastJump,
	deferralPending,
	settled = false,
	settleMs = AUDIO_SEEK_SETTLE_MS,
}: AudioSeekPolicyInput): AudioSeekDecision {
	if (settled) return "seek";
	if (!timelineChanged) return deferralPending ? "defer" : "seek";
	// Paused: any rapid movement is a scrub. Playing: regular ticks are not, and a
	// lone jump (a trim skip, a click) seeks at once; only repeated jumps are a drag.
	const scrubbing = isPlaying
		? timelineJumped && msSinceLastJump < settleMs
		: msSinceLastTimelineChange < settleMs;
	return scrubbing ? "defer" : "seek";
}
