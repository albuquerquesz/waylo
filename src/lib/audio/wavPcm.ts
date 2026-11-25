/**
 * Minimal, allocation friendly WAV (RIFF) reader used to process the raw PCM
 * sidecars (`*.mic.wav`, `*.system.wav`) without decoding the whole file.
 *
 * Everything here works on small byte windows, so memory stays O(window) no
 * matter how long the recording is.
 */

export type WavSampleKind = "int" | "float";

export interface WavFormat {
	kind: WavSampleKind;
	channels: number;
	sampleRate: number;
	bitsPerSample: number;
	bytesPerFrame: number;
	/** Byte offset of the first PCM byte in the file. */
	dataOffset: number;
	/** Size declared by the `data` chunk (0 or 0xFFFFFFFF when streamed/unfinalized). */
	declaredDataBytes: number;
}

export type WavHeaderResult =
	| { status: "ok"; format: WavFormat }
	| { status: "need-more" }
	| { status: "invalid"; reason: string };

/** Largest header we are willing to scan before giving up (LIST chunks etc.). */
export const WAV_MAX_HEADER_BYTES = 1024 * 1024;
const WAV_FORMAT_PCM = 1;
const WAV_FORMAT_FLOAT = 3;
const WAV_FORMAT_EXTENSIBLE = 0xfffe;

function tag(bytes: Uint8Array, offset: number): string {
	return String.fromCharCode(
		bytes[offset],
		bytes[offset + 1],
		bytes[offset + 2],
		bytes[offset + 3],
	);
}

/** Cheap check for the RIFF/WAVE signature in the first 12 bytes. */
export function looksLikeWav(bytes: Uint8Array): boolean {
	return bytes.length >= 12 && tag(bytes, 0) === "RIFF" && tag(bytes, 8) === "WAVE";
}

/** Parse a WAV header from the first bytes of a file. */
export function parseWavHeader(bytes: Uint8Array): WavHeaderResult {
	if (bytes.length < 12) return { status: "need-more" };
	if (!looksLikeWav(bytes)) return { status: "invalid", reason: "not-riff-wave" };

	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	let pos = 12;
	let fmt: Omit<WavFormat, "dataOffset" | "declaredDataBytes"> | null = null;

	while (true) {
		if (pos + 8 > bytes.length) {
			return pos > WAV_MAX_HEADER_BYTES
				? { status: "invalid", reason: "header-too-large" }
				: { status: "need-more" };
		}
		const id = tag(bytes, pos);
		const size = view.getUint32(pos + 4, true);
		const body = pos + 8;

		if (id === "fmt ") {
			if (size < 16) return { status: "invalid", reason: "fmt-too-small" };
			if (body + Math.min(size, 40) > bytes.length) return { status: "need-more" };
			let code = view.getUint16(body, true);
			const channels = view.getUint16(body + 2, true);
			const sampleRate = view.getUint32(body + 4, true);
			const blockAlign = view.getUint16(body + 12, true);
			const bitsPerSample = view.getUint16(body + 14, true);
			if (code === WAV_FORMAT_EXTENSIBLE && size >= 40) {
				code = view.getUint16(body + 24, true);
			}
			if (code !== WAV_FORMAT_PCM && code !== WAV_FORMAT_FLOAT) {
				return { status: "invalid", reason: `unsupported-format-${code}` };
			}
			const kind: WavSampleKind = code === WAV_FORMAT_FLOAT ? "float" : "int";
			const supportedBits = kind === "float" ? [32] : [8, 16, 24, 32];
			if (!supportedBits.includes(bitsPerSample)) {
				return { status: "invalid", reason: `unsupported-bits-${bitsPerSample}` };
			}
			if (channels < 1 || channels > 32 || sampleRate < 1) {
				return { status: "invalid", reason: "bad-channels-or-rate" };
			}
			const bytesPerFrame = blockAlign > 0 ? blockAlign : channels * (bitsPerSample / 8);
			if (bytesPerFrame < channels * (bitsPerSample / 8)) {
				return { status: "invalid", reason: "bad-block-align" };
			}
			fmt = { kind, channels, sampleRate, bitsPerSample, bytesPerFrame };
		} else if (id === "data") {
			if (!fmt) return { status: "invalid", reason: "data-before-fmt" };
			return {
				status: "ok",
				format: { ...fmt, dataOffset: body, declaredDataBytes: size },
			};
		}

		// Chunks are word aligned.
		const next = body + size + (size % 2);
		if (next > WAV_MAX_HEADER_BYTES) return { status: "invalid", reason: "header-too-large" };
		pos = next;
	}
}

/**
 * Number of PCM frames in the file. Handles unfinalized headers (data size 0 or
 * 0xFFFFFFFF, written by streaming encoders) by trusting the file size instead.
 */
export function resolveWavFrameCount(
	format: WavFormat,
	totalFileBytes: number | null,
): number | null {
	const declared = format.declaredDataBytes;
	const declaredValid = declared > 0 && declared < 0xffffffff;
	const available =
		totalFileBytes !== null && Number.isFinite(totalFileBytes)
			? Math.max(0, totalFileBytes - format.dataOffset)
			: null;

	let bytes: number | null;
	if (available !== null) {
		bytes = declaredValid ? Math.min(declared, available) : available;
	} else {
		bytes = declaredValid ? declared : null;
	}
	if (bytes === null) return null;
	return Math.floor(bytes / format.bytesPerFrame);
}

/**
 * Convert interleaved PCM bytes to per channel Float32 arrays. Integer formats
 * use the same scaling as `decodeAudioData` (value / 2^(bits-1)), so the result
 * is sample identical to the browser decoder for PCM sources.
 *
 * `bytes` must be aligned to a frame boundary (a multiple of bytesPerFrame).
 */
export function decodeWavPcm(
	bytes: Uint8Array,
	format: WavFormat,
	maxChannels = format.channels,
): Float32Array[] {
	const frames = Math.floor(bytes.length / format.bytesPerFrame);
	const outChannels = Math.min(format.channels, maxChannels);
	const out: Float32Array[] = Array.from({ length: outChannels }, () => new Float32Array(frames));
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const sampleBytes = format.bitsPerSample / 8;
	const stride = format.bytesPerFrame;

	for (let ch = 0; ch < outChannels; ch++) {
		const dst = out[ch];
		let offset = ch * sampleBytes;
		switch (format.kind === "float" ? "f32" : format.bitsPerSample) {
			case "f32":
				for (let i = 0; i < frames; i++, offset += stride) {
					dst[i] = view.getFloat32(offset, true);
				}
				break;
			case 8:
				for (let i = 0; i < frames; i++, offset += stride) {
					dst[i] = (bytes[offset] - 128) / 128;
				}
				break;
			case 16:
				for (let i = 0; i < frames; i++, offset += stride) {
					dst[i] = view.getInt16(offset, true) / 0x8000;
				}
				break;
			case 24:
				for (let i = 0; i < frames; i++, offset += stride) {
					const raw =
						bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16);
					dst[i] = ((raw << 8) >> 8) / 0x800000;
				}
				break;
			default:
				for (let i = 0; i < frames; i++, offset += stride) {
					dst[i] = view.getInt32(offset, true) / 0x80000000;
				}
		}
	}
	return out;
}

export interface WavStreamReaderOptions {
	/** Total file size when known (Content-Length); used for unfinalized headers. */
	totalFileBytes: number | null;
	/** Cap on channels decoded (the exporter only uses stereo). */
	maxChannels?: number;
	onFormat: (format: WavFormat, frameCount: number | null) => void;
	/** Called with per channel frames, in order. `startFrame` is the global frame index. */
	onFrames: (channels: Float32Array[], startFrame: number) => void;
}

/**
 * Incremental WAV decoder fed with arbitrary byte chunks (for example from a
 * `fetch` body reader). Holds at most the header plus one partial frame.
 */
export class WavStreamReader {
	private header: Uint8Array | null = new Uint8Array(0);
	private format: WavFormat | null = null;
	private frameLimit: number | null = null;
	private framesEmitted = 0;
	private carry: Uint8Array = new Uint8Array(0);

	constructor(private readonly options: WavStreamReaderOptions) {}

	get isHeaderParsed(): boolean {
		return this.format !== null;
	}

	get framesRead(): number {
		return this.framesEmitted;
	}

	/** Throws on an unsupported or invalid WAV. */
	push(chunk: Uint8Array): void {
		if (this.format === null) {
			const merged = new Uint8Array((this.header?.length ?? 0) + chunk.length);
			merged.set(this.header ?? new Uint8Array(0), 0);
			merged.set(chunk, this.header?.length ?? 0);
			const parsed = parseWavHeader(merged);
			if (parsed.status === "invalid") throw new Error(`Invalid WAV: ${parsed.reason}`);
			if (parsed.status === "need-more") {
				if (merged.length > WAV_MAX_HEADER_BYTES)
					throw new Error("Invalid WAV: header-too-large");
				this.header = merged;
				return;
			}
			this.format = parsed.format;
			this.header = null;
			this.frameLimit = resolveWavFrameCount(parsed.format, this.options.totalFileBytes);
			this.options.onFormat(parsed.format, this.frameLimit);
			this.consumeData(merged.subarray(parsed.format.dataOffset));
			return;
		}
		this.consumeData(chunk);
	}

	private consumeData(chunk: Uint8Array): void {
		const format = this.format;
		if (!format || chunk.length === 0) return;
		if (this.frameLimit !== null && this.framesEmitted >= this.frameLimit) return;

		let bytes = chunk;
		if (this.carry.length > 0) {
			const merged = new Uint8Array(this.carry.length + chunk.length);
			merged.set(this.carry, 0);
			merged.set(chunk, this.carry.length);
			bytes = merged;
		}
		let frames = Math.floor(bytes.length / format.bytesPerFrame);
		if (this.frameLimit !== null) {
			frames = Math.min(frames, this.frameLimit - this.framesEmitted);
		}
		const usedBytes = frames * format.bytesPerFrame;
		// Copy the remainder: the caller may reuse its chunk buffer.
		this.carry = bytes.slice(usedBytes);
		if (frames === 0) return;

		const channels = decodeWavPcm(
			bytes.subarray(0, usedBytes),
			format,
			this.options.maxChannels ?? format.channels,
		);
		const start = this.framesEmitted;
		this.framesEmitted += frames;
		this.options.onFrames(channels, start);
	}
}
