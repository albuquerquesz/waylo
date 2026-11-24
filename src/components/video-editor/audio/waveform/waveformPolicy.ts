/**
 * Limits for building a waveform in the preview. The generator downloads the
 * whole media file and decodes it to raw PCM in memory (about 10 MB per minute
 * of stereo 44.1 kHz audio as 32-bit floats, plus the encoded copy), which can
 * take the WebKitGTK web process down for long or large recordings.
 */
export const WAVEFORM_MAX_SOURCE_BYTES = 512 * 1024 * 1024;
export const WAVEFORM_MAX_SOURCE_DURATION_SECONDS = 30 * 60;

export type WaveformSourceDecision = "generate" | "skip-size" | "skip-duration";

export function decideWaveformSource(input: {
	/** Byte size when known (Content-Length); `null` when unknown. */
	byteLength: number | null;
	/** Media duration when known. */
	durationSeconds?: number | null;
}): WaveformSourceDecision {
	const { byteLength, durationSeconds } = input;
	if (typeof byteLength === "number" && byteLength > WAVEFORM_MAX_SOURCE_BYTES) {
		return "skip-size";
	}
	if (
		typeof durationSeconds === "number" &&
		Number.isFinite(durationSeconds) &&
		durationSeconds > WAVEFORM_MAX_SOURCE_DURATION_SECONDS
	) {
		return "skip-duration";
	}
	return "generate";
}

export class WaveformSkippedError extends Error {
	constructor(readonly reason: Exclude<WaveformSourceDecision, "generate">) {
		super(`Waveform skipped: ${reason}`);
		this.name = "WaveformSkippedError";
	}
}

/** Run async tasks in order with at most `concurrency` of them in flight. */
export function createTaskQueue(concurrency = 1) {
	let active = 0;
	const waiting: Array<() => void> = [];

	const release = () => {
		active -= 1;
		waiting.shift()?.();
	};

	return function run<T>(task: () => Promise<T>): Promise<T> {
		return new Promise<T>((resolve, reject) => {
			const start = () => {
				active += 1;
				let promise: Promise<T>;
				try {
					promise = task();
				} catch (error) {
					release();
					reject(error);
					return;
				}
				promise.then(resolve, reject).finally(release);
			};
			if (active < concurrency) start();
			else waiting.push(start);
		});
	};
}
