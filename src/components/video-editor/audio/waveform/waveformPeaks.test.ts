import { describe, expect, it } from "vitest";
import { decodeWavPcm, parseWavHeader, WavStreamReader } from "@/lib/audio/wavPcm";
import { buildWavBytes, makeSyntheticChannels } from "@/lib/audio/wavTestUtils";
import {
	normalizeWaveformPeaks,
	resolveWaveformPeakCount,
	StreamingPeakAccumulator,
} from "./waveformPeaks";

/** Copy of the whole-buffer reference in waveform.worker.ts. */
function referencePeaks(channels: Float32Array[], samples: number): Float32Array {
	const result = new Float32Array(samples);
	const total = channels[0].length;
	const blockSize = total / samples;
	for (let i = 0; i < samples; i++) {
		const start = Math.floor(i * blockSize);
		const end = Math.min(total, Math.floor((i + 1) * blockSize));
		let max = 0;
		const actualEnd = Math.max(start + 1, end);
		for (let j = start; j < actualEnd && j < total; j++) {
			for (let c = 0; c < channels.length; c++) {
				const val = Math.abs(channels[c][j]);
				if (val > max) max = val;
			}
		}
		result[i] = max;
	}
	return result;
}

function streamedPeaks(channels: Float32Array[], peakCount: number, chunk: number) {
	const acc = new StreamingPeakAccumulator(channels[0].length, peakCount);
	for (let s = 0; s < channels[0].length; s += chunk) {
		acc.push(
			channels.map((c) => c.subarray(s, s + chunk)),
			s,
		);
	}
	return acc.finish();
}

describe("StreamingPeakAccumulator", () => {
	it("matches the whole-buffer reference for many chunk sizes and peak counts", () => {
		const channels = makeSyntheticChannels(48_000 * 3 + 123, 2, 7);
		for (const peakCount of [1, 7, 1500, 4000, 100_000]) {
			const reference = referencePeaks(channels, peakCount);
			for (const chunk of [1, 17, 1000, 65_536, 1_000_000]) {
				if (chunk === 1 && peakCount > 1500) continue;
				const streamed = streamedPeaks(
					channels.map((c) => c.subarray(0, 40_000)),
					peakCount,
					chunk,
				);
				const ref = referencePeaks(
					channels.map((c) => c.subarray(0, 40_000)),
					peakCount,
				);
				expect(streamed).toEqual(ref);
			}
			expect(streamedPeaks(channels, peakCount, 65_536)).toEqual(reference);
		}
	});

	it("handles more peaks than frames", () => {
		const channels = makeSyntheticChannels(10, 2, 3);
		expect(streamedPeaks(channels, 25, 3)).toEqual(referencePeaks(channels, 25));
	});

	it("end to end: streamed WAV peaks equal decoded whole-buffer peaks after normalization", () => {
		const frames = 48_000 * 4;
		const source = makeSyntheticChannels(frames, 2, 11);
		const wav = buildWavBytes(source, 48_000);
		const header = parseWavHeader(wav);
		if (header.status !== "ok") throw new Error("expected ok");
		const whole = decodeWavPcm(wav.subarray(header.format.dataOffset), header.format);

		const peakCount = resolveWaveformPeakCount(1500, frames / 48_000);
		const expected = normalizeWaveformPeaks(referencePeaks(whole, peakCount));

		let acc: StreamingPeakAccumulator | null = null;
		const reader = new WavStreamReader({
			totalFileBytes: wav.length,
			maxChannels: 2,
			onFormat: (_f, n) => {
				acc = new StreamingPeakAccumulator(n ?? 0, peakCount);
			},
			onFrames: (channels) => acc?.push(channels),
		});
		for (let pos = 0; pos < wav.length; pos += 65_537) {
			reader.push(wav.subarray(pos, pos + 65_537));
		}
		const finished = acc as StreamingPeakAccumulator | null;
		const actual = normalizeWaveformPeaks((finished as StreamingPeakAccumulator).finish());
		expect(actual.length).toBe(expected.length);
		for (let i = 0; i < expected.length; i++) {
			expect(Math.abs(actual[i] - expected[i])).toBeLessThan(1e-7);
		}
	});
});

describe("resolveWaveformPeakCount", () => {
	it("scales with duration and is capped", () => {
		expect(resolveWaveformPeakCount(1500, 10)).toBe(5000);
		expect(resolveWaveformPeakCount(1500, 1)).toBe(1500);
		expect(resolveWaveformPeakCount(1500, 100_000)).toBe(200_000);
	});
});

describe("normalizeWaveformPeaks", () => {
	it("uses the 99.5th percentile and clamps to 1", () => {
		const peaks = new Float32Array(1000).fill(0.5);
		peaks[999] = 4;
		normalizeWaveformPeaks(peaks);
		expect(peaks[0]).toBeCloseTo(1);
		expect(peaks[999]).toBe(1);
	});

	it("falls back to the absolute max for quiet audio", () => {
		const peaks = new Float32Array(1000);
		peaks[3] = 0.1;
		normalizeWaveformPeaks(peaks);
		expect(peaks[3]).toBeCloseTo(1);
		expect(new Float32Array(4).every((v) => v === 0)).toBe(true);
	});
});
