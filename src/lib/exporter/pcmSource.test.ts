import { describe, expect, it } from "vitest";
import { decodeWavPcm, parseWavHeader } from "@/lib/audio/wavPcm";
import { buildWavBytes, makeSyntheticChannels } from "@/lib/audio/wavTestUtils";
import { AudioProcessor } from "./audioEncoder";
import { AudioBufferPcmSource, openWavRangeSource, WavRangePcmSource } from "./pcmSource";

/** Minimal HTTP range server over in-memory bytes. Tracks the largest single response. */
function makeRangeFetch(bytes: Uint8Array, options: { supportRange?: boolean } = {}) {
	const stats = { requests: 0, maxBytes: 0 };
	const fetchImpl = async (_url: string, init?: RequestInit) => {
		stats.requests++;
		const range = (init?.headers as Record<string, string> | undefined)?.Range;
		if (!range || options.supportRange === false) {
			return new Response(bytes.slice(), { status: 200 });
		}
		const match = /bytes=(\d+)-(\d+)/.exec(range);
		if (!match) throw new Error("bad range");
		const start = Number(match[1]);
		const end = Math.min(Number(match[2]), bytes.length - 1);
		const part = bytes.slice(start, end + 1);
		stats.maxBytes = Math.max(stats.maxBytes, part.length);
		return new Response(part, {
			status: 206,
			headers: { "content-range": `bytes ${start}-${end}/${bytes.length}` },
		});
	};
	return { fetchImpl, stats };
}

function fakeAudioBuffer(channels: Float32Array[], sampleRate: number) {
	return {
		length: channels[0].length,
		sampleRate,
		numberOfChannels: channels.length,
		duration: channels[0].length / sampleRate,
		getChannelData: (c: number) => channels[c],
	} as unknown as AudioBuffer;
}

function fakeCtx() {
	return {
		createBuffer: (ch: number, n: number, sr: number) => {
			const data = Array.from({ length: ch }, () => new Float32Array(n));
			return {
				length: n,
				sampleRate: sr,
				numberOfChannels: ch,
				getChannelData: (c: number) => data[c],
				copyToChannel: (src: Float32Array, c: number) => data[c].set(src),
			};
		},
	};
}

function checksum(arrays: Float32Array[]): number {
	let sum = 0;
	for (const a of arrays) for (let i = 0; i < a.length; i++) sum = (sum * 31 + a[i] * 1e6) % 1e9;
	return sum;
}

describe("openWavRangeSource", () => {
	const sampleRate = 48_000;
	const channels = makeSyntheticChannels(sampleRate * 3, 2, 9);
	const wav = buildWavBytes(channels, sampleRate);

	it("opens a long enough 48 kHz WAV and reports exact frames", async () => {
		const { fetchImpl } = makeRangeFetch(wav);
		const source = await openWavRangeSource("http://x/a.wav", {
			requiredSampleRate: sampleRate,
			minFrames: 1000,
			fetchImpl,
		});
		expect(source).not.toBeNull();
		expect(source?.length).toBe(sampleRate * 3);
		expect(source?.duration).toBe(3);
		expect(source?.numberOfChannels).toBe(2);
	});

	it("returns null for short files, other sample rates, no range support and non WAV", async () => {
		const range = makeRangeFetch(wav);
		expect(
			await openWavRangeSource("u", {
				requiredSampleRate: sampleRate,
				fetchImpl: range.fetchImpl,
			}),
		).toBeNull(); // default minimum is two minutes
		expect(
			await openWavRangeSource("u", {
				requiredSampleRate: 44_100,
				minFrames: 1,
				fetchImpl: range.fetchImpl,
			}),
		).toBeNull();
		expect(
			await openWavRangeSource("u", {
				requiredSampleRate: sampleRate,
				minFrames: 1,
				fetchImpl: makeRangeFetch(wav, { supportRange: false }).fetchImpl,
			}),
		).toBeNull();
		expect(
			await openWavRangeSource("u", {
				requiredSampleRate: sampleRate,
				minFrames: 1,
				fetchImpl: makeRangeFetch(new Uint8Array(200_000)).fetchImpl,
			}),
		).toBeNull();
	});

	it("reads windows identical to the whole decoded buffer, fetching only what it needs", async () => {
		const header = parseWavHeader(wav);
		if (header.status !== "ok") throw new Error("expected ok");
		const whole = decodeWavPcm(wav.subarray(header.format.dataOffset), header.format, 2);
		const { fetchImpl, stats } = makeRangeFetch(wav);
		const source = (await openWavRangeSource("u", {
			requiredSampleRate: sampleRate,
			minFrames: 1,
			fetchImpl,
		})) as WavRangePcmSource;
		stats.maxBytes = 0; // ignore the 64 KB header probe
		const window = await source.readWindow(12_345, 12_345 + 4_800);
		expect(stats.maxBytes).toBeLessThanOrEqual(4_800 * 4);
		for (let c = 0; c < 2; c++) {
			expect(window[c]).toEqual(whole[c].subarray(12_345, 12_345 + 4_800));
		}
		// Out of range requests are clamped like AudioBuffer windows.
		const tail = await source.readWindow(sampleRate * 3 - 10, sampleRate * 3 + 500);
		expect(tail[0].length).toBe(10);
		expect((await source.readWindow(-50, 0))[0].length).toBe(0);
	});
});

describe("mixing windows", () => {
	it("stretches from a ranged WAV exactly like from the full in-memory buffer", async () => {
		const sampleRate = 48_000;
		const channels = makeSyntheticChannels(sampleRate * 3, 2, 21);
		const wav = buildWavBytes(channels, sampleRate);
		const header = parseWavHeader(wav);
		if (header.status !== "ok") throw new Error("expected ok");
		const decoded = decodeWavPcm(wav.subarray(header.format.dataOffset), header.format, 2);
		const memory = new AudioBufferPcmSource(fakeAudioBuffer(decoded, sampleRate));
		const { fetchImpl, stats } = makeRangeFetch(wav);
		const ranged = (await openWavRangeSource("u", {
			requiredSampleRate: sampleRate,
			minFrames: 1,
			fetchImpl,
		})) as WavRangePcmSource;

		const processor = new AudioProcessor() as unknown as {
			stretchAudioBuffer: (
				source: AudioBufferPcmSource | WavRangePcmSource,
				speed: number,
				offsetSec: number,
				durationSec: number,
				audibleSec: number,
				ctx: unknown,
			) => Promise<{ length: number; getChannelData: (c: number) => Float32Array }>;
		};

		for (const speed of [1, 2]) {
			const [offset, duration] = [0.7, 1.0];
			const audible = duration / speed;
			const a = await processor.stretchAudioBuffer(
				memory,
				speed,
				offset,
				duration,
				audible,
				fakeCtx(),
			);
			const b = await processor.stretchAudioBuffer(
				ranged,
				speed,
				offset,
				duration,
				audible,
				fakeCtx(),
			);
			expect(b.length).toBe(a.length);
			const sumA = checksum([a.getChannelData(0), a.getChannelData(1)]);
			const sumB = checksum([b.getChannelData(0), b.getChannelData(1)]);
			expect(sumB).toBe(sumA);
			expect(b.getChannelData(0)).toEqual(a.getChannelData(0));
		}
		// Never fetched more than the padded window (1 s * speed + 2 * 0.2 s), far below the 3 s file.
		expect(stats.maxBytes).toBeLessThan(sampleRate * 2 * 4);
	}, 60_000);
});
