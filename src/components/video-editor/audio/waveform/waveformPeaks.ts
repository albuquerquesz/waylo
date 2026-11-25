/**
 * Pure waveform peak helpers shared by the streaming (WAV) path and tests.
 * The block layout is identical to `waveform.worker.ts` so streamed peaks match
 * the whole-buffer reference.
 */

export const MAX_WAVEFORM_PEAKS = 200_000;

/** Peak count used for a source of the given duration (same rule as the decode path). */
export function resolveWaveformPeakCount(peakCount: number, durationSeconds: number): number {
	const adaptive = Math.max(peakCount, Math.floor(durationSeconds * 500));
	return Math.min(adaptive, MAX_WAVEFORM_PEAKS);
}

/**
 * Accumulates the max absolute sample (across channels) per block while PCM is
 * pushed in order, in chunks of any size. Memory is O(peakCount).
 */
export class StreamingPeakAccumulator {
	private readonly result: Float32Array;
	private readonly blockSize: number;
	private firstActive = 0;
	private consumed = 0;

	constructor(
		private readonly totalFrames: number,
		private readonly peakCount: number,
	) {
		this.result = new Float32Array(Math.max(0, peakCount));
		this.blockSize = peakCount > 0 ? totalFrames / peakCount : 0;
	}

	get framesConsumed(): number {
		return this.consumed;
	}

	push(channels: Float32Array[], startFrame = this.consumed): void {
		if (channels.length === 0 || this.peakCount <= 0 || this.totalFrames <= 0) return;
		const length = channels[0].length;
		const chunkStart = startFrame;
		const chunkEnd = Math.min(startFrame + length, this.totalFrames);
		this.consumed = Math.max(this.consumed, startFrame + length);

		for (let i = this.firstActive; i < this.peakCount; i++) {
			const start = Math.floor(i * this.blockSize);
			if (start >= chunkEnd) break;
			const end = Math.min(this.totalFrames, Math.floor((i + 1) * this.blockSize));
			const actualEnd = Math.max(start + 1, end);

			const lo = Math.max(start, chunkStart);
			const hi = Math.min(actualEnd, chunkEnd);
			let max = this.result[i];
			for (let j = lo; j < hi; j++) {
				const local = j - chunkStart;
				for (let c = 0; c < channels.length; c++) {
					const v = Math.abs(channels[c][local]);
					if (v > max) max = v;
				}
			}
			this.result[i] = max;

			if (actualEnd <= chunkEnd && i === this.firstActive) this.firstActive = i + 1;
		}
	}

	finish(): Float32Array {
		return this.result;
	}
}

/**
 * Robust normalization: scale by the 99.5th percentile so one pop does not
 * flatten the waveform; fall back to the absolute max for very quiet audio.
 * Mutates and returns `peaks`.
 */
export function normalizeWaveformPeaks(peaks: Float32Array): Float32Array {
	let max = 0;
	const sorted = [...peaks].sort((a, b) => a - b);
	const percentileIndex = Math.floor(sorted.length * 0.995);
	const robustMax = sorted[percentileIndex] || 0;

	if (robustMax === 0) {
		for (let i = 0; i < peaks.length; i++) {
			if (peaks[i] > max) max = peaks[i];
		}
	} else {
		max = robustMax;
	}

	if (max > 0) {
		for (let i = 0; i < peaks.length; i++) {
			peaks[i] = Math.min(1.0, peaks[i] / max);
		}
	}
	return peaks;
}
