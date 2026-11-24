import { defaultTimeoutScheduler, type TimeoutScheduler } from "@/lib/withTimeout";

export const SEEK_RETRY_AFTER_MS = 1_500;
export const SEEK_RECOVER_AFTER_MS = 3_000;
/** Longest wait for the first renderable frame after the metadata loads. */
export const PREVIEW_READY_TIMEOUT_MS = 6_000;
/** Longest wait for the nudge seeks inside refreshFrame. */
export const REFRESH_FRAME_TIMEOUT_MS = 800;

export interface SeekableMedia extends EventTarget {
	currentTime: number;
}

export interface SeekWatchdogOptions {
	media: SeekableMedia;
	/** Called once when no `seeked` arrived 3 s after the seek started. */
	onRecover: () => void;
	/** Called when a seek finishes after recovery had been requested. */
	onSettled?: () => void;
	frameDurationSeconds?: number;
	retryAfterMs?: number;
	recoverAfterMs?: number;
	scheduler?: TimeoutScheduler;
}

type Phase = "waiting" | "nudging" | "restoring";

const SAME_TARGET_EPSILON_SECONDS = 0.0005;

/**
 * Watches `seeking` and `seeked` on a media element. If `seeked` does not
 * arrive in 1.5 s it nudges the element by one frame and seeks back (once);
 * if it still has not arrived at 3 s it calls `onRecover`. The nudge seeks
 * are recognised by their target time and do not restart the timers.
 * Returns a function that detaches the listeners and clears the timers.
 */
export function attachSeekWatchdog(options: SeekWatchdogOptions): () => void {
	const {
		media,
		onRecover,
		onSettled,
		frameDurationSeconds = 1 / 30,
		retryAfterMs = SEEK_RETRY_AFTER_MS,
		recoverAfterMs = SEEK_RECOVER_AFTER_MS,
		scheduler = defaultTimeoutScheduler,
	} = options;

	let active: { target: number; nudge: number | null; phase: Phase } | null = null;
	let retryTimer: unknown = null;
	let recoverTimer: unknown = null;
	let recoverRequested = false;

	const clearTimers = () => {
		if (retryTimer !== null) scheduler.clearTimeout(retryTimer);
		if (recoverTimer !== null) scheduler.clearTimeout(recoverTimer);
		retryTimer = null;
		recoverTimer = null;
	};

	const isSelfSeek = (time: number) =>
		active !== null &&
		(Math.abs(time - active.target) < SAME_TARGET_EPSILON_SECONDS ||
			(active.nudge !== null && Math.abs(time - active.nudge) < SAME_TARGET_EPSILON_SECONDS));

	const onSeeking = () => {
		const time = media.currentTime;
		if (isSelfSeek(time)) return;
		clearTimers();
		active = { target: time, nudge: null, phase: "waiting" };
		retryTimer = scheduler.setTimeout(() => {
			retryTimer = null;
			if (!active || active.phase !== "waiting") return;
			const nudge =
				active.target - frameDurationSeconds >= 0
					? active.target - frameDurationSeconds
					: active.target + frameDurationSeconds;
			active.nudge = nudge;
			active.phase = "nudging";
			media.currentTime = nudge;
		}, retryAfterMs);
		recoverTimer = scheduler.setTimeout(() => {
			recoverTimer = null;
			if (!active) return;
			clearTimers();
			active = null;
			recoverRequested = true;
			onRecover();
		}, recoverAfterMs);
	};

	const onSeeked = () => {
		if (!active) {
			if (recoverRequested) {
				recoverRequested = false;
				onSettled?.();
			}
			return;
		}
		if (active.phase === "nudging") {
			active.phase = "restoring";
			media.currentTime = active.target;
			return;
		}
		clearTimers();
		active = null;
		if (recoverRequested) {
			recoverRequested = false;
			onSettled?.();
		}
	};

	media.addEventListener("seeking", onSeeking);
	media.addEventListener("seeked", onSeeked);
	return () => {
		media.removeEventListener("seeking", onSeeking);
		media.removeEventListener("seeked", onSeeked);
		clearTimers();
		active = null;
	};
}
