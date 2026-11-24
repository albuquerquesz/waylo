/**
 * Coalesces high-rate input (pointer moves can fire far above the display
 * refresh rate) into at most one `apply` call per animation frame, always with
 * the most recent value. Seeking a media element on every raw mouse event makes
 * WebKit restart its decoder for positions nobody will ever see.
 */
export interface LatestValueFrameScheduler<T> {
	/** Remember the latest value and make sure a frame is scheduled. */
	schedule(value: T): void;
	/** Apply the pending value immediately (if any), e.g. on mouse up. */
	flush(): void;
	/** Drop the pending value without applying it. */
	cancel(): void;
}

export function createLatestValueFrameScheduler<T>(
	apply: (value: T) => void,
	requestFrame: (callback: () => void) => number = (callback) => requestAnimationFrame(callback),
	cancelFrame: (handle: number) => void = (handle) => cancelAnimationFrame(handle),
): LatestValueFrameScheduler<T> {
	let pending: { value: T } | null = null;
	let handle: number | null = null;

	const run = () => {
		handle = null;
		if (!pending) return;
		const { value } = pending;
		pending = null;
		apply(value);
	};

	return {
		schedule(value) {
			pending = { value };
			if (handle === null) {
				handle = requestFrame(run);
			}
		},
		flush() {
			if (handle !== null) {
				cancelFrame(handle);
				handle = null;
			}
			run();
		},
		cancel() {
			if (handle !== null) {
				cancelFrame(handle);
				handle = null;
			}
			pending = null;
		},
	};
}
