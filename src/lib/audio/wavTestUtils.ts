/** Test and bench helper: build WAV bytes from per channel float samples. */
export function buildWavBytes(
	channels: Float32Array[],
	sampleRate: number,
	options: {
		bits?: 16 | 24 | 32 | 8;
		float?: boolean;
		/** Write 0 in the RIFF/data sizes like an unfinalized streaming encoder. */
		unfinalized?: boolean;
		/** Insert a LIST chunk before data. */
		extraChunk?: boolean;
	} = {},
): Uint8Array {
	const bits = options.float ? 32 : (options.bits ?? 16);
	const bytesPerSample = bits / 8;
	const numChannels = channels.length;
	const frames = channels[0]?.length ?? 0;
	const dataBytes = frames * numChannels * bytesPerSample;
	const extra = options.extraChunk ? 8 + 6 : 0;
	const headerBytes = 12 + 8 + 16 + extra + 8;
	const out = new Uint8Array(headerBytes + dataBytes);
	const view = new DataView(out.buffer);
	const put = (offset: number, text: string) => {
		for (let i = 0; i < text.length; i++) out[offset + i] = text.charCodeAt(i);
	};
	put(0, "RIFF");
	view.setUint32(4, options.unfinalized ? 0xffffffff : out.length - 8, true);
	put(8, "WAVE");
	put(12, "fmt ");
	view.setUint32(16, 16, true);
	view.setUint16(20, options.float ? 3 : 1, true);
	view.setUint16(22, numChannels, true);
	view.setUint32(24, sampleRate, true);
	view.setUint32(28, sampleRate * numChannels * bytesPerSample, true);
	view.setUint16(32, numChannels * bytesPerSample, true);
	view.setUint16(34, bits, true);
	let pos = 36;
	if (options.extraChunk) {
		put(pos, "LIST");
		view.setUint32(pos + 4, 6, true);
		pos += 14;
	}
	put(pos, "data");
	view.setUint32(pos + 4, options.unfinalized ? 0 : dataBytes, true);
	pos += 8;
	for (let i = 0; i < frames; i++) {
		for (let c = 0; c < numChannels; c++) {
			const v = Math.max(-1, Math.min(1, channels[c][i]));
			if (options.float) view.setFloat32(pos, v, true);
			else if (bits === 16) view.setInt16(pos, Math.round(v * 32767), true);
			else if (bits === 8) view.setUint8(pos, Math.round(v * 127) + 128);
			else if (bits === 24) {
				const q = Math.round(v * 8388607);
				out[pos] = q & 0xff;
				out[pos + 1] = (q >> 8) & 0xff;
				out[pos + 2] = (q >> 16) & 0xff;
			} else view.setInt32(pos, Math.round(v * 2147483647), true);
			pos += bytesPerSample;
		}
	}
	return out;
}

/** Deterministic pseudo random generator (mulberry32). */
export function makeRng(seed: number) {
	let a = seed >>> 0;
	return () => {
		a = (a + 0x6d2b79f5) >>> 0;
		let t = a;
		t = Math.imul(t ^ (t >>> 15), t | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

export function makeSyntheticChannels(frames: number, channelCount = 2, seed = 1): Float32Array[] {
	const rng = makeRng(seed);
	return Array.from({ length: channelCount }, (_, c) => {
		const data = new Float32Array(frames);
		for (let i = 0; i < frames; i++) {
			const envelope = 0.2 + 0.7 * Math.abs(Math.sin(i / 7000 + c));
			data[i] = (rng() * 2 - 1) * envelope;
		}
		return data;
	});
}
