/**
 * Limits for building a waveform in the preview. The generator downloads the
 * whole media file and decodes it to raw PCM in memory (about 10 MB per minute
 * of stereo 44.1 kHz audio as 32-bit floats, plus the encoded copy), which can
 * take the WebKitGTK web process down for long or large recordings.
 */
export const WAVEFORM_MAX_SOURCE_BYTES = 512 * 1024 * 1024;
export const WAVEFORM_MAX_SOURCE_DURATION_SECONDS = 30 * 60;

export type WaveformSourceDecision = "generate" | "skip-size" | "skip-duration" | "skip-no-audio";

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

const MP4_PROBE_BYTES = 1024 * 1024;

function includesAscii(bytes: Uint8Array, text: string): boolean {
	const codes = Array.from(text, (char) => char.charCodeAt(0));
	outer: for (let i = 0; i <= bytes.length - codes.length; i++) {
		for (let j = 0; j < codes.length; j++) {
			if (bytes[i + j] !== codes[j]) continue outer;
		}
		return true;
	}
	return false;
}

async function readPrefix(response: Response, limit: number): Promise<Uint8Array> {
	const reader = response.body?.getReader();
	if (!reader) return new Uint8Array();
	const chunks: Uint8Array[] = [];
	let total = 0;
	try {
		while (total < limit) {
			const { done, value } = await reader.read();
			if (done || !value) break;
			chunks.push(value);
			total += value.length;
		}
	} finally {
		void reader.cancel().catch(() => undefined);
	}
	const out = new Uint8Array(Math.min(total, limit));
	let offset = 0;
	for (const chunk of chunks) {
		const slice = chunk.subarray(0, Math.min(chunk.length, out.length - offset));
		out.set(slice, offset);
		offset += slice.length;
		if (offset >= out.length) break;
	}
	return out;
}

/**
 * True only when the MP4/MOV index (moov) is found and declares no sound
 * track. Screen captures without a microphone have no audio, and decoding the
 * whole video just to learn that stalls the editor right after a recording.
 * Reads at most ~1 MiB from the head (and tail, when ranges are supported).
 */
export async function isMp4WithoutAudio(url: string): Promise<boolean> {
	try {
		const head = await readPrefix(
			await fetch(url, { headers: { Range: `bytes=0-${MP4_PROBE_BYTES - 1}` } }),
			MP4_PROBE_BYTES,
		);
		if (!includesAscii(head.subarray(0, 64), "ftyp")) return false;
		if (includesAscii(head, "moov")) return !includesAscii(head, "soun");
		const tailResponse = await fetch(url, { headers: { Range: `bytes=-${MP4_PROBE_BYTES}` } });
		if (tailResponse.status !== 206) {
			void tailResponse.body?.cancel().catch(() => undefined);
			return false;
		}
		const tail = await readPrefix(tailResponse, MP4_PROBE_BYTES);
		if (includesAscii(tail, "moov")) return !includesAscii(tail, "soun");
		return false;
	} catch {
		return false;
	}
}
