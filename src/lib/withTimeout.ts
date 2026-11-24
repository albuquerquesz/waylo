export interface TimeoutScheduler {
	setTimeout(handler: () => void, ms: number): unknown;
	clearTimeout(handle: unknown): void;
}

export const defaultTimeoutScheduler: TimeoutScheduler = {
	setTimeout: (handler, ms) => setTimeout(handler, ms),
	clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export class TimeoutError extends Error {
	constructor(
		readonly timeoutMs: number,
		label?: string,
	) {
		super(
			label ? `${label} timed out after ${timeoutMs} ms` : `Timed out after ${timeoutMs} ms`,
		);
		this.name = "TimeoutError";
	}
}

export interface WithTimeoutOptions<T> {
	/** When present the promise resolves with this value on timeout instead of rejecting. */
	fallback?: { value: T };
	label?: string;
	scheduler?: TimeoutScheduler;
	/** Aborting clears the timer and rejects with the signal reason. */
	signal?: AbortSignal;
	/** Called once, only when the timeout is what settled the result. */
	onTimeout?: () => void;
}

/**
 * Bound a promise. The timer is always cleared once the result settles, so
 * a fast promise never leaves a pending timeout behind. The wrapped promise
 * itself is not cancelled; callers that own listeners clean up in `onTimeout`.
 */
export function withTimeout<T>(
	promise: Promise<T>,
	timeoutMs: number,
	options: WithTimeoutOptions<T> = {},
): Promise<T> {
	const scheduler = options.scheduler ?? defaultTimeoutScheduler;
	return new Promise<T>((resolve, reject) => {
		let settled = false;
		let onAbort: (() => void) | null = null;
		const finish = (settle: () => void) => {
			if (settled) return;
			settled = true;
			scheduler.clearTimeout(handle);
			if (onAbort) options.signal?.removeEventListener("abort", onAbort);
			settle();
		};
		const handle = scheduler.setTimeout(() => {
			finish(() => {
				options.onTimeout?.();
				if (options.fallback) resolve(options.fallback.value);
				else reject(new TimeoutError(timeoutMs, options.label));
			});
		}, timeoutMs);
		if (options.signal) {
			const signal = options.signal;
			if (signal.aborted) {
				finish(() => reject(signal.reason));
			} else {
				onAbort = () => finish(() => reject(signal.reason));
				signal.addEventListener("abort", onAbort, { once: true });
			}
		}
		promise.then(
			(value) => finish(() => resolve(value)),
			(error) => finish(() => reject(error)),
		);
	});
}
