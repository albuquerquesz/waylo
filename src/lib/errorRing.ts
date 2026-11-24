/**
 * In-memory record of uncaught errors, so a crash report can be copied from
 * the UI or read in the perf overlay without a log file round trip.
 */
export interface AppErrorEntry {
	/** Stable identity used to collapse repeats. */
	key: string;
	source: string;
	message: string;
	stack?: string;
	count: number;
	firstAt: number;
	lastAt: number;
}

export interface ErrorInput {
	source: string;
	message: string;
	stack?: string;
}

export const ERROR_RING_CAPACITY = 100;
export const ERROR_TOAST_INTERVAL_MS = 30_000;

function firstStackLine(stack: string | undefined): string {
	if (!stack) return "";
	const lines = stack.split("\n");
	// Chrome style stacks repeat the message first; WebKit starts at the frame.
	return (lines.find((line) => /^\s*at\s|@/.test(line)) ?? lines[0] ?? "").trim();
}

export function errorKey(input: ErrorInput): string {
	return `${input.source}|${input.message}|${firstStackLine(input.stack)}`;
}

export class ErrorRing {
	private entries: AppErrorEntry[] = [];
	private readonly listeners = new Set<(entry: AppErrorEntry, isNew: boolean) => void>();

	constructor(
		private readonly capacity = ERROR_RING_CAPACITY,
		private readonly now: () => number = () => Date.now(),
	) {}

	/** Add an error. A repeat of a stored one only bumps its counter. */
	push(input: ErrorInput): { entry: AppErrorEntry; isNew: boolean } {
		const key = errorKey(input);
		const time = this.now();
		const existing = this.entries.find((entry) => entry.key === key);
		let result: { entry: AppErrorEntry; isNew: boolean };
		if (existing) {
			existing.count += 1;
			existing.lastAt = time;
			result = { entry: existing, isNew: false };
		} else {
			const entry: AppErrorEntry = {
				key,
				source: input.source,
				message: input.message,
				stack: input.stack,
				count: 1,
				firstAt: time,
				lastAt: time,
			};
			this.entries.push(entry);
			if (this.entries.length > this.capacity) this.entries.shift();
			result = { entry, isNew: true };
		}
		for (const listener of this.listeners) listener(result.entry, result.isNew);
		return result;
	}

	list(): readonly AppErrorEntry[] {
		return this.entries;
	}

	latest(limit: number): AppErrorEntry[] {
		return this.entries.slice(-limit);
	}

	subscribe(listener: (entry: AppErrorEntry, isNew: boolean) => void): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	clear(): void {
		this.entries = [];
	}
}

/** Allows one notification per interval; the first call always passes. */
export function createRateLimiter(
	intervalMs = ERROR_TOAST_INTERVAL_MS,
	now: () => number = () => Date.now(),
) {
	let last: number | null = null;
	return {
		tryAcquire(): boolean {
			const time = now();
			if (last !== null && time - last < intervalMs) return false;
			last = time;
			return true;
		},
	};
}

export function describeError(error: unknown): { message: string; stack?: string } {
	if (error instanceof Error) return { message: error.message || error.name, stack: error.stack };
	if (typeof error === "string") return { message: error };
	try {
		return { message: JSON.stringify(error) ?? String(error) };
	} catch {
		return { message: String(error) };
	}
}

export function formatErrorDetails(entries: readonly AppErrorEntry[], limit = 20): string {
	if (entries.length === 0) return "No errors recorded.";
	return entries
		.slice(-limit)
		.map((entry) => {
			const when = new Date(entry.lastAt).toISOString();
			const head = `[${when}] ${entry.source}${entry.count > 1 ? ` x${entry.count}` : ""}: ${entry.message}`;
			return entry.stack ? `${head}\n${entry.stack}` : head;
		})
		.join("\n\n");
}

interface ErrorEventLike {
	message?: string;
	error?: unknown;
}

interface RejectionEventLike {
	reason?: unknown;
}

/** Record window `error` and `unhandledrejection` events. Returns the uninstall function. */
export function installGlobalErrorHandlers(target: EventTarget, ring: ErrorRing): () => void {
	const onError = (event: Event) => {
		const { message, error } = event as Event & ErrorEventLike;
		const described = error !== undefined && error !== null ? describeError(error) : null;
		ring.push({
			source: "window.error",
			message: described?.message || message || "Unknown error",
			stack: described?.stack,
		});
	};
	const onRejection = (event: Event) => {
		const { reason } = event as Event & RejectionEventLike;
		const described = describeError(reason);
		ring.push({
			source: "unhandledrejection",
			message: described.message,
			stack: described.stack,
		});
	};
	target.addEventListener("error", onError);
	target.addEventListener("unhandledrejection", onRejection);
	return () => {
		target.removeEventListener("error", onError);
		target.removeEventListener("unhandledrejection", onRejection);
	};
}

/** Shared ring for the whole window. */
export const appErrorRing = new ErrorRing();
