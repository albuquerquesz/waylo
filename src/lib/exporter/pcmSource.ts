import {
	decodeWavPcm,
	looksLikeWav,
	parseWavHeader,
	resolveWavFrameCount,
	type WavFormat,
} from "@/lib/audio/wavPcm";

/**
 * Random access PCM provider for the offline audio mixer. The mixer asks for the
 * window it needs for one 30 s output chunk, so memory stays O(chunk) instead of
 * O(recording) for sources that support it.
 */
export interface ExportPcmSource {
	readonly duration: number;
	readonly sampleRate: number;
	readonly numberOfChannels: number;
	/** Total frames per channel. */
	readonly length: number;
	/**
	 * Per channel samples for frames [startSample, endSample). Both bounds are
	 * clamped to [0, length]. Returned arrays may be views: do not mutate them.
	 */
	readWindow(startSample: number, endSample: number): Promise<Float32Array[]>;
	/** Where the samples live, for diagnostics. */
	readonly kind: "memory" | "wav-range";
}

/** Whole decoded buffer kept in memory (original behaviour, zero copy windows). */
export class AudioBufferPcmSource implements ExportPcmSource {
	readonly kind = "memory" as const;

	constructor(private readonly buffer: AudioBuffer) {}

	get duration() {
		return this.buffer.duration;
	}
	get sampleRate() {
		return this.buffer.sampleRate;
	}
	get numberOfChannels() {
		return this.buffer.numberOfChannels;
	}
	get length() {
		return this.buffer.length;
	}

	async readWindow(startSample: number, endSample: number): Promise<Float32Array[]> {
		const start = Math.max(0, Math.min(this.buffer.length, startSample));
		const end = Math.max(start, Math.min(this.buffer.length, endSample));
		const out: Float32Array[] = [];
		for (let c = 0; c < this.buffer.numberOfChannels; c++) {
			out.push(this.buffer.getChannelData(c).subarray(start, end));
		}
		return out;
	}
}

/** Minimum frames for which the WAV range source replaces a full decode (about 2 min at 48 kHz). */
export const WAV_RANGE_SOURCE_MIN_FRAMES = 48_000 * 120;
const WAV_PROBE_BYTES = 64 * 1024;

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** PCM WAV served with HTTP byte ranges: reads only the requested frames. */
export class WavRangePcmSource implements ExportPcmSource {
	readonly kind = "wav-range" as const;
	readonly numberOfChannels: number;
	readonly sampleRate: number;
	readonly length: number;

	constructor(
		private readonly url: string,
		private readonly format: WavFormat,
		frames: number,
		private readonly fetchImpl: FetchLike,
		maxChannels = 2,
	) {
		this.numberOfChannels = Math.min(format.channels, maxChannels);
		this.sampleRate = format.sampleRate;
		this.length = frames;
	}

	get duration() {
		return this.length / this.sampleRate;
	}

	async readWindow(startSample: number, endSample: number): Promise<Float32Array[]> {
		const start = Math.max(0, Math.min(this.length, Math.floor(startSample)));
		const end = Math.max(start, Math.min(this.length, Math.floor(endSample)));
		const frames = end - start;
		if (frames === 0) {
			return Array.from({ length: this.numberOfChannels }, () => new Float32Array(0));
		}
		const bpf = this.format.bytesPerFrame;
		const first = this.format.dataOffset + start * bpf;
		const last = this.format.dataOffset + end * bpf - 1;
		const response = await this.fetchImpl(this.url, {
			headers: { Range: `bytes=${first}-${last}` },
		});
		if (response.status !== 206) {
			throw new Error(`WAV range read failed: HTTP ${response.status}`);
		}
		const bytes = new Uint8Array(await response.arrayBuffer());
		const usable = bytes.subarray(0, frames * bpf);
		if (usable.length < frames * bpf) {
			throw new Error("WAV range read returned fewer bytes than requested");
		}
		return decodeWavPcm(usable, this.format, this.numberOfChannels);
	}
}

/**
 * Opens a WAV over HTTP ranges, or returns null when it should be decoded the
 * regular way (not a WAV, other sample rate, short file, no range support).
 */
export async function openWavRangeSource(
	url: string,
	options: {
		requiredSampleRate: number;
		minFrames?: number;
		fetchImpl?: FetchLike;
	},
): Promise<WavRangePcmSource | null> {
	const fetchImpl: FetchLike = options.fetchImpl ?? ((input, init) => fetch(input, init));
	let response: Response;
	try {
		response = await fetchImpl(url, { headers: { Range: `bytes=0-${WAV_PROBE_BYTES - 1}` } });
	} catch {
		return null;
	}
	if (response.status !== 206) {
		void response.body?.cancel().catch(() => undefined);
		return null;
	}
	const contentRange = response.headers.get("content-range") ?? "";
	const totalMatch = /\/(\d+)\s*$/.exec(contentRange);
	const total = totalMatch ? Number(totalMatch[1]) : null;
	const head = new Uint8Array(await response.arrayBuffer());
	if (total === null || !looksLikeWav(head)) return null;

	const parsed = parseWavHeader(head);
	if (parsed.status !== "ok") return null;
	if (parsed.format.sampleRate !== options.requiredSampleRate) return null;
	const frames = resolveWavFrameCount(parsed.format, total);
	if (frames === null || frames < (options.minFrames ?? WAV_RANGE_SOURCE_MIN_FRAMES)) {
		return null;
	}
	return new WavRangePcmSource(url, parsed.format, frames, fetchImpl);
}
