import { describe, expect, it } from "vitest";
import {
	decodeWavPcm,
	looksLikeWav,
	parseWavHeader,
	resolveWavFrameCount,
	WavStreamReader,
} from "./wavPcm";
import { buildWavBytes, makeSyntheticChannels } from "./wavTestUtils";

function readAll(bytes: Uint8Array, chunkSizes: number[], total: number | null = bytes.length) {
	const frames: Float32Array[][] = [[], []];
	let formatFrames: number | null | undefined;
	const reader = new WavStreamReader({
		totalFileBytes: total,
		onFormat: (_f, n) => {
			formatFrames = n;
		},
		onFrames: (channels) => {
			for (let c = 0; c < channels.length; c++) frames[c].push(channels[c]);
		},
	});
	let pos = 0;
	let i = 0;
	while (pos < bytes.length) {
		const size = chunkSizes[i++ % chunkSizes.length];
		reader.push(bytes.subarray(pos, pos + size));
		pos += size;
	}
	const joined = frames.map((parts) => {
		const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
		let o = 0;
		for (const p of parts) {
			out.set(p, o);
			o += p.length;
		}
		return out;
	});
	return { joined, formatFrames, reader };
}

describe("parseWavHeader", () => {
	it("parses a 16-bit stereo header and skips extra chunks", () => {
		const ch = makeSyntheticChannels(100);
		const bytes = buildWavBytes(ch, 48000, { extraChunk: true });
		expect(looksLikeWav(bytes)).toBe(true);
		const result = parseWavHeader(bytes);
		expect(result.status).toBe("ok");
		if (result.status !== "ok") return;
		expect(result.format).toMatchObject({
			channels: 2,
			sampleRate: 48000,
			bitsPerSample: 16,
			bytesPerFrame: 4,
			declaredDataBytes: 400,
		});
		expect(resolveWavFrameCount(result.format, bytes.length)).toBe(100);
	});

	it("asks for more bytes on a truncated header and rejects non WAV data", () => {
		const bytes = buildWavBytes(makeSyntheticChannels(10), 48000);
		expect(parseWavHeader(bytes.subarray(0, 20)).status).toBe("need-more");
		const mp4 = new Uint8Array(64);
		mp4.set([0, 0, 0, 0x20, 0x66, 0x74, 0x79, 0x70]);
		expect(parseWavHeader(mp4).status).toBe("invalid");
	});

	it("uses the file size when the data size is unfinalized", () => {
		const bytes = buildWavBytes(makeSyntheticChannels(250), 44100, { unfinalized: true });
		const result = parseWavHeader(bytes);
		if (result.status !== "ok") throw new Error("expected ok");
		expect(resolveWavFrameCount(result.format, bytes.length)).toBe(250);
		expect(resolveWavFrameCount(result.format, null)).toBeNull();
	});
});

describe("decodeWavPcm", () => {
	it("scales 16 bit like decodeAudioData (value / 32768)", () => {
		const bytes = new Uint8Array(4);
		new DataView(bytes.buffer).setInt16(0, -32768, true);
		new DataView(bytes.buffer).setInt16(2, 16384, true);
		const [mono] = decodeWavPcm(
			bytes,
			{
				kind: "int",
				channels: 1,
				sampleRate: 48000,
				bitsPerSample: 16,
				bytesPerFrame: 2,
				dataOffset: 0,
				declaredDataBytes: 4,
			},
			2,
		);
		expect(Array.from(mono)).toEqual([-1, 0.5]);
	});

	it("round trips 24 bit, 32 bit and float formats within quantization", () => {
		const ch = makeSyntheticChannels(500);
		for (const options of [
			{ bits: 24 as const },
			{ bits: 32 as const },
			{ float: true },
			{ bits: 16 as const },
		]) {
			const bytes = buildWavBytes(ch, 48000, options);
			const header = parseWavHeader(bytes);
			if (header.status !== "ok") throw new Error("expected ok");
			const out = decodeWavPcm(bytes.subarray(header.format.dataOffset), header.format);
			const tolerance = options.bits === 16 ? 1 / 16000 : 1e-6;
			for (let c = 0; c < 2; c++) {
				for (let i = 0; i < 500; i++) {
					expect(Math.abs(out[c][i] - ch[c][i])).toBeLessThan(tolerance);
				}
			}
		}
	});
});

describe("WavStreamReader", () => {
	it("yields the same samples for any chunking, including odd byte splits", () => {
		const ch = makeSyntheticChannels(5000);
		const bytes = buildWavBytes(ch, 48000, { extraChunk: true });
		const header = parseWavHeader(bytes);
		if (header.status !== "ok") throw new Error("expected ok");
		const reference = decodeWavPcm(bytes.subarray(header.format.dataOffset), header.format);

		for (const sizes of [[1], [3], [7, 11, 5], [4096], [bytes.length]]) {
			const { joined, formatFrames, reader } = readAll(bytes, sizes);
			expect(formatFrames).toBe(5000);
			expect(reader.framesRead).toBe(5000);
			for (let c = 0; c < 2; c++) {
				expect(joined[c].length).toBe(5000);
				expect(joined[c]).toEqual(reference[c]);
			}
		}
	});

	it("ignores trailing bytes after the declared data and partial frames", () => {
		const bytes = buildWavBytes(makeSyntheticChannels(100), 48000);
		const padded = new Uint8Array(bytes.length + 7);
		padded.set(bytes);
		const { joined } = readAll(padded, [13], padded.length);
		expect(joined[0].length).toBe(100);
	});

	it("rejects non WAV input", () => {
		const reader = new WavStreamReader({
			totalFileBytes: null,
			onFormat: () => undefined,
			onFrames: () => undefined,
		});
		expect(() => reader.push(new Uint8Array(64))).toThrow(/Invalid WAV/);
	});
});
