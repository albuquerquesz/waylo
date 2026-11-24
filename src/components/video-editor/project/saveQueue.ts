import { defaultTimeoutScheduler, type TimeoutScheduler, withTimeout } from "@/lib/withTimeout";

/** Longest a single save task may hold up the ones queued behind it. */
export const SAVE_TASK_TIMEOUT_MS = 30_000;

export interface SaveQueueOptions {
	timeoutMs?: number;
	scheduler?: TimeoutScheduler;
}

/**
 * Serialize save tasks. A task that never settles is abandoned after the
 * timeout (its caller gets `false`) so later saves, autosaves, the close-save
 * and the export flush still run. A task that throws also resolves the chain.
 */
export function createSaveQueue(options: SaveQueueOptions = {}) {
	const timeoutMs = options.timeoutMs ?? SAVE_TASK_TIMEOUT_MS;
	const scheduler = options.scheduler ?? defaultTimeoutScheduler;
	let tail: Promise<unknown> = Promise.resolve();

	return function enqueue(
		task: () => Promise<boolean>,
		onTimeout?: () => void,
	): Promise<boolean> {
		const run = tail
			.catch(() => undefined)
			.then(() =>
				withTimeout(task(), timeoutMs, {
					scheduler,
					fallback: { value: false },
					onTimeout,
				}),
			);
		tail = run.catch(() => undefined);
		return run;
	};
}
