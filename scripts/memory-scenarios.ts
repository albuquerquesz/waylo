/**
 * Child process for scripts/memory-harness.mjs. Runs ONE scenario and prints a
 * single JSON line. Not part of the vitest suite.
 *
 * Usage (via the orchestrator): scenario name, minutes of synthetic audio.
 */
import { readFileSync } from "node:fs";
import { StreamingPeakAccumulator } from "../src/components/video-editor/audio/waveform/waveformPeaks";
import { decodeWavPcm, parseWavHeader, WavStreamReader } from "../src/lib/audio/wavPcm";
import { clonePlain } from "../src/lib/clonePlain";
import { capEncodeQueueByBytes, getVideoFrameBytes } from "../src/lib/exporter/exportTuning";
import { WavRangePcmSource } from "../src/lib/exporter/pcmSource";

const SAMPLE_RATE = 48_000;
const CHANNELS = 2;
const BYTES_PER_FRAME = CHANNELS * 2; // 16 bit PCM
const GEN_CHUNK_FRAMES = SAMPLE_RATE * 2; // generate 2 s at a time

type Result = Record<string, unknown>;

function kb(field: string): number {
	const text = readFileSync("/proc/self/status", "utf8");
	const match = new RegExp(`${field}:\\s+(\\d+) kB`).exec(text);
	return match ? Number(match[1]) / 1024 : Number.NaN;
}

/** The new paths release their chunks as they go; collect so VmHWM shows the live set, not GC laziness. */
function collect(): void {
	(globalThis as { gc?: () => void }).gc?.();
}

const baselineRssMb = kb("VmRSS");
const mb = (n: number) => Math.round(n * 10) / 10;

function finish(scenario: string, minutes: number, extra: Result = {}): void {
	const peakRssMb = kb("VmHWM");
	console.log(
		JSON.stringify({
			scenario,
			minutes,
			baselineRssMb: mb(baselineRssMb),
			peakRssMb: mb(peakRssMb),
			peakDeltaMb: mb(peakRssMb - baselineRssMb),
			heapUsedMb: mb(process.memoryUsage().heapUsed / 1048576),
			...extra,
		}),
	);
}

/** Deterministic 16 bit stereo PCM bytes for frames [start, start + count). */
function syntheticPcmBytes(startFrame: number, count: number): Uint8Array {
	const out = new Uint8Array(count * BYTES_PER_FRAME);
	const view = new DataView(out.buffer);
	for (let i = 0; i < count; i++) {
		const f = startFrame + i;
		const env = 0.2 + 0.7 * Math.abs(Math.sin(f / 7000));
		const noise = ((Math.imul(f, 2654435761) >>> 8) & 0xffff) / 32768 - 1;
		const s = Math.round(noise * env * 30000);
		view.setInt16(i * 4, s, true);
		view.setInt16(i * 4 + 2, Math.round(s * 0.5), true);
	}
	return out;
}

function wavHeader(frames: number): Uint8Array {
	const dataBytes = frames * BYTES_PER_FRAME;
	const h = new Uint8Array(44);
	const v = new DataView(h.buffer);
	const put = (o: number, t: string) => {
		for (let i = 0; i < t.length; i++) h[o + i] = t.charCodeAt(i);
	};
	put(0, "RIFF");
	v.setUint32(4, 36 + dataBytes, true);
	put(8, "WAVE");
	put(12, "fmt ");
	v.setUint32(16, 16, true);
	v.setUint16(20, 1, true);
	v.setUint16(22, CHANNELS, true);
	v.setUint32(24, SAMPLE_RATE, true);
	v.setUint32(28, SAMPLE_RATE * BYTES_PER_FRAME, true);
	v.setUint16(32, BYTES_PER_FRAME, true);
	v.setUint16(34, 16, true);
	put(36, "data");
	v.setUint32(40, dataBytes, true);
	return h;
}

function peakCountFor(frames: number) {
	return Math.min(200_000, Math.max(1500, Math.floor((frames / SAMPLE_RATE) * 500)));
}

/** Whole file as one Uint8Array, like `await response.arrayBuffer()`. */
function buildWholeFile(frames: number): Uint8Array {
	const file = new Uint8Array(44 + frames * BYTES_PER_FRAME);
	file.set(wavHeader(frames), 0);
	for (let f = 0; f < frames; f += GEN_CHUNK_FRAMES) {
		const n = Math.min(GEN_CHUNK_FRAMES, frames - f);
		file.set(syntheticPcmBytes(f, n), 44 + f * BYTES_PER_FRAME);
	}
	return file;
}

function digest(values: Float32Array): number {
	let h = 0;
	for (let i = 0; i < values.length; i += 97)
		h = (h * 31 + Math.round(values[i] * 1e6)) % 1_000_000_007;
	return h;
}

// ---------------------------------------------------------------- waveform
function waveformOld(minutes: number) {
	const frames = Math.round(minutes * 60 * SAMPLE_RATE);
	// 1) response.arrayBuffer(): the whole file. 2) decodeAudioData: float channels.
	// 3) channel.slice() to transfer to the worker. Peaks computed from the slices.
	const file = buildWholeFile(frames);
	const header = parseWavHeader(file);
	if (header.status !== "ok") throw new Error("bad header");
	const decoded = decodeWavPcm(file.subarray(header.format.dataOffset), header.format, 2);
	const sliced = decoded.map((c) => c.slice());
	const acc = new StreamingPeakAccumulator(frames, peakCountFor(frames));
	acc.push(sliced, 0);
	finish("waveform-old", minutes, { peaksDigest: digest(acc.finish()) });
}

function waveformNew(minutes: number) {
	const frames = Math.round(minutes * 60 * SAMPLE_RATE);
	let acc: StreamingPeakAccumulator | null = null;
	const reader = new WavStreamReader({
		totalFileBytes: 44 + frames * BYTES_PER_FRAME,
		maxChannels: 2,
		onFormat: (_f, n) => {
			acc = new StreamingPeakAccumulator(n ?? 0, peakCountFor(frames));
		},
		onFrames: (channels) => (acc as StreamingPeakAccumulator | null)?.push(channels),
	});
	reader.push(wavHeader(frames));
	// 256 KiB network sized chunks; the "file" is generated on the fly (it lives on disk in reality).
	const chunkFrames = 65_536;
	for (let f = 0; f < frames; f += chunkFrames) {
		reader.push(syntheticPcmBytes(f, Math.min(chunkFrames, frames - f)));
		if (((f / chunkFrames) & 63) === 0) collect();
	}
	finish("waveform-new", minutes, {
		peaksDigest: digest((acc as unknown as StreamingPeakAccumulator).finish()),
	});
}

// ------------------------------------------------------------ export audio
/** Old: decode the sidecar into one stereo Float32 AudioBuffer, then mix 30 s chunks from it. */
function exportAudioOld(minutes: number) {
	const frames = Math.round(minutes * 60 * SAMPLE_RATE);
	const buffer = [new Float32Array(frames), new Float32Array(frames)];
	for (let f = 0; f < frames; f += GEN_CHUNK_FRAMES) {
		const n = Math.min(GEN_CHUNK_FRAMES, frames - f);
		const pcm = decodeWavPcm(syntheticPcmBytes(f, n), parseHeaderFormat(), 2);
		buffer[0].set(pcm[0], f);
		buffer[1].set(pcm[1], f);
	}
	let sum = 0;
	const chunk = SAMPLE_RATE * 30;
	for (let s = 0; s < frames; s += chunk) {
		const mix = buffer.map((c) => c.slice(s, Math.min(frames, s + chunk))); // chunk render
		sum = (sum + digest(mix[0]) + digest(mix[1])) % 1_000_000_007;
	}
	finish("export-audio-old", minutes, { mixDigest: sum });
}

function parseHeaderFormat() {
	const h = parseWavHeader(wavHeader(1));
	if (h.status !== "ok") throw new Error("bad header");
	return h.format;
}

/** New: ranged reads (generated on demand, no file held), one 30 s window at a time. */
async function exportAudioNew(minutes: number) {
	const frames = Math.round(minutes * 60 * SAMPLE_RATE);
	const header = wavHeader(frames);
	const fetchImpl = async (_url: string, init?: RequestInit) => {
		const range = (init?.headers as Record<string, string>).Range;
		const m = /bytes=(\d+)-(\d+)/.exec(range);
		if (!m) throw new Error("range");
		const start = Number(m[1]);
		const end = Number(m[2]);
		const out = new Uint8Array(end - start + 1);
		const dataStart = Math.max(start, 44);
		if (start < 44) out.set(header.subarray(start, Math.min(44, end + 1)), 0);
		if (end >= 44) {
			const f0 = Math.floor((dataStart - 44) / BYTES_PER_FRAME);
			const pcm = syntheticPcmBytes(
				f0,
				Math.ceil((end - dataStart + 1) / BYTES_PER_FRAME) + 1,
			);
			out.set(
				pcm.subarray(
					dataStart - 44 - f0 * BYTES_PER_FRAME,
					dataStart - 44 - f0 * BYTES_PER_FRAME + (end - dataStart + 1),
				),
				dataStart - start,
			);
		}
		return new Response(out, { status: 206 });
	};
	const source = new WavRangePcmSource(
		"mem://sidecar.wav",
		parseHeaderFormat(),
		frames,
		fetchImpl,
	);
	let sum = 0;
	const chunk = SAMPLE_RATE * 30;
	for (let s = 0; s < frames; s += chunk) {
		const mix = await source.readWindow(s, Math.min(frames, s + chunk));
		sum = (sum + digest(mix[0]) + digest(mix[1])) % 1_000_000_007;
		collect();
	}
	finish("export-audio-new", minutes, { mixDigest: sum });
}

// ----------------------------------------------------------------- history
function dataUrl(sizeBytes: number, seed: number): string {
	return `data:image/png;base64,${String.fromCharCode(65 + (seed % 26)).repeat(sizeBytes)}`;
}

function history(mode: "structured" | "plain") {
	const entries = 100;
	const imageBytes = 1_000_000;
	const image = dataUrl(imageBytes, 1);
	const stack: unknown[] = [];
	for (let i = 0; i < entries; i++) {
		const snapshot = {
			zoomRegions: [{ id: `z${i}`, startMs: i, endMs: i + 10 }],
			annotationRegions: [{ id: "a1", type: "image", imageContent: image, x: i }],
		};
		stack.push(mode === "structured" ? structuredClone(snapshot) : clonePlain(snapshot));
	}
	finish(`history-${mode}`, 0, { entries, imageBytes, retained: stack.length });
}

// ------------------------------------------------------------ frame queue
function frameQueue() {
	const rows = [];
	for (const [label, w, h, fps] of [
		["1080p30", 1920, 1080, 30],
		["1080p60", 1920, 1080, 60],
		["1440p60", 2560, 1440, 60],
		["4K30", 3840, 2160, 30],
		["4K60", 3840, 2160, 60],
	] as const) {
		const before = Math.min(28, Math.max(16, Math.round(fps * 0.4)));
		const after = capEncodeQueueByBytes(before, w, h);
		const frameMb = getVideoFrameBytes(w, h) / 1048576;
		rows.push({
			label,
			frameMb: mb(frameMb),
			queueBefore: before,
			queueAfter: after,
			mbBefore: mb(before * frameMb),
			mbAfter: mb(after * frameMb),
		});
	}
	console.log(JSON.stringify({ scenario: "frame-queue", rows }));
}

const [scenario, minutesArg] = process.argv.slice(-2);
const minutes = Number(minutesArg);
const run = async () => {
	switch (scenario) {
		case "waveform-old":
			return waveformOld(minutes);
		case "waveform-new":
			return waveformNew(minutes);
		case "export-audio-old":
			return exportAudioOld(minutes);
		case "export-audio-new":
			return exportAudioNew(minutes);
		case "history-structured":
			return history("structured");
		case "history-plain":
			return history("plain");
		case "frame-queue":
			return frameQueue();
		default:
			throw new Error(`unknown scenario ${scenario}`);
	}
};
run().catch((error) => {
	console.error(error);
	process.exit(1);
});
