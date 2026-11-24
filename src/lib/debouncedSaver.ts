import { defaultTimeoutScheduler, type TimeoutScheduler } from "./withTimeout";

export interface DebouncedSaver<T> {
	/** Remember the latest value and (re)start the quiet-period timer. */
	schedule(value: T): void;
	/** Save the pending value now, if there is one. */
	flush(): void;
	/** Drop the pending value without saving. */
	cancel(): void;
	hasPending(): boolean;
}

export interface DebouncedSaverOptions {
	delayMs?: number;
	scheduler?: TimeoutScheduler;
}

/**
 * Collapse a burst of saves into one write after `delayMs` of quiet. Only the
 * last value is saved; `flush` lets callers force the write on unmount or
 * when the page is hidden so nothing is lost.
 */
export function createDebouncedSaver<T>(
	save: (value: T) => void,
	{ delayMs = 400, scheduler = defaultTimeoutScheduler }: DebouncedSaverOptions = {},
): DebouncedSaver<T> {
	let timer: unknown = null;
	let pending: { value: T } | null = null;

	const clearTimer = () => {
		if (timer !== null) {
			scheduler.clearTimeout(timer);
			timer = null;
		}
	};

	const flush = () => {
		clearTimer();
		if (!pending) return;
		const { value } = pending;
		pending = null;
		save(value);
	};

	return {
		schedule(value) {
			pending = { value };
			clearTimer();
			timer = scheduler.setTimeout(flush, delayMs);
		},
		flush,
		cancel() {
			clearTimer();
			pending = null;
		},
		hasPending: () => pending !== null,
	};
}
